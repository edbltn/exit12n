// node check-it-works/34-copy-the-words.mjs --url http://localhost:<your vite or build>/ --api http://127.0.0.1:<your api>/api [--gl metal|swiftshader] [--shots dir]
// A proposal's words can be copied (Ira, 2026-12-27: "I just tried to copy the details of the Pollinator meadow post and could
// not"). One visitor places a pollinator meadow with a note; another, signed out, opens it by its address and:
//   Words: drags over the name, the sentence, the quiet line and the note, and copies each with the keyboard (desk);
//   A redraw: selects the sentence, the first visitor's vote changes the card under it, and the words are still selected (desk);
//   The controls and the map: a drag over either selects nothing (desk);
//   A finger: the page stops nothing of a long press on the sentence, which can be selected, and the header still drags the
//     sheet (phone). A headless browser selects nothing on a long press, on any page, so the selecting itself needs a real phone.
// Deletes what it drew in a `finally`; refuses the shared API (:5112).
import { chromium, devices } from "playwright";
import { standOnEditableGround } from "./07-find-editable-ground.mjs";
import { mkdirSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const shots = opt("--shots", "shots/34-copy-the-words"), api = opt("--api", null), base = new URL(opt("--url", "http://localhost:5173/"));
mkdirSync(shots, { recursive: true });
if (!api || new URL(api).port === "5112" || base.port === "5173") { console.log("pass your own --url and --api"); process.exit(2); }
const gl = opt("--gl", "swiftshader");
const browser = await chromium.launch({ headless: true, args: ["--mute-audio", ...(gl === "swiftshader" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [`--use-angle=${gl}`, "--enable-gpu"]), "--ignore-gpu-blocklist", "--enable-webgl"] });
let failed = 0;
const say = (name, ok, detail) => { if (!ok) failed++; console.log(`${name}: ${ok ? "PASS" : "FAIL"} (${detail})`); };
const errors = [], NOTE = "Bees and butterflies all summer";
let me = null, id = null;
async function open(context, search = {}) {
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } new MutationObserver(() => document.getElementById("prompt-not-now")?.click()).observe(document, { childList: true, subtree: true }); });
  const url = new URL(base); url.searchParams.set("tip", "0"); for (const [k, v] of Object.entries(search)) url.searchParams.set(k, v);
  await page.goto(url.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
  await page.waitForTimeout(3000);
  return page;
}
/** Open Details if it is folded, so the note shows. */
const unfold = async (page, touch) => { const d = page.locator("#card-details-button"); if (await d.count() && (await d.getAttribute("aria-expanded")) !== "true") await (touch ? d.tap() : d.click()); await page.waitForTimeout(500); };
const selected = (page) => page.evaluate(() => String(document.getSelection()));
try {
  const maker = await open(await browser.newContext({ viewport: { width: 1000, height: 700 } }));
  me = await maker.evaluate(() => localStorage.getItem("exit12n.deviceId"));
  await standOnEditableGround(maker, 14);
  id = await maker.evaluate(async (note) => {
    const { tools, grid, rig } = window.exit12n, at = rig.state().focus;
    tools.setMode("place"); await tools.setStyle({ typeId: "pollinator-meadow" });
    const s = await tools.placeDot(grid.local.toLatLon(at[0], at[1])); tools.setMode("select"); tools.select(s.id);
    return s.id;
  }, NOTE);
  await maker.waitForTimeout(1500); await unfold(maker);
  await maker.locator("#note").fill(NOTE); await maker.locator("#note").blur(); await maker.waitForTimeout(2500);

  const desk = await browser.newContext({ viewport: { width: 1280, height: 800 }, permissions: ["clipboard-read", "clipboard-write"] });
  const page = await open(desk, { p: id });
  await page.waitForSelector("#card-what", { timeout: 30_000 }); await unfold(page);
  const where = (sel) => page.evaluate((sel) => { const e = document.querySelector(sel); if (!e) return null; const r = document.createRange(); r.selectNodeContents(e); const q = [...r.getClientRects()].filter((b) => b.width); return q.length ? { x0: q[0].left, y0: q[0].top + q[0].height / 2, x1: q.at(-1).right, y1: q.at(-1).top + q.at(-1).height / 2, text: e.textContent.trim() } : null; }, sel);
  const drag = async (a, b, c, d) => { await page.mouse.move(a, b); await page.mouse.down(); await page.mouse.move((a + c) / 2, (b + d) / 2, { steps: 4 }); await page.mouse.move(c, d, { steps: 4 }); await page.mouse.up(); await page.waitForTimeout(150); };
  const squash = (s) => s.replace(/\s+/g, " ").trim();
  await page.screenshot({ path: `${shots}/desk.png` });
  for (const [name, sel] of [["name", "#panel-title"], ["sentence", "#card-what"], ["quiet line", "#card-meta"], ["note", "#draw-card .description"]]) {
    const w = await where(sel);
    if (!w) { say(`Copy the ${name}`, false, `${sel} is not shown`); continue; }
    await page.evaluate(() => { document.getSelection()?.removeAllRanges(); return navigator.clipboard.writeText("nothing"); });
    await drag(w.x0 + 1, w.y0, w.x1 + 3, w.y1);
    await page.keyboard.press("ControlOrMeta+c"); await page.waitForTimeout(200);
    const got = squash(await page.evaluate(() => navigator.clipboard.readText())), want = squash(w.text);
    say(`Copy the ${name}`, got.length > 0 && want.includes(got) && got.length >= want.length - 2, `copied ${JSON.stringify(got)} of ${JSON.stringify(want)}`);
  }
  const s = await where("#card-what"); await drag(s.x0 + 1, s.y0, s.x1 + 3, s.y1);
  const had = await selected(page), count = await page.locator("#cast-count").textContent();
  await page.evaluate(() => { window.__old = document.getElementById("card-what"); });
  const voted = await fetch(`${api}/submissions/${id}/vote`, { method: "POST", headers: { "Content-Type": "application/json", "X-Voter-Id": "copy-the-words-other-voter" }, body: JSON.stringify({ dir: 1 }) });
  await page.waitForFunction((c) => document.getElementById("cast-count")?.textContent !== c, count, { timeout: 20_000 }).catch(() => {});
  const now = await selected(page), redrawn = await page.evaluate(() => !window.__old.isConnected);
  say("A redraw keeps the words selected", redrawn && !!had && now === had, `vote ${voted.status}, the card ${redrawn ? "redrawn" : "NOT redrawn"}; selected ${JSON.stringify(had)}, then ${JSON.stringify(now)}`);
  await page.evaluate(() => document.getSelection()?.removeAllRanges());
  const v = await page.locator("#cast").boundingBox(); await drag(v.x + 2, v.y - 1, v.x + v.width - 2, v.y + v.height / 2 - 1);
  const overControls = await selected(page); await page.evaluate(() => document.getSelection()?.removeAllRanges());
  await drag(700, 300, 1000, 500); const overMap = await selected(page);
  say("The controls and the map select nothing", !/[+−]/.test(overControls) && overMap === "", `controls ${JSON.stringify(overControls)}, map ${JSON.stringify(overMap)}`);

  const hand = await open(await browser.newContext({ ...devices["iPhone 15"], deviceScaleFactor: 1 }).then((c) => c), { p: id });
  await hand.waitForSelector("#card-what", { timeout: 30_000 }); await hand.waitForTimeout(1500);
  const cdp = await hand.context().newCDPSession(hand), box = await hand.locator("#card-what").boundingBox();
  const at = { x: box.x + 20, y: box.y + box.height / 2 }, detent = () => hand.evaluate(() => document.getElementById("rail").dataset.detent), rest = await detent();
  await hand.evaluate(() => { window.__taken = []; for (const t of ["touchstart", "pointerdown", "selectstart", "contextmenu"]) window.addEventListener(t, (e) => { if (e.defaultPrevented) window.__taken.push(t); }); });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] }); await hand.waitForTimeout(900);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await hand.waitForTimeout(400);
  const taken = await hand.evaluate(() => { document.getElementById("card-what").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); return window.__taken; });
  const can = await hand.evaluate(() => ["#card-what", "#card-meta", "#panel-title"].map((q) => getComputedStyle(document.querySelector(q)).webkitUserSelect));
  say("A long press is left to the phone", taken.length === 0 && (await detent()) === rest && can.every((x) => x === "text"), `stopped by the page: ${taken.join(", ") || "nothing"}; sheet ${rest} → ${await detent()}; user-select ${can.join(", ")}`);
  await hand.screenshot({ path: `${shots}/phone.png` });
  await hand.evaluate(() => document.getSelection()?.removeAllRanges());
  const h = await hand.locator("#panel-handle").boundingBox(), from = await hand.evaluate(() => document.getElementById("rail").dataset.detent), x = h.x + 60, y = h.y + h.height / 2;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
  for (let i = 1; i <= 8; i++) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + (from === "peek" ? -30 : 30) * i }] }); await hand.waitForTimeout(16); }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await hand.waitForTimeout(600);
  const to = await hand.evaluate(() => document.getElementById("rail").dataset.detent);
  say("The header still drags the sheet", from !== to && (await selected(hand)) === "", `${from} → ${to}`);
  say("No page errors", errors.length === 0, errors.slice(0, 3).join(" | ") || "none");
} catch (e) { say("Copy the words", false, `stopped: ${String(e?.message ?? e).split("\n")[0].slice(0, 300)}`); } finally {
  if (id && me) await fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": me } }).catch(() => {});
  await browser.close();
}
process.exit(failed ? 1 : 0);
