// node check-it-works/82-keep-copy-still.mjs --url http://localhost:<your vite or build>/ --api http://127.0.0.1:<your api>/api [--gl metal|swiftshader] [--out shots/m81-copy.png] [--allow-shared]
// Copy keeps the screen still and says one line (Eric, 2026-11-16, items 9 and 10), for any area's page, on a phone (iPhone 15
// profile, touch) and at desk size: a drinking fountain of mine is placed and selected, the card's Details opened and the position of
// every button outside the card and the menus read (the top bar, the dock, the microphone, the Location button, whatever stands
// there); Copy is tapped and they are read again: each must be exactly where it was, none appearing or disappearing, but the one
// "Cancel" on the copy line itself. The only thing shown is that line, "Placing a copy of Drinking fountain. Tap on the map to put
// it down." (no status line beside it), Add tapped during copy opens no window, a tap on the map puts a copy down (a fountain of
// its own size, mine, with its + ), and a second copy is left with the line's Cancel (and, at desk size, with Escape) without placing.
// Deletes what it drew in a `finally`; refuses the shared API (:5112) unless --allow-shared.
import { chromium, devices } from "playwright";
import { standOnEditableGround } from "./07-find-editable-ground.mjs";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const out = opt("--out", "shots/m81-copy.png");
mkdirSync(dirname(out), { recursive: true });
const url = new URL(opt("--url", "http://localhost:5173/"));
url.searchParams.set("tip", "0");
const api = opt("--api", null);
const verdicts = [];
const say = (name, ok, detail) => { verdicts.push(ok); console.log(`${name}: ${ok ? "PASS" : "FAIL"} (${detail})`); };
console.log(`${new Date().toISOString()} check 81 starts`);
if (!api) { console.log("--api is needed (the votes API this page talks to), to delete what the check draws"); process.exit(2); }
if ((new URL(api).port === "5112" || url.port === "5173") && !args.includes("--allow-shared")) { console.log("refusing the shared stack: pass your own --url and --api, or --allow-shared"); process.exit(2); }

const gl = opt("--gl", "swiftshader");
const glArgs = gl === "swiftshader" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [`--use-angle=${gl}`, "--enable-gpu"];
const browser = await chromium.launch({ headless: true, args: [...glArgs, "--ignore-gpu-blocklist", "--enable-webgl"] });
const made = [];
let me = null;

/** Where every button outside the card and the menus is: id or label → "x,y,w,h" or "hidden". Read in the page. */
const READ_BARS = () => {
  const skip = "#rail, #presets, #top-list, #layers, #copy-cancel, .card, .menu";
  const o = {};
  for (const e of document.querySelectorAll("button, [role=button], a[href], input, #voice-mic")) {
    if (e.closest(skip)) continue;
    const key = e.id || e.getAttribute("aria-label") || e.title || e.textContent.trim().slice(0, 24) || e.className;
    const cs = getComputedStyle(e), b = e.getBoundingClientRect();
    const hidden = cs.display === "none" || cs.visibility === "hidden" || b.width === 0 || !!e.closest("[hidden]");
    o[key] = hidden ? "hidden" : [b.left, b.top, b.width, b.height].map((v) => Math.round(v)).join(",");
  }
  return o;
};
const diff = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => (a[k] ?? "hidden") !== (b[k] ?? "hidden")).map((k) => `${k}: ${a[k] ?? "hidden"} → ${b[k] ?? "hidden"}`);

