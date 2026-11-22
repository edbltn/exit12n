// node check-it-works/87-undo-shows-it.mjs [--url http://localhost:5173/] [--api <the votes API; default: the one the page calls>] [--shots dir]
// Eric's undo (panel+phases round, 2026-11-19): "it zooms to where the action happened and then shows it disappear.
// Under the hood the change is already applied, so it holds even if I cancel the interaction midway."
// Driven headlessly with the real pointer where a hand would use it:
//   Placement undone: a bench of mine put down far off screen; Undo pressed. The API's row has no + of mine within a
//     moment (the write is at the press, before the camera moves); the camera then flies to the bench while it still
//     stands on the map; then it fades and is gone from the map; the status line says "Undone: place Bench".
//   Redo: the camera flies there again and the bench fades in; the API's row has my + again.
//   A touch midway: Undo pressed, the pointer pressed on the map while the camera is flying: the flight stops where it
//     is, the API's row already shows the change, the bench is off the map (no fade left to wait for).
//   A vote undone: my + on someone else's bench (placed by a second browser); Undo takes it back in the API, flies to
//     that bench and selects it.
//   Reduced motion (a browser that asks for it): Undo applies at once, the camera does not move, nothing fades, and the
//     status line says what was undone.
// Every row the run made is deleted in a `finally`. Refuses the shared API (:5112) unless --allow-shared.
// Run it under the machine-wide lock, on a scratch stack:
//   lockf -k -t 1200 /tmp/exit12n-headless.lock node --import ./check-it-works/03-use-the-gpu.mjs check-it-works/87-undo-shows-it.mjs --url … --api …
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const shots = opt("--shots", "shots/87-undo-shows-it");
mkdirSync(shots, { recursive: true });
const url = new URL(opt("--url", "http://localhost:5173/"));
url.searchParams.set("view", "viaduct");
url.searchParams.set("tip", "0");
let api = opt("--api", null);
if (/:5112\b/.test(api ?? url.toString()) && !args.includes("--allow-shared")) { console.error("Refusing the shared API (:5112): pass --api to your own, or --allow-shared"); process.exit(2); }
const t0 = Date.now();
const log = (m) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)} s] ${m}`);
log("started");

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
const verdicts = new Map();
const say = (name, ok, pass, fail = "") => { verdicts.set(name, ok); console.log(ok ? `${name}: PASS (${pass})` : `${name}: FAIL${fail ? ` (${fail})` : ""}`); };
const firstLine = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 300);
async function step(name, fn) { try { return await fn(); } catch (e) { say(name, false, "", `stopped: ${firstLine(e)}`); return null; } }

const created = new Map(); // row id -> the device that made it
const pendingSeen = [];
const contexts = [];

async function open(label, contextOptions = {}, who = label) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, ...contextOptions });
  contexts.push(context);
  const page = await context.newPage();
  await page.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } });
  // the Sign in view (it opens by itself on every signed-out load where accounts are on; check 89 reads it) is closed the once, as it appears
  await page.addInitScript(() => { let put = false; new MutationObserver(() => { if (!put && document.getElementById("rail")?.dataset.view === "sign-in") { put = true; document.getElementById("panel-close")?.click(); } }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-view"] }); });
  page.on("request", (r) => { const m = /^(.*)\/submissions(\?|$)/.exec(r.url()); if (m && !api) api = m[1]; });
  let device = null;
  page.on("response", (r) => {
    if (r.request().method() !== "POST" || !/\/submissions$/.test(new URL(r.url()).pathname) || r.status() >= 300) return;
    pendingSeen.push(r.json().then((s) => { if (s?.id) created.set(s.id, r.request().headers()["x-voter-id"] ?? device); }, () => {}));
  });
  page.on("pageerror", (e) => errors.push(`${label} pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon") && !m.text().includes("ERR_CONNECTION_RESET")) errors.push(`${label} console: ${m.text().slice(0, 300)}`); });
  await page.goto(url.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
  device = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
  log(`${label}: page up`);
  // Put the fixture inside the retained easement, independently of the named view.
  await page.evaluate(() => { const rig = window.exit12n.rig; rig.goTo({ ...rig.pose, x: -360, y: -560 }, false); });
  const need = (what, fn, arg, ms = 30_000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => { throw new Error(`${what}: not within ${ms / 1000} s`); });
  const frames = async (k = 2) => {
    for (let i = 0; i < k; i++) {
      const n = await page.evaluate(() => { window.exit12n.requestRender(); return window.exit12n.frameStats.frames; });
      await need("a frame drawn", (n) => window.exit12n.frameStats.frames > n, n, 60_000);
    }
  };
  const pose = () => page.evaluate(() => { const p = window.exit12n.rig.pose; return { x: p.x, y: p.y, h: p.headingDeg, d: p.distance }; });
  const settle = () => page.waitForFunction(() => window.exit12n.tools.history?.busy() === false && window.exit12n.tools.writesInFlight?.() === 0, null, { timeout: 20_000 }).catch(() => {});
  const status = () => page.evaluate(() => document.querySelector("#status [role=status]")?.textContent ?? "");
  // since 2026-11-21 an action notice goes by itself after 6 s (10 s with a button): the words are read as they stand, soon after the press
  const saidSoon = async (ms = 3000) => { const until = Date.now() + ms; let w = ""; while (!w && Date.now() < until) { w = await status(); if (!w) await new Promise((r) => setTimeout(r, 100)); } return w; };
  const onMap = (id) => page.evaluate((id) => window.exit12n.tools.visible().some((s) => s.id === id), id);
  /** Undo's flight, the way the page does it: the tool's hook is the visits' flyTo (05 wires it in the finished app). */
  const wire = () => page.evaluate(() => { const { tools, visits } = window.exit12n; tools.setFlight((ids) => visits.flyTo(ids)); });
  // Undo and Redo where they are on screen (the toolbar); with the one bar (Exit 12N since 2026-11-20) they are rows of the
  // hamburger, a view of the panel that would cover what this check watches, so there the same button is pressed in
  // place (its own click handler, as a tap on the row runs) without opening the menu. Check 28 reads the rows themselves.
  const press = async (which) => {
    await need(`${which} enabled`, (id) => { const b = document.getElementById(id); return !!b && !b.disabled; }, `${which}-action`, 10_000);
    const onScreen = await page.evaluate((id) => { const e = document.getElementById(id), r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && !e.closest("[hidden]"); }, `${which}-action`);
    if (onScreen) await page.click(`#${which}-action`); else await page.evaluate((id) => document.getElementById(id).click(), `${which}-action`);
  };
  const shot = (name) => page.screenshot({ path: `${shots}/${label}-${name}.png`, timeout: 60_000 }).catch((e) => console.log(`screenshot ${name} skipped: ${firstLine(e)}`));
  /** A bench of mine `east` m east of the view's focus, with the camera taken `away` m west of it, nothing selected. */
  const lay = (east, away) => page.evaluate(async ([east, away]) => {
    const { tools, grid, rig } = window.exit12n;
    const { x: fx, y: fy } = rig.pose;
    tools.setMode("place");
    await tools.setStyle({ typeId: "add-bench" });
    const b = await tools.placeDot(grid.local.toLatLon(fx + east, fy));
    tools.select(null);
    const [x, y] = b.coords[0];
    rig.goTo({ x: x - away, y, headingDeg: rig.pose.headingDeg, distance: 45 }, false);
    return { id: b.id, x, y };
  }, [east, away]);
  return { page, device: () => device, need, frames, pose, settle, status, saidSoon, onMap, wire, press, shot, lay };
}

