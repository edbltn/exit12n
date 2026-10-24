// node check-it-works/20-draw-and-vote.mjs [--out shots/m3-drawing.png] [--shots dir] [--api <the votes API; default: the one the page calls>]
// Drives step 30 headlessly through the same gestures a hand makes: place a tree and a bench
// (moved and turned), each provisional until its + saves it (an unconfirmed one is discarded,
// never saved), press out a path over the bluff and cast + on release (that saves it),
// extend it from its end, bend its body, move the bend; checks path lengths
// against chords and that each gesture re-routes only the legs it touches. Then the study
// areas: a place and a path in the neighbourhood (beyond the 1 m grid, routed on the 2 m one)
// are accepted, a place in New Jersey is refused. With the real pointer: hovering the path
// shows one hollow circle on its nearest 0.5 m node, a press and drag there makes a bend (the
// circle filled while it moves), a click on that bend removes it. The lock: a second voter's +
// on the bench makes the author's move come back 409 and the card say "Fixed"; a vote landing
// on the path while it is being dragged (the live channel's refresh) drops the drag. Every row
// the run made is deleted at the end.
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const out = opt("--out", "shots/m3-drawing.png");
mkdirSync(dirname(out), { recursive: true });
const shots = opt("--shots", dirname(out));
mkdirSync(shots, { recursive: true });
const url = new URL(opt("--url", "http://localhost:5173/"));
url.searchParams.set("view", "viaduct");

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
// the votes API the page itself calls (the dev proxy, or a build's own API URL): the second voter goes there too
let api = opt("--api", null);
page.on("request", (r) => { const m = /^(.*)\/submissions(\?|$)/.exec(r.url()); if (m && !api) api = m[1]; });
const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
// (the 409s the lock check provokes are expected: the browser logs each refused request)
page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon") && !m.text().includes("status of 409")) errors.push(`console: ${m.text().slice(0, 300)}`); });
await page.goto(url.toString(), { waitUntil: "load" });
await page.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
const refused = [];
page.on("response", (res) => { if (res.status() === 409) refused.push(`${res.request().method()} ${new URL(res.url()).pathname}`); });

