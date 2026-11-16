// node check-it-works/40-describe-in-tales.mjs --url http://localhost:<vite>/ --api http://127.0.0.1:<api>/api --tales http://localhost:<fake Tales>/ [--db <the API's votes.sqlite>] [--out shots/m6-tales-room.png] [--allow-shared]
// Needs the app, its API and the API's fake Tales room (60-describe-hotspots/20-fake-a-tales-room.py, which posts the
// description back to that API). Seeds its own hotspot (a bench, its author's + and one other voter's), opens that
// hotspot's Tales link, checks the room shows the stats lines, types a description, finishes, and checks it came back.
// So it passes on an empty database, and never describes someone else's hotspot. In a `finally` it takes the other
// vote back and deletes the bench; the description row goes too when --db names the API's SQLite file (the API has no
// route that deletes one). It refuses the shared stack (API :5112, or the Vite on :5173 that proxies to it) unless --allow-shared.
import { chromium } from "playwright";
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const out = opt("--out", "shots/m6-tales-room.png");
mkdirSync(dirname(out), { recursive: true });
const url = new URL(opt("--url", "http://localhost:5173/")); url.searchParams.set("view", "viaduct"); url.searchParams.set("nowindow", "1");
const tales = new URL(opt("--tales", "http://localhost:5151/")).origin + "/";
const db = opt("--db", null);
const OTHER = "voter-tales-check-01";
const DESCRIPTION = "Benches and trees where the ramp meets Riverside Drive: a shaded place to sit above the parkway, with the bike lane from 12th Avenue passing it.";
const t0 = Date.now();

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
let api = opt("--api", null), me = null, benchId = null, hotspotId = null, describedNew = false, ok = false;
const need = (page, what, fn, arg, ms = 60_000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => { throw new Error(`${what}: not within ${ms / 1000} s`); });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await page.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } }); // not a first visit: the name plate's question (20/80) is check 42's
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon")) errors.push(`console: ${m.text().slice(0, 300)}`); });
  page.on("request", (r) => { const m = /^(.*)\/submissions(\?|$)/.exec(r.url()); if (m && !api) api = m[1]; });
  await page.goto(url.toString(), { waitUntil: "load" });
  // on an empty database there is no hotspot result until a drawing is there: wait for the step, not its result
  await page.waitForFunction(() => !!window.exit12n?.describer && !!window.exit12n?.hotspots && !!window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
  if (!api) throw new Error("the page called no votes API (is it running?)");
  // the shared stack: its API (:5112), or its Vite dev server (:5173), which proxies /api there
  if ((new URL(api).port === "5112" || url.port === "5173") && !args.includes("--allow-shared")) throw new Error(`refusing the shared stack (${url.host}, API ${api}): its database holds Eric's drawings; pass your own --url/--api/--tales, or --allow-shared`);
  me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));

  // its own hotspot: a bench on the ramp's pavement, its author's + and one other voter's
  benchId = await page.evaluate(async () => {
    const { tools } = window.exit12n;
    tools.select(null); tools.setMode("place");
    await tools.setStyle({ typeId: "add-bench" });
    const b = await tools.placeDot({ lat: 40.8163, lon: -73.962665 });
    tools.select(null);
    return b.id;
  });
  const voted = await fetch(`${api}/submissions/${benchId}/vote`, { method: "POST", headers: { "Content-Type": "application/json", "X-Voter-Id": OTHER }, body: JSON.stringify({ dir: 1 }) });
  if (voted.status !== 200) throw new Error(`the other voter's + was refused (${voted.status})`);
  await page.evaluate(() => window.exit12n.tools.refresh());
  await need(page, "a hotspot with the seeded bench", (id) => !!window.exit12n.hotspots.result?.hotspots.some((h) => h.memberIds.includes(id)), benchId);
  hotspotId = await page.evaluate((id) => window.exit12n.hotspots.result.hotspots.find((h) => h.memberIds.includes(id)).id, benchId);
  // a hotspot that already has a description is someone's: leave it alone
  const before = await fetch(`${api}/hotspots/${hotspotId}/description`);
  if (before.status !== 204) throw new Error(`the seeded bench joined hotspot ${hotspotId}, which already has a description (${before.status}): not touching it`);
  describedNew = true;

  const opened = await page.evaluate(async (id) => {
    const { hotspots, describer } = window.exit12n;
    const h = hotspots.result.hotspots.find((x) => x.id === id);
    hotspots.select(h.id);
    const row = await describer.open(h, hotspots.selected.summary);
    return { hotspotId: h.id, turn: row.turn, name: row.name, url: row.room_url, prompt: row.prompt };
  }, hotspotId);
  console.log(`room link for ${opened.hotspotId} (turn ${opened.turn}): ${opened.url.slice(0, 80)}…`);
  if (!opened.url.startsWith(tales)) throw new Error(`the link is not the fake room's (${tales}): ${opened.url.slice(0, 60)}`);

  const room = await browser.newPage({ viewport: { width: 900, height: 700 } });
  await room.goto(opened.url, { waitUntil: "load" });
  const promptShown = await room.locator("#prompt").innerText();
  const nameShown = await room.locator("h1").innerText();
  await room.screenshot({ path: out });
  console.log(`screenshot (room, before finishing): ${out}`);
  await room.fill("textarea[name=description]", DESCRIPTION);
  await room.click("button");
  await room.waitForSelector(".done", { timeout: 30_000 });
  const roomAfter = out.replace(/\.png$/, "-finished.png");
  await room.screenshot({ path: roomAfter });
  console.log(`screenshot (room, finished): ${roomAfter}`);

  // Back in the app: re-select the hotspot, read the description from the API, and wait for the card to show it.
  const description = await page.evaluate(async (id) => {
    const { hotspots, describer } = window.exit12n;
    hotspots.select(null); hotspots.select(id);
    return (await describer.current(id))?.description ?? null;
  }, opened.hotspotId);
  const shown = await page.waitForFunction(() => (document.querySelector("#describe-slot")?.innerText ?? "").includes("Benches and trees"), null, { timeout: 30_000 }).then(() => true, () => false);
  const panel = await page.evaluate(() => document.querySelector("#describe-slot")?.innerText.slice(0, 300) ?? null);
  const appShot = out.replace(/\.png$/, "-app.png");
  await page.screenshot({ path: appShot, timeout: 60_000 }).then(() => console.log(`screenshot (app with description): ${appShot}`), (e) => console.log(`screenshot ${appShot} skipped: ${String(e.message).split("\n")[0]}`));
  console.log(JSON.stringify({ name: nameShown, promptShown, description, panel }, null, 1));
  ok = nameShown === opened.name && promptShown.includes("voted on this") && promptShown.includes("drawings in this area") && (description ?? "").startsWith("Benches and trees") && shown;
  console.log(ok ? "M6 checks: PASS (its own hotspot's room shows the stats lines, the finished description comes back to the API and the card)" : "M6 checks: FAIL");
} catch (e) {
  console.log(`M6 checks: FAIL (stopped: ${String(e?.message ?? e).split("\n")[0]})`);
} finally {
  // Leave the store as it was: the other vote back, the bench gone, its description row too (with --db).
  const left = [];
  if (benchId && api) {
    await fetch(`${api}/submissions/${benchId}/vote`, { method: "POST", headers: { "Content-Type": "application/json", "X-Voter-Id": OTHER }, body: JSON.stringify({ dir: 0 }) }).catch(() => {});
    const status = me ? await fetch(`${api}/submissions/${benchId}`, { method: "DELETE", headers: { "X-Voter-Id": me } }).then((r) => r.status, () => 0) : 0;
    if (status !== 204 && status !== 404) left.push(`bench ${benchId} (${status})`);
  }
  if (describedNew && hotspotId) {
    if (db && /^hs-[a-z]-[0-9a-z]+$/.test(hotspotId)) {
      const r = spawnSync("sqlite3", [db, `DELETE FROM hotspot_descriptions WHERE hotspot_id = '${hotspotId}'; SELECT changes();`], { encoding: "utf8" });
      if (r.status !== 0) left.push(`description ${hotspotId} (sqlite3: ${r.stderr.trim()})`);
    } else left.push(`description ${hotspotId} (no --db: the API has no route that deletes one)`);
  }
  console.log(left.length ? `cleanup: left ${left.join(", ")}` : "cleanup: the bench, its votes and its description removed");
  if (left.some((l) => l.startsWith("bench"))) { ok = false; console.log("Cleanup: FAIL"); }
  if (errors.length) console.log("page errors:\n  " + errors.join("\n  "));
  await browser.close();
  console.log(`took ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
process.exit(ok && errors.length === 0 ? 0 : 1);