const row = (id) => fetch(`${api}/submissions`).then((r) => r.json()).then((l) => l.find((s) => s.id === id) ?? null);
async function rowUntil(what, id, pred, ms = 15_000) {
  const deadline = Date.now() + ms;
  for (;;) {
    const r = await row(id);
    if (pred(r)) return r;
    if (Date.now() > deadline) throw new Error(`${what}: the API's row not within ${ms / 1000} s (${JSON.stringify(r?.votes)})`);
    await new Promise((res) => setTimeout(res, 100));
  }
}
const away = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Watch the camera and the map for `ms` after a press: every 40 ms the camera's distance from the bench and whether the bench
 *  stands on the map. The flight frames the bench from afar (and clear of the panel), so "arrived" means the camera came to
 *  rest nearer than it began, not that it is on top of it. */
async function watch(a, from, bench, ms = 7000) {
  const samples = [], t = Date.now();
  while (Date.now() - t < ms) {
    const [p, on] = [await a.pose(), await a.onMap(bench.id)];
    samples.push({ t: Date.now() - t, d: away(p, bench), moved: away(p, from), on });
    await sleep(40);
  }
  const n = samples.length;
  // the last moment the camera moved more than a metre between samples
  let rest = 0;
  for (let i = 1; i < n; i++) if (Math.abs(samples[i].moved - samples[i - 1].moved) > 0.3) rest = i;
  return { samples, rest, final: samples[n - 1], flew: samples.some((s) => s.moved > 3), nearer: samples[n - 1].d < away(from, bench) * 0.7,
    stoodWhileFlying: samples.slice(0, rest + 1).some((s) => s.moved > 3 && s.on), onAtRest: samples[Math.min(n - 1, rest + 1)].on,
    goneAfter: samples.slice(rest + 1).some((s) => !s.on), heldOff: samples.slice(0, rest + 1).some((s) => s.moved > 3 && !s.on) };
}