const result = await page.evaluate(async () => {
  const { tools, grid } = window.exit12n;
  const len = (coords) => coords.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - coords[i][0], p[1] - coords[i][1], p[2] - coords[i][2]), 0);
  const chord = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const latLonOf = ([x, y]) => grid.local.toLatLon(x, y);
  const r = { before: tools.submissions().length };
  // 0. a place that is never confirmed: shown while it waits, never saved, gone when something else is chosen
  tools.setMode("place");
  await tools.placeDot({ lat: 40.8177, lon: -73.9611 });
  r.unconfirmed = { saved: tools.submissions().length - r.before, selected: !!tools.selected() };
  tools.select(null);
  r.unconfirmed.afterDiscard = tools.submissions().length - r.before;
  // 1. a tree, placed on the ramp's pavement (the easement), and the author's + that places it
  tools.setMode("place");
  const dot = await tools.placeDot({ lat: 40.8163, lon: -73.962665 });
  await tools.vote(1);
  r.dot = { typeId: dot.typeId, shape: dot.shape, widthM: dot.widthM, color: dot.color, z: +dot.coords[0][2].toFixed(2) };
  // 2. a bench: placed, widened, turned, and dragged 3 m east
  tools.select(null); // style changes apply to the selection, so let the tree go first
  tools.setMode("place");
  await tools.setStyle({ typeId: "add-bench" });
  const bench = await tools.placeDot({ lat: 40.8179, lon: -73.9606 });
  await tools.vote(1);
  await tools.setStyle({ widthM: 4 });
  await tools.setRotation(30);
  const [bx, by] = bench.coords[0];
  const movedBench = await tools.moveShape(bench.id, latLonOf([bx + 3, by]));
  r.bench = { typeId: movedBench.typeId, shape: movedBench.shape, widthM: movedBench.widthM, rotationDeg: movedBench.rotationDeg, movedM: +(movedBench.coords[0][0] - bx).toFixed(2) };
  // 3. a bike lane pressed out from 12th Ave up to the bluff via Tiemann Pl, + cast on release (that saves it)
  const line = await tools.drawPath({ lat: 40.81915, lon: -73.95935 }, { lat: 40.8159, lon: -73.9602 });
  await tools.vote(1);
  r.votedOnRelease = tools.selected().votes.length;
  // 4. extended from its end to the bluff: one new leg
  let before = tools.routeStats.legs;
  const longer = await tools.extendLine(line.id, "end", { lat: 40.816, lon: -73.9622 });
  r.extend = { legsRerouted: tools.routeStats.legs - before, waypoints: longer.waypoints.length };
  const wp = longer.waypoints;
  r.line = { typeId: longer.typeId, widthM: longer.widthM, color: longer.color, points: longer.coords.length, waypoints: wp.length,
    pathM: +len(longer.coords).toFixed(1), chordsM: +(chord(wp[0], wp[1]) + chord(wp[1], wp[2])).toFixed(1),
    zRange: [Math.min(...longer.coords.map((c) => c[2])).toFixed(1), Math.max(...longer.coords.map((c) => c[2])).toFixed(1)] };
  // how far does the path stray from the straight chords (max perpendicular distance, metres)?
  let maxDev = 0;
  for (let i = 0; i < wp.length - 1; i++) {
    const a = wp[i], b = wp[i + 1]; const ab = [b[0] - a[0], b[1] - a[1]]; const L = Math.hypot(...ab);
    for (const c of longer.coords) { const t = ((c[0] - a[0]) * ab[0] + (c[1] - a[1]) * ab[1]) / (L * L); if (t < 0 || t > 1) continue; const px = a[0] + t * ab[0], py = a[1] + t * ab[1]; maxDev = Math.max(maxDev, Math.hypot(c[0] - px, c[1] - py)); }
  }
  r.line.maxDeviationM = +maxDev.toFixed(1);
  // 5. its body grabbed a quarter of the way along the first leg and dragged 40 m north: a bend, both halves re-routed
  const grab = longer.coords[Math.floor(longer.coords.length / 6)];
  before = tools.routeStats.legs;
  const bent = await tools.bendLine(line.id, latLonOf(grab), latLonOf([grab[0], grab[1] + 40]));
  r.bend = { legsRerouted: tools.routeStats.legs - before, waypoints: bent.waypoints.length, pathM: +len(bent.coords).toFixed(1) };
  // 6. the new bend dragged 15 m east: the two legs beside it re-routed
  before = tools.routeStats.legs;
  const [kx, ky] = bent.waypoints[1];
  const moved = await tools.moveBend(line.id, 1, latLonOf([kx + 15, ky]));
  r.move = { legsRerouted: tools.routeStats.legs - before, waypoints: moved.waypoints.length, pathM: +len(moved.coords).toFixed(1) };
  // 7. width clamp, and the vote cast on release still stands
  await tools.setStyle({ widthM: 500 });
  r.clampedWidth = tools.selected().widthM;
  await tools.setStyle({ widthM: 2.4 });
  r.net = tools.selected().votes.reduce((n, v) => n + v.dir, 0);
  r.routeMs = +(tools.routeStats.totalMs / tools.routeStats.legs).toFixed(1);
  r.lineId = line.id; // drawings added by this run (the local db may hold earlier ones)
  r.benchId = bench.id;
  // 8. the study areas: the 96th St courts and Riverside Park at W 100th-103rd are the neighbourhood (tier 1)
  const { region, grids } = window.exit12n;
  const tierOf = (p) => { const [x, y] = grids.toLocal(p.lat, p.lon); return region.tierAt(x, y); };
  const courts = { lat: 40.7969, lon: -73.9770 }, park100 = { lat: 40.7995, lon: -73.9740 }, park103 = { lat: 40.8020, lon: -73.9722 }, nj = { lat: 40.8150, lon: -73.9790 };
  r.tiers = { ramp: tierOf({ lat: 40.8163, lon: -73.962665 }), courts: tierOf(courts), park: tierOf(park103), newJersey: tierOf(nj) };
  tools.select(null);
  tools.setMode("place");
  await tools.setStyle({ typeId: "add-bench" });
  const bDot = await tools.placeDot(courts);
  await tools.vote(1);
  const bLine = await tools.drawPath(park100, park103);
  await tools.vote(1);
  r.neighbourhood = { dotZ: +bDot.coords[0][2].toFixed(2), linePoints: bLine.coords.length, linePathM: +len(bLine.coords).toFixed(1), lineChordM: +chord(bLine.waypoints[0], bLine.waypoints[1]).toFixed(1) };
  tools.setMode("place");
  try { await tools.placeDot(nj); r.newJersey = "accepted"; } catch (e) { r.newJersey = String(e.message); }
  // this run's drawings, counted by id (other people, and other checks, may be drawing in the same store meanwhile)
  r.ids = [dot.id, bench.id, line.id, bDot.id, bLine.id];
  r.count = r.ids.filter((id) => tools.submissions().some((s) => s.id === id)).length;
  tools.setMode("select");
  tools.select(line.id);
  await tools.modelsSettled();
  return r;
});
await page.waitForTimeout(1500);
await page.screenshot({ path: out });
console.log(`screenshot: ${out}`);

