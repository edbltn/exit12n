// node check-it-works/95-advance-the-turn.mjs --url http://127.0.0.1:556x/ [--shots dir] [--email who@example.org  (signed in through the stand-in; boss@example.org is the admin)]
// Eric, 2026-11-21, on the preview: "I removed an object I had placed and placed another, but it did not advance the
// phase / turn" and "undo works well, but when I did redo on a place object, I got 'redo, failed to fetch'".
// The rules (R1, R6, R7): a turn is the placements made and not undone; a placement advances it by one; the card's remove
// (my + pressed again) and a delete never lower it; only Undo of a placement does, and Redo of it raises it again.
//   Remove: place, remove it with its card's + pressed again, place another: Turn 0 -> 1 -> 1 -> 2, on the page and in /api/me.
//   Undo/Redo: Undo hides the last placement (Turn 1), Redo shows it again (Turn 2): no "Failed to fetch", no error
//     line, the PUT .../placement answers 200 each time.
// Run it under the machine-wide lock: lockf -k -t 3600 /tmp/exit12n-headless.lock node --import ./check-it-works/03-use-the-gpu.mjs ...
import { chromium } from "playwright";
import { standOnEditableGround } from "./07-find-editable-ground.mjs";
import { mkdirSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const shots = opt("--shots", "shots/95-advance-the-turn");
mkdirSync(shots, { recursive: true });
const url = new URL(opt("--url", "http://localhost:5173/"));
url.searchParams.set("view", "viaduct"); url.searchParams.set("name", "Turn Checker"); url.searchParams.set("tip", "0");
if (/:5112\b/.test(url.toString()) && !args.includes("--allow-shared")) { console.error("Refusing the shared API (:5112)"); process.exit(2); }
const email = opt("--email", null), signedIn = !!email;
if (signedIn) { url.searchParams.set("fakeSub", "turn-check-" + Date.now()); url.searchParams.set("fakeEmail", email); }

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const verdicts = new Map();
const say = (name, ok, pass, fail = "") => { verdicts.set(name, ok); console.log(ok ? `${name}: PASS (${pass})` : `${name}: FAIL${fail ? ` (${fail})` : ""}`); };
const errors = [], placementCalls = [], created = new Set();
let page, api = null;
try {
  page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } });
  await page.addInitScript(() => { new MutationObserver(() => document.getElementById("prompt-not-now")?.click()).observe(document, { childList: true, subtree: true }); });
  page.on("request", (r) => { const m = /^(.*)\/submissions(\?|$)/.exec(r.url()); if (m && !api) api = m[1]; });
  page.on("response", (r) => {
    const u = new URL(r.url());
    if (r.request().method() === "PUT" && /\/placement$/.test(u.pathname)) placementCalls.push({ active: JSON.parse(r.request().postData() ?? "{}").active, status: r.status() });
    if (r.request().method() === "POST" && /\/submissions$/.test(u.pathname) && r.status() < 300) r.json().then((s) => s?.id && created.add(s.id), () => {});
  });
  page.on("requestfailed", (r) => errors.push(`requestfailed: ${r.method()} ${r.url()} ${r.failure()?.errorText}`));
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  await page.goto(url.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
  if (signedIn) await page.waitForFunction(() => window.exit12n.state.me?.signedIn, null, { timeout: 60_000 }).catch(() => { throw new Error("the stand-in sign-in did not take"); });

  const need = (what, fn, arg, ms = 30_000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => { throw new Error(`${what}: not within ${ms / 1000} s`); });
  const settle = () => page.waitForFunction(() => window.exit12n.tools.history?.busy() === false && window.exit12n.tools.writesInFlight?.() === 0, null, { timeout: 20_000 }).catch(() => {});
  const turn = () => page.evaluate(() => window.exit12n.state.myPhase);
  const apiTurn = () => page.evaluate(async () => {
    const token = localStorage.getItem("exit12n.session");
    const r = await fetch("/api/me", { headers: { "X-Voter-Id": localStorage.getItem("exit12n.deviceId"), ...(token ? { Authorization: "Bearer " + token } : {}) } });
    return (await r.json()).phase;
  });
  const statusText = () => page.evaluate(() => document.getElementById("status")?.textContent?.trim() ?? "");
  const shot = (n) => page.screenshot({ path: `${shots}/${n}.png`, timeout: 60_000 }).catch(() => {});
  const placeOne = (dx) => page.evaluate(async (dx) => {
    const { tools, grid, rig } = window.exit12n;
    const { x, y } = rig.pose;
    tools.setMode("place");
    await tools.setStyle({ typeId: "market-stalls" });
    await tools.setStyle({ widthM: 4 });
    const s = await tools.placeDot(grid.local.toLatLon(x + dx, y));
    return s.id;
  }, dx);
  const both = async () => ({ page: await turn(), api: await apiTurn() });

  await standOnEditableGround(page, 16);
  const seen = [];
  seen.push(await both());
  const a = await placeOne(-6); await settle(); seen.push(await both());
  // the card's remove: the + of mine, pressed again
  await need("the card's +", () => !!document.getElementById("cast-up"), null, 15_000);
  await page.click("#cast-up");
  // the + on an object I placed asks first (Eric, 2026-11-21: an are-you-sure pop-up, "Remove your vote?"): Remove takes it back
  await need("the pop-up asking Remove your vote?", () => document.getElementById("sure-question")?.textContent === "Remove your vote?", null, 10_000);
  await page.click("#sure-yes");
  await need("the object gone from the map", (id) => !window.exit12n.tools.visible?.().some((s) => s.id === id), a, 15_000);
  await settle(); seen.push(await both());
  const b = await placeOne(6); await settle(); seen.push(await both());
  const turns = seen.map((t) => `${t.page}/${t.api}`);
  say("Remove", seen.every((t) => t.page === t.api) && JSON.stringify(seen.map((t) => t.page)) === "[0,1,1,2]", `Turn after each step, page/API: ${turns.join(", ")}`, `page/API ${turns.join(", ")}, wanted 0, 1, 1, 2`);
  await shot("after-place-remove-place");

  // Undo and Redo of the last placement
  const press = async (which) => { await need(`${which} enabled`, (id) => { const x = document.getElementById(id); return !!x && !x.disabled; }, `${which}-action`, 15_000);
    const inMenu = await page.evaluate((id) => !!document.getElementById(id)?.closest("#layers"), `${which}-action`);
    if (inMenu) await page.click("#layers-button");
    await page.click(`#${which}-action`); await settle(); await page.waitForTimeout(800);
    if (inMenu && await page.evaluate(() => !document.getElementById("layers")?.hidden)) await page.click("#layers-button"); };
  await press("undo"); const afterUndo = await both(); const sayUndo = await statusText();
  await press("redo"); const afterRedo = await both(); const sayRedo = await statusText();
  await shot("after-undo-redo");
  say("Undo", afterUndo.page === 1 && afterUndo.api === 1, `Undo took the turn to ${afterUndo.page} (API ${afterUndo.api}); the line says "${sayUndo}"`, JSON.stringify(afterUndo));
  const redoCall = placementCalls.at(-1);
  say("Redo", afterRedo.page === 2 && afterRedo.api === 2 && placementCalls.length === 2 && placementCalls.every((c) => c.status === 200) && !/fetch|didn't go through|failed/i.test(sayRedo),
    `Redo took the turn back to ${afterRedo.page} (API ${afterRedo.api}), PUT /placement answered ${placementCalls.map((c) => `${c.active ? "redo" : "undo"} ${c.status}`).join(", ")}; the line says "${sayRedo}"`, JSON.stringify({ afterRedo, placementCalls, sayRedo }));
  void b;
  say("No page errors", errors.length === 0, "none", errors.slice(0, 4).join(" | "));
} catch (e) { console.log(`stopped: ${String(e?.message ?? e).split("\n")[0]}`); verdicts.set("run", false); }
finally {
  for (const id of created) { try { if (api) await fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": "cleanup" } }); } catch { /* best effort */ } }
  await browser.close();
}
const failed = [...verdicts].filter(([, ok]) => !ok).map(([n]) => n);
console.log(failed.length ? `FAIL: ${failed.join(", ")}` : "ALL PASS");
process.exit(failed.length ? 1 : 0);