try {
  const errors = [];
  for (const [label, device, viewport] of [["phone", devices["iPhone 15"], null], ["desk", devices["Desktop Chrome"], { width: 1440, height: 900 }]]) {
    const touch = label === "phone";
    const ctx = await browser.newContext({ ...device, ...(viewport ? { viewport } : {}), deviceScaleFactor: 1, hasTouch: touch });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(`${label} pageerror: ${e.message}`));
    await page.addInitScript(() => { try { localStorage.setItem("exit12n.name", "Copy check"); } catch { /* storage off */ } });
    await page.goto(url.toString(), { waitUntil: "load" });
    await page.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
    await page.waitForTimeout(12_000);
    const skip = page.locator("#name-skip");
    if (await skip.isVisible().catch(() => false)) await (touch ? skip.tap() : skip.click());
    me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
    const press = (loc) => (touch ? loc.tap({ timeout: 8000 }) : loc.click({ timeout: 8000 }));
    await standOnEditableGround(page, 8);   // the first view's focus is outside the editable strip since 2026-11-21
    const original = await page.evaluate(async () => {
      const { tools, grid, rig } = window.exit12n; const at = rig.state().focus;
      tools.select(null); tools.setMode("place"); await tools.setStyle({ typeId: "drinking-fountain" });
      const s = await tools.placeDot(grid.local.toLatLon(at[0], at[1])); tools.setMode("select"); tools.select(s.id);
      rig.goTo({ x: at[0], y: at[1], headingDeg: rig.state().heading, distance: 40 }, false);
      return { id: s.id, at };
    });
    made.push([original.id, me]);
    await page.waitForTimeout(3000);
    const details = page.locator("#card-details-button");
    if (await details.count() && (await details.getAttribute("aria-expanded")) !== "true") await press(details);
    await page.waitForTimeout(800);
    const before = await page.evaluate(READ_BARS);
    await press(page.locator("#copy"));
    await page.waitForTimeout(1500);
    const during = await page.evaluate(READ_BARS);
    // at desk size the toolbar holds a button for each window: the card's closes with it, and the ones beside it shift along (a window
    // is not a control of the map's); on a phone there are no such buttons and every control must stay
    const windows = (d) => Object.fromEntries(Object.entries(d).filter(([k]) => touch || !/^(window-button|layers-button|voice-mic)/.test(k) && !/^suggest-/.test(k) /* the strip's suggestion steps down under the copy line, as under any notice (81, check 93: the strip grows by the notice and the gap) */));
    const moved = diff(windows(before), windows(during));
    say(`Copy on ${label}: nothing moves, appears or disappears`, moved.length === 0, moved.length ? `${moved.length} changed: ${moved.slice(0, 6).join("; ")}` : `${Object.keys(before).length} controls read, each where it was`);
    // the one line
    const line = await page.evaluate(() => {
      const words = document.getElementById("copy-words")?.textContent ?? null;
      const status = document.querySelector(".status"), shown = status && !status.hidden && getComputedStyle(status).display !== "none" ? status.textContent.trim() : "";
      const cancel = !!document.getElementById("copy-cancel");
      const presets = document.getElementById("presets"), menu = presets && !presets.hidden && getComputedStyle(presets).display !== "none";
      const card = [...document.querySelectorAll("#rail > .card")].some((c) => !c.hidden);
      return { words, status: shown, cancel, menu, card };
    });
    const want = `Placing a copy of Drinking fountain. ${touch ? "Tap" : "Click"} on the map to put it down.`;
    say(`The copy line on ${label}`, line.words === want && line.cancel && line.status === "" && !line.menu && (!touch || !line.card), `"${line.words}"; Cancel ${line.cancel ? "on the line" : "missing"}; status line "${line.status}"; Add window ${line.menu ? "open" : "closed"}; card ${line.card ? "still up" : "gone"}${touch ? "" : " (a window at desk size)"}`);
    if (label === "phone") await page.screenshot({ path: out });
    // Add tapped during it opens nothing (on a phone the dock is where it was, hidden under the card the copy was tapped on)
    const add = page.locator("#tool-add");
    if (await add.isVisible().catch(() => false)) await press(add).catch(() => {});
    await page.waitForTimeout(600);
    const menuAfterAdd = await page.evaluate(() => { const p = document.getElementById("presets"); return !!p && !p.hidden && getComputedStyle(p).display !== "none"; });
    say(`Add during copy on ${label}`, !menuAfterAdd, `${(await add.isVisible().catch(() => false)) ? "Add tapped" : "Add not shown, as it was not before"}; the Add window ${menuAfterAdd ? "OPEN" : "closed"}`);
    // a tap on the map puts the copy down
    const n0 = await page.evaluate(() => window.exit12n.tools.submissions().length);
    const box = await page.locator("#scene > canvas:not(.pin-layer)").boundingBox();
    const spot = { x: box.x + box.width * 0.35, y: box.y + box.height * 0.42 };
    if (touch) await page.touchscreen.tap(spot.x, spot.y); else await page.mouse.click(spot.x, spot.y);
    await page.waitForFunction((n) => window.exit12n.tools.submissions().length > n, n0, { timeout: 15_000 }).catch(() => {});
    const copy = await page.evaluate(() => { const s = window.exit12n.tools.selected(); return s && { id: s.id, typeId: s.typeId, widthM: s.widthM, mine: s.votes.some((v) => v.dir === 1) }; });
    if (copy) made.push([copy.id, me]);
    const gone = await page.evaluate(() => document.getElementById("copy-words") === null && document.body.dataset.copying === undefined);
    say(`A tap puts the copy down on ${label}`, !!copy && copy.typeId === "drinking-fountain" && copy.widthM === 1.5 && copy.mine && copy.id !== original.id && gone, `${copy ? `${copy.typeId} ${copy.widthM} m, with a +` : "nothing placed"}; the line ${gone ? "gone" : "still up"}`);
    // a second copy, left without placing: the line's Cancel
    const s0 = await page.evaluate(() => window.exit12n.tools.submissions().length);
    const d2 = page.locator("#card-details-button");
    if (await d2.count() && (await d2.getAttribute("aria-expanded")) !== "true") await press(d2);
    await press(page.locator("#copy"));
    await page.waitForTimeout(800);
    await press(page.locator("#copy-cancel"));
    await page.waitForTimeout(800);
    const after = await page.evaluate(() => ({ words: document.getElementById("copy-words"), n: window.exit12n.tools.submissions().length, mode: window.exit12n.tools.mode ?? null }));
    say(`Cancel on the copy line on ${label}`, after.words === null && after.n === s0, `the line ${after.words === null ? "gone" : "still up"}; ${after.n - s0} drawings added`);
    if (!touch) { // Escape, with a keyboard
      await page.evaluate((id) => window.exit12n.tools.select(id), copy?.id ?? original.id);
      await page.waitForTimeout(500);
      const d3 = page.locator("#card-details-button");
      if (await d3.count() && (await d3.getAttribute("aria-expanded")) !== "true") await press(d3);
      await press(page.locator("#copy"));
      await page.waitForTimeout(500);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(500);
      const esc = await page.evaluate(() => document.getElementById("copy-words") === null);
      say("Escape leaves copy mode at desk size", esc, `the line ${esc ? "gone" : "still up"}`);
    }
    await ctx.close();
  }
  say("No page errors", errors.length === 0, errors.length ? errors.slice(0, 3).join(" | ") : "none");
} catch (e) {
  say("Keep Copy still", false, `stopped: ${String(e?.message ?? e).slice(0, 300)}`);
} finally {
  for (const [id, owner] of made) {
    const status = await fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": owner ?? "" } }).then((r) => r.status, () => 0);
    if (status >= 300) console.log(`cleanup: DELETE ${id} answered ${status} `);
  }
  await browser.close();
}
process.exitCode = verdicts.every(Boolean) && verdicts.length ? 0 : 1;