try {
  const a = await open("desk");
  const { page } = a;
  await a.wire();
  let voter = null;
  const myVote = (r) => r?.votes?.find((v) => v.voterId === voter)?.dir ?? 0;

  const one = await step("Setup", () => a.lay(60, 70));
  if (!one) throw new Error("no bench to work with");
  voter = (await rowUntil("the bench's own +", one.id, (r) => r?.votes?.length === 1)).votes[0].voterId;
  await a.settle();
  await a.frames(2);
  const start = await a.pose();
  log(`bench at ${one.x.toFixed(0)},${one.y.toFixed(0)}, camera ${away(start, one).toFixed(0)} m off`);

  await step("Placement undone", async () => {
    const was = await a.onMap(one.id);
    const pressedAt = Date.now();
    await a.press("undo");
    const wordsAtPress = await a.saidSoon();
    const gone = await rowUntil("my + taken back at the press", one.id, (r) => !!r && myVote(r) === 0, 4000);
    const writeMs = Date.now() - pressedAt;
    // the camera flies there while the bench still stands
    const w = await watch(a, start, one);
    const stoodDuringFlight = w.stoodWhileFlying, flew = w.flew, arrived = w.nearer, seenFading = w.onAtRest && w.goneAfter, goneFromMap = !w.final.on, last = w.final;
    await a.settle();
    const words = wordsAtPress || (await a.status());
    await a.shot("after-undo");
    say("Placement undone", was && gone.votes.length === 0 && flew && stoodDuringFlight && arrived && seenFading && goneFromMap && /Undone: place Bench/.test(words),
      `the API had my + off after ${writeMs} ms (at the press), the camera flew to within ${last.d.toFixed(0)} m of the bench (from ${away(start, one).toFixed(0)}) while it stood, it faded and left the map, status "${words}"`,
      JSON.stringify({ was, votes: gone.votes, flew, stoodDuringFlight, arrived, seenFading, goneFromMap, words, last }));
  });

  await step("Redo", async () => {
    await a.page.evaluate(([x, y]) => { const r = window.exit12n.rig; r.goTo({ x: x - 70, y, headingDeg: r.pose.headingDeg, distance: 45 }, false); }, [one.x, one.y]);
    await a.frames(2);
    const from = await a.pose();
    await a.press("redo");
    const back = await rowUntil("my + back at the press", one.id, (r) => myVote(r) === 1, 4000);
    const w = await watch(a, from, one);
    const hidden = w.heldOff, flew = w.flew, shown = w.final.on;
    await a.settle();
    say("Redo", back.votes.length === 1 && flew && shown, `the API had my + back at the press, the camera flew to the bench${hidden ? " (it was held off the map until it landed)" : ""} and it faded back in`, JSON.stringify({ votes: back.votes, flew, hidden, shown }));
  });

  await step("A touch midway", async () => {
    const two = await a.lay(30, 90);
    const t = await rowUntil("the second bench's own +", two.id, (r) => r?.votes?.length === 1);
    void t;
    await a.settle();
    await a.frames(2);
    const from = await a.pose();
    await a.press("undo");
    // the camera is on its way: the first moments of the flight, then a press on the map
    let p = from;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) { p = await a.pose(); if (away(p, from) > 4) break; await sleep(30); }
    const moving = away(p, from) > 4;
    await page.mouse.move(640, 700); await page.mouse.down(); await page.mouse.up();
    const at = await a.pose();
    await sleep(700);
    const later = await a.pose();
    const stopped = away(at, later) < 1.5 && away(later, two) > 8;
    const r = await rowUntil("the change applied", two.id, (r) => !!r && myVote(r) === 0, 4000);
    await sleep(400);
    const off = !(await a.onMap(two.id));
    await a.settle();
    say("A touch midway", moving && stopped && r.votes.length === 0 && off, `the press stopped the flight ${away(from, later).toFixed(0)} m in (${away(later, two).toFixed(0)} m short), the API already showed my + off, the bench was off the map`, JSON.stringify({ moving, stopped, votes: r.votes, off }));
  });

  await step("A vote undone", async () => {
    const b = await open("other", {}, "other");
    await b.wire();
    const theirs = await b.lay(50, 0);
    await rowUntil("their bench", theirs.id, (r) => !!r);
    await b.settle();
    await page.evaluate(() => window.exit12n.tools.refresh());
    await a.need("their bench in my list", (id) => window.exit12n.tools.submissions().some((s) => s.id === id), theirs.id, 20_000);
    await page.evaluate(({ x, y }) => { const r = window.exit12n.rig; r.goTo({ x: x - 80, y, headingDeg: r.pose.headingDeg, distance: 45 }, false); }, theirs);
    await a.frames(2);
    await page.evaluate((id) => window.exit12n.tools.voteOn(id, 1), theirs.id);
    await rowUntil("my + on their bench", theirs.id, (r) => myVote(r) === 1);
    await a.settle();
    const from = await a.pose();
    const title = await page.evaluate(() => document.getElementById("undo-action")?.title);
    await a.press("undo");
    await rowUntil("my + taken back", theirs.id, (r) => myVote(r) === 0, 5000);
    let flew = false;
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) { const p = await a.pose(); flew ||= away(p, from) > 3; if (away(p, theirs) < 5) break; await sleep(60); }
    await a.settle();
    const sel = await page.evaluate(() => [...window.exit12n.tools.selectedIds()]);
    say("A vote undone", /vote for Bench/.test(title ?? "") && flew && sel.length === 1 && sel[0] === theirs.id, `"${title}" took my + back in the API, flew to their bench and selected it`, JSON.stringify({ title, flew, sel }));
    await b.page.context().close().catch(() => {});
  });

  await step("Reduced motion", async () => {
    const r = await open("reduced", { reducedMotion: "reduce" });
    await r.wire();
    const mine = await r.lay(60, 70);
    const voterR = (await rowUntil("the bench's own +", mine.id, (x) => x?.votes?.length === 1)).votes[0].voterId;
    await r.settle();
    await r.frames(2);
    const from = await r.pose();
    await r.press("undo");
    const wordsAtPress = await r.saidSoon();
    await rowUntil("my + taken back", mine.id, (x) => !!x && (x.votes.find((v) => v.voterId === voterR)?.dir ?? 0) === 0, 4000);
    await sleep(1200);
    const after = await r.pose();
    const off = !(await r.onMap(mine.id));
    const words = wordsAtPress || (await r.status());
    say("Reduced motion", away(from, after) < 0.5 && off && /Undone: place Bench/.test(words), `with reduced motion the camera stayed put, the bench left the map at once, status "${words}"`, JSON.stringify({ moved: away(from, after), off, words }));
  });
} catch (e) {
  say("Run", false, "", firstLine(e));
} finally {
  await Promise.all(pendingSeen);
  const cleaned = { deleted: 0, of: created.size, left: [] };
  if (api) {
    for (const [id, who] of created) {
      if (!who) { cleaned.left.push(`${id} (no voter)`); continue; }
      const status = await fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": who } }).then((r) => r.status, () => 0);
      if (status === 204 || status === 404) cleaned.deleted++; else cleaned.left.push(`${id} (${status})`);
    }
  }
  console.log("cleaned:", JSON.stringify(cleaned));
  if (cleaned.left.length) say("Cleanup", false, "", `${cleaned.left.length} drawing(s) left: ${cleaned.left.join(", ")}`);
  if (errors.length) console.log("page errors:\n  " + errors.join("\n  "));
  await Promise.all(contexts.map((c) => c.close().catch(() => {})));
  await browser.close();
  console.log(`took ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
const all = ["Placement undone", "Redo", "A touch midway", "A vote undone", "Reduced motion"];
process.exit(all.every((n) => verdicts.get(n) === true) && ![...verdicts.values()].includes(false) && errors.length === 0 ? 0 : 1);