// ── with the real pointer: the waypoint nodes on the path ──
const frame = (id, distance) => page.evaluate(([id, distance]) => {
  const { tools, rig } = window.exit12n;
  const s = tools.submissions().find((d) => d.id === id);
  const c = s.kind === "point" ? s.coords[0] : s.coords[Math.floor(s.coords.length * 0.1)];
  rig.goTo({ x: c[0], y: c[1], headingDeg: rig.pose.headingDeg, distance }, false);
  window.exit12n.requestRender();
}, [id, distance]);
const screenAt = (x, y) => page.evaluate(([x, y]) => window.exit12n.screenOf(x, y), [x, y]);
const lineNow = () => page.evaluate((id) => window.exit12n.tools.submissions().find((d) => d.id === id), result.lineId);
const nodes = () => page.evaluate(() => [...document.querySelectorAll(".waypoint-node")].map((e) => e.style.background));
// software WebGL draws a frame in about a second here: wait for what is asserted rather than for a fixed time
const until = (fn, arg, ms = 15_000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
const filledNode = () => [...document.querySelectorAll(".waypoint-node")].some((e) => e.style.background !== "transparent");
/** The pointer onto a line of mine near one of some local points, where a press would take it: the hover lands on it
 *  and its hollow circle shows (nothing standing in front). Each point projected, then nudged up or down (the rendered
 *  terrain's level of detail can sit a little off the heights the projection uses). */
async function aimAt(id, points) {
  for (const [x, y] of points) {
    const s = await screenAt(x, y);
    for (const dy of [0, -5, 5, -10, 10]) {
      await page.mouse.move(s.x - 2, s.y + dy); await page.mouse.move(s.x, s.y + dy);
      if (await until((id) => window.exit12n.state.hover?.id === id && !!document.querySelector(".waypoint-node"), id, 4000)) return { x: s.x, y: s.y + dy };
    }
  }
  return null;
}
const along = (coords, fractions) => fractions.map((f) => coords[Math.floor(coords.length * f)]);
/** A grip on a line of mine where nothing stands in front, as a person finds one by turning the view: each point in
 *  turn at the centre of the view, from a few headings, until the pointer there takes it. */
async function findGrip(id, points) {
  for (const [x, y] of points) for (const headingDeg of [160, 340, 70, 250]) {
    await page.evaluate(([x, y, headingDeg]) => { window.exit12n.rig.goTo({ x, y, headingDeg, distance: 120 }, false); window.exit12n.requestRender(); }, [x, y, headingDeg]);
    await page.waitForTimeout(1500);
    const at = await aimAt(id, [[x, y]]);
    if (at) return at;
  }
  return null;
}
// the name plate (first visit) out of the way; others' drawings (earlier runs may have drawn on the same spot) hidden
// while the pointer works, so it meets this run's path
await page.locator("#name-plate button", { hasText: "Skip" }).click({ timeout: 15_000 }).catch(() => {});
await page.evaluate(() => { window.exit12n.tools.select(null); window.exit12n.tools.setShowOthers(false); });
await frame(result.lineId, 160);
await page.waitForTimeout(800);
const before = await lineNow();
const fractions = [0.1, 0.3, 0.5, 0.2, 0.4, 0.6];
const hs = (await findGrip(result.lineId, along(before.coords, fractions))) ?? { x: 0, y: 0 };
const wp = { hover: await nodes() };
await page.screenshot({ path: `${shots}/v11-waypoint-hover.png` });
await page.mouse.down();
for (let i = 1; i <= 10; i++) await page.mouse.move(hs.x, hs.y - 6 * i);
await until(filledNode);
wp.drag = await nodes();
await page.screenshot({ path: `${shots}/v11-waypoint-drag.png` });
await page.mouse.up();
await page.waitForFunction(([id, n]) => window.exit12n.tools.submissions().find((d) => d.id === id)?.waypoints.length === n + 1, [result.lineId, before.waypoints.length], { timeout: 15_000 }).catch(() => {});
const bent = await lineNow();
wp.made = bent.waypoints.length - before.waypoints.length;
const made = bent.waypoints.find((w) => !before.waypoints.some((b) => Math.hypot(b[0] - w[0], b[1] - w[1]) < 0.01));
if (made) {
  const bs = await aimAt(result.lineId, [made]);
  if (bs) await page.mouse.click(bs.x, bs.y);
  await page.waitForFunction(([id, n]) => window.exit12n.tools.submissions().find((d) => d.id === id)?.waypoints.length === n, [result.lineId, before.waypoints.length], { timeout: 15_000 }).catch(() => {});
}
wp.afterClick = (await lineNow()).waypoints.length - before.waypoints.length;
console.log("waypoints:", JSON.stringify(wp));
const waypointsOk = wp.hover.length === 1 && wp.hover[0] === "transparent" && wp.drag.length === 1 && wp.drag[0] !== "transparent" && wp.made === 1 && wp.afterClick === 0;
console.log(waypointsOk ? "Waypoints: PASS (one hollow circle on hover, filled while dragged, a bend made, a click removes it)" : "Waypoints: FAIL");

// ── the lock: a second voter fixes the author's drawing ──
const second = `check-second-voter-${Date.now()}`;
const voteAs = (who, id, dir) => fetch(`${api}/submissions/${id}/vote`, { method: "POST", headers: { "Content-Type": "application/json", "X-Voter-Id": who }, body: JSON.stringify({ dir }) }).then((r) => r.status);
const lock = { secondVote: await voteAs(second, result.benchId, 1) };
// the author's page has not heard yet: its move goes to the store, which refuses it
Object.assign(lock, await page.evaluate(async (id) => {
  const { tools, grid } = window.exit12n;
  tools.select(id);
  const s = tools.selected(), [x, y] = s.coords[0];
  let moved;
  try { await tools.moveShape(id, grid.local.toLatLon(x + 2, y)); moved = "moved"; } catch (e) { moved = String(e.message); }
  await new Promise((r) => setTimeout(r, 300));
  const now = tools.selected();
  return { moved, stayed: Math.hypot(now.coords[0][0] - x, now.coords[0][1] - y) < 0.01, fixed: now.lockedByOthers === true,
    card: document.querySelector("#draw-card #fixed")?.textContent ?? null, popupHidden: document.getElementById("shape-popup").hidden,
    handles: document.querySelectorAll(".handle").length, deleteButton: !!document.querySelector("#draw-card #del") };
}, result.benchId));
lock.refused = refused.slice();
await frame(result.benchId, 60);
await page.waitForTimeout(1000);
await page.screenshot({ path: `${shots}/v11-fixed-card.png` });
// a vote landing while the path is in the hand: the live channel's refresh drops the drag
await page.evaluate(() => window.exit12n.tools.select(null));
await frame(result.lineId, 160);
await page.waitForTimeout(800);
const held = await lineNow();
const ds = (await findGrip(result.lineId, along(held.coords, fractions))) ?? { x: 0, y: 0 };
await page.mouse.down();
for (let i = 1; i <= 6; i++) await page.mouse.move(ds.x + 5 * i, ds.y - 5 * i);
lock.inHand = await until(filledNode); // the drag really began: its filled circle shows
lock.midDragVote = await voteAs(second, result.lineId, 1);
await page.evaluate(() => window.exit12n.tools.refresh());
await page.mouse.move(ds.x + 60, ds.y - 60);
await page.mouse.up();
await page.waitForTimeout(1500);
const after = await lineNow();
lock.dragDropped = JSON.stringify(after.waypoints) === JSON.stringify(held.waypoints) && after.lockedByOthers === true;
await page.evaluate(() => window.exit12n.tools.setShowOthers(true));
for (const id of [result.benchId, result.lineId]) await voteAs(second, id, 0); // taken back: the reload below counts the author's vote alone
console.log("lock:", JSON.stringify(lock));
const lockOk = lock.secondVote === 200 && lock.moved !== "moved" && lock.stayed && lock.fixed && /^Fixed: 2\u00a0people voted$/.test(lock.card ?? "") && lock.popupHidden
  && lock.handles === 0 && !lock.deleteButton && lock.refused.some((r) => r.startsWith("PUT ")) && lock.inHand && lock.midDragVote === 200 && lock.dragDropped;
console.log(lockOk ? "Lock: PASS (a second voter's + fixes it: the move refused with 409, the card says Fixed, no handles; a vote mid-drag drops the drag)" : "Lock: FAIL");
// Persistence: a fresh page load must show the same drawings (via the API) and the same vote.
await page.reload({ waitUntil: "load" });
await page.waitForFunction(() => !!window.exit12n?.tools, null, { timeout: 120_000 });
result.afterReload = await page.evaluate(([lineId, ids]) => { const subs = window.exit12n.tools.submissions(); const line = subs.find((s) => s.id === lineId); return { count: ids.filter((id) => subs.some((s) => s.id === id)).length, net: line ? line.votes.reduce((n, v) => n + v.dir, 0) : null, waypoints: line?.waypoints?.length, store: window.exit12n.tools.storeKind }; }, [result.lineId, result.ids]);
console.log(JSON.stringify(result, null, 1));
const ok = result.line.pathM >= result.line.chordsM && result.votedOnRelease === 1 && result.extend.legsRerouted === 1 && result.bend.legsRerouted === 2 && result.bend.waypoints === 4
  && result.move.legsRerouted === 2 && result.move.waypoints === 4 && result.clampedWidth === 30 && result.net === 1 && result.count === 5
  && result.bench.rotationDeg === 30 && Math.abs(result.bench.movedM - 3) < 0.05 && result.dot.typeId === "add-tree"
  && result.unconfirmed.saved === 0 && result.unconfirmed.selected && result.unconfirmed.afterDiscard === 0;
console.log(ok ? "M3 checks: PASS" : "M3 checks: FAIL");
const t = result.tiers, nb = result.neighbourhood;
const areas = t.ramp === 0 && t.courts === 1 && t.park === 1 && t.newJersey === 2 && nb.linePoints > 2 && nb.linePathM >= nb.lineChordM - 0.01 && result.newJersey === "outside the editable area";
console.log(areas ? "Study areas: PASS (easement 0, neighbourhood 1 takes a place and a routed path, New Jersey 2 refused)" : "Study areas: FAIL");
const persisted = result.afterReload.store === "api" && result.afterReload.count === result.count && result.afterReload.net === 1 && result.afterReload.waypoints === 4;
console.log(persisted ? "M4 persistence: PASS (api store, drawings, reshapes and vote survive reload)" : `M4 persistence: ${result.afterReload.store === "api" ? "FAIL" : "SKIPPED (in-memory store; is the API running?)"}`);
// Leave the store as it was: every drawing this run saved, deleted by its author.
const cleaned = await page.evaluate(async ([api, ids]) => {
  const me = localStorage.getItem("exit12n.deviceId");
  const codes = await Promise.all(ids.map((id) => fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": me } }).then((r) => r.status)));
  return { deleted: codes.filter((c) => c === 204).length, of: ids.length };
}, [api, result.ids]).catch((e) => ({ error: String(e) }));
console.log("cleaned:", JSON.stringify(cleaned));
if (errors.length) console.log("page errors:\n  " + errors.join("\n  "));
await browser.close();
process.exit(ok && areas && persisted && waypointsOk && lockOk && errors.length === 0 ? 0 : 1);
