// node check-it-works/20-draw-and-vote.mjs [--out shots/m3-drawing.png] [--shots dir] [--api <the votes API; default: the one the page calls>]
// Drives step 30 headlessly through the same gestures a hand makes: place a tree and a bench
// (moved and turned), each saved at once with its author's + (one vote, theirs), press out a
// path over the bluff (saved on release, with that +), extend it from its end's +, bend its
// body, move the bend; checks path lengths against chords and that each gesture re-routes only
// the legs it touches. Then the study areas: a place and a path in the neighbourhood (beyond the
// 1 m grid, routed on the 2 m one) are accepted, a place in New Jersey is refused. With the real
// pointer: hovering the path shows one hollow circle on its nearest 0.5 m node, a press and drag
// there makes a bend (the circle filled while it moves), a click on that bend removes it; the
// path's start, hovered, shows its circle and no "+" (there is none since 2026-11-01), and dragged 10 m it moves (on the
// 0.5 m grid) with only the first leg re-routed, the path still two-ended. The bench's selection
// box: its stem turns it (5° steps, a readout in degrees), a corner resizes it (a readout in
// metres), the wheel over it turns it (9° for 100 px), ctrl and the wheel (a trackpad's pinch) resize it, a
// two-finger touch pinch resizes it, and the wheel elsewhere still zooms the camera. Votes: a
// second voter (another browser) dragging the bench makes a second drawing, theirs, with their
// vote, forked from the first, which is unchanged; the author still moves the bench after
// someone else voted on it. Every row the run made is deleted at the end.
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
page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon")) errors.push(`console: ${m.text().slice(0, 300)}`); });
await page.goto(url.toString(), { waitUntil: "load" });
await page.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });

const result = await page.evaluate(async () => {
  const { tools, grid } = window.exit12n;
  const len = (coords) => coords.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - coords[i][0], p[1] - coords[i][1], p[2] - coords[i][2]), 0);
  const chord = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const latLonOf = ([x, y]) => grid.local.toLatLon(x, y);
  const r = { before: tools.submissions().length };
  // 0. a place is saved the moment it goes down, with one vote: its author's +
  tools.setMode("place");
  const auto = await tools.placeDot({ lat: 40.8177, lon: -73.9611 });
  r.auto = { saved: tools.submissions().some((s) => s.id === auto.id), votes: auto.votes.map((v) => v.dir), mine: auto.votes[0]?.voterId === auto.authorId }; // counted by device here: the author's vote carries their id
  tools.select(null);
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
  // a short two-ended path by the courts for the ends (the bike lane starts under the viaduct's deck, which takes a press,
  // and the park's path under its trees), starting clear of the bench
  const eLine = await tools.drawPath({ lat: 40.79705, lon: -73.97685 }, { lat: 40.7973, lon: -73.9766 });
  r.ids = [auto.id, dot.id, bench.id, line.id, bDot.id, bLine.id, eLine.id];
  r.eLineId = eLine.id;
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

// ── with the real pointer: the start of a two-ended path by the courts, hovered and dragged 10 m ──
await page.evaluate(() => window.exit12n.tools.select(null));
const endsLine = () => page.evaluate((id) => window.exit12n.tools.submissions().find((d) => d.id === id), result.eLineId);
const endsBefore = await endsLine();
const s0 = endsBefore.waypoints[0];
const ends = {};
const es = (await findGrip(result.eLineId, [[s0[0], s0[1]]])) ?? { x: 0, y: 0 };
const start = await screenAt(s0[0], s0[1]);
ends.hover = await page.evaluate(() => {
  const n = [...document.querySelectorAll(".waypoint-node")].map((e) => { const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, bg: e.style.background }; });
  return { nodes: n, pluses: document.querySelectorAll(".handle-add-start, .handle-add-end").length };
});
ends.onStartPx = ends.hover.nodes.length === 1 ? +Math.hypot(ends.hover.nodes[0].x - start.x, ends.hover.nodes[0].y - start.y).toFixed(1) : null;
await page.screenshot({ path: `${shots}/v12-path-end-hover.png` });
// 10 m out from the start, in the first direction that stays in the drawable area (away from the path, or across it)
const target = await page.evaluate(([id, s0]) => {
  const { tools, region } = window.exit12n;
  const s = tools.submissions().find((d) => d.id === id), c = s.coords.find((p) => Math.hypot(p[0] - s0[0], p[1] - s0[1]) >= 5) ?? s.coords[s.coords.length - 1];
  const l = Math.hypot(s0[0] - c[0], s0[1] - c[1]), ux = (s0[0] - c[0]) / l, uy = (s0[1] - c[1]) / l;
  for (const [dx, dy] of [[ux, uy], [-uy, ux], [uy, -ux]]) { const t = [s0[0] + 10 * dx, s0[1] + 10 * dy]; if (region.contains(t[0], t[1])) return t; }
  return null;
}, [result.eLineId, s0]);
const ts = target ? await screenAt(target[0], target[1]) : es;
await page.mouse.move(es.x, es.y);
await page.mouse.down();
for (let i = 1; i <= 12; i++) await page.mouse.move(es.x + ((ts.x - es.x) * i) / 12, es.y + ((ts.y - es.y) * i) / 12);
ends.inHand = await until(filledNode);
await page.screenshot({ path: `${shots}/v12-path-end-drag.png` });
await page.mouse.up();
await page.waitForFunction(([id, x, y]) => { const w = window.exit12n.tools.submissions().find((d) => d.id === id)?.waypoints[0]; return w && Math.hypot(w[0] - x, w[1] - y) > 1; }, [result.eLineId, s0[0], s0[1]], { timeout: 15_000 }).catch(() => {});
const endsAfter = await endsLine();
const n0 = endsAfter.waypoints[0], cutAt = (s, w) => s.coords.reduce((b, p, i) => (Math.hypot(p[0] - w[0], p[1] - w[1]) < Math.hypot(s.coords[b][0] - w[0], s.coords[b][1] - w[1]) ? i : b), 0);
const tail = (s) => JSON.stringify(s.coords.slice(cutAt(s, s.waypoints[1])));
Object.assign(ends, { movedM: +Math.hypot(n0[0] - s0[0], n0[1] - s0[1]).toFixed(2), onGrid: n0.slice(0, 2).every((v) => Math.abs(v * 2 - Math.round(v * 2)) < 1e-6),
  waypoints: [endsBefore.waypoints.length, endsAfter.waypoints.length], firstLegRerouted: JSON.stringify(endsAfter.coords[0]) !== JSON.stringify(endsBefore.coords[0]), restKept: tail(endsAfter) === tail(endsBefore),
  startsThere: Math.hypot(endsAfter.coords[0][0] - n0[0], endsAfter.coords[0][1] - n0[1]) < 1.5 });
console.log("ends:", JSON.stringify(ends));
const endsOk = !!target && ends.hover.nodes.length === 1 && ends.hover.nodes[0].bg === "transparent" && ends.onStartPx !== null && ends.onStartPx < 8 && ends.hover.pluses === 0 && ends.inHand
  && Math.abs(ends.movedM - 10) <= 1.5 && ends.onGrid && ends.waypoints[0] === ends.waypoints[1] && ends.firstLegRerouted && ends.restKept && ends.startsThere;
console.log(endsOk ? "Ends: PASS (the start's hollow circle on hover and no + at the ends, filled while dragged 10 m, on the 0.5 m grid, the first leg re-routed, still two-ended)" : "Ends: FAIL");

// ── the bench's selection box, the wheel and the pinch ──
const benchNow = () => page.evaluate((id) => window.exit12n.tools.submissions().find((d) => d.id === id), result.benchId);
const centreOf = (el) => page.locator(el).first().boundingBox().then((b) => (b ? { x: b.x + b.width / 2, y: b.y + b.height / 2 } : null));
const readout = () => page.evaluate(() => document.querySelector(".box-readout")?.textContent ?? null);
await page.evaluate((id) => { const t = window.exit12n.tools; t.setMode("select"); t.select(id); }, result.benchId);
await frame(result.benchId, 45);
await page.waitForTimeout(1500);
const box = await page.evaluate(() => ({ corners: document.querySelectorAll(".handle-corner").length, stem: document.querySelectorAll(".handle-rotate").length, oldKnobs: document.querySelectorAll(".handle-turn, .handle-size").length }));
await page.screenshot({ path: `${shots}/v12-selection-box.png` });
let b0 = await benchNow();
const [bcx, bcy] = b0.coords[0];
// the stem dragged to 60° from north, 4 m out
const stem = await centreOf(".handle-rotate");
const to60 = await screenAt(bcx + 4 * Math.sin(Math.PI / 3), bcy + 4 * Math.cos(Math.PI / 3));
if (stem) { await page.mouse.move(stem.x, stem.y); await page.mouse.down(); for (let i = 1; i <= 8; i++) await page.mouse.move(stem.x + ((to60.x - stem.x) * i) / 8, stem.y + ((to60.y - stem.y) * i) / 8); }
box.turnReadout = await readout();
await page.mouse.up();
await page.waitForTimeout(800);
box.turned = (await benchNow()).rotationDeg;
// a corner (one the pointer meets first: not under the name plate or the stem) dragged out to about half again as far
// from the centre on the screen, once the next frame has put the box back after the turn
await until(() => document.querySelectorAll(".handle-corner").length === 4);
b0 = await benchNow();
const bc = await screenAt(bcx, bcy);
const cornersSeen = await page.evaluate(() => [...document.querySelectorAll(".handle-corner")].map((e) => { const b = e.getBoundingClientRect(), at = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return { x: b.x + b.width / 2, y: b.y + b.height / 2, top: e.contains(at), over: at ? `${at.tagName}.${at.className}` : null }; }));
const handleAt = cornersSeen.find((h) => h.top) ?? null;
if (!handleAt) box.cornersSeen = cornersSeen;
box.cornersAfterTurn = cornersSeen.length;
const co = handleAt ? { x: bc.x + (handleAt.x - bc.x) * 1.6, y: bc.y + (handleAt.y - bc.y) * 1.6 } : null;
if (handleAt && co) { await page.mouse.move(handleAt.x, handleAt.y); await page.mouse.down(); for (let i = 1; i <= 8; i++) await page.mouse.move(handleAt.x + ((co.x - handleAt.x) * i) / 8, handleAt.y + ((co.y - handleAt.y) * i) / 8); }
box.cornerAt = handleAt;
box.sizeReadout = await readout();
await page.mouse.up();
await page.waitForTimeout(800);
box.scaled = +((await benchNow()).widthM / b0.widthM).toFixed(2);
// the wheel over it turns it 9° a notch (0.09° a pixel); ctrl and the wheel (a trackpad pinch) resize it; both saved once it rests
const bs = await screenAt(bcx, bcy);
b0 = await benchNow();
await page.mouse.move(bs.x, bs.y);
await page.mouse.wheel(0, 100);
await page.waitForTimeout(900);
box.wheelTurn = (((await benchNow()).rotationDeg - b0.rotationDeg) + 360) % 360;
b0 = await benchNow();
await page.keyboard.down("Control"); await page.mouse.wheel(0, -40); await page.keyboard.up("Control");
await page.waitForTimeout(900);
box.pinchScale = +((await benchNow()).widthM / b0.widthM).toFixed(2);
await page.screenshot({ path: `${shots}/v12-pinch.png` });
// elsewhere the wheel is the camera's: it zooms, and the bench stays as it is
b0 = await benchNow();
const dist0 = await page.evaluate(() => window.exit12n.rig.pose.distance);
await page.mouse.move(60, 400); await page.mouse.wheel(0, 200);
await page.waitForTimeout(600);
box.cameraZoomed = (await page.evaluate(() => window.exit12n.rig.pose.distance)) !== dist0;
box.benchKept = JSON.stringify(await benchNow()) === JSON.stringify(b0);
// two fingers on the bench, spread apart: a touch pinch resizes it
await frame(result.benchId, 45);
await page.waitForTimeout(1200);
const bt = await screenAt(bcx, bcy);
b0 = await benchNow();
try {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 2 });
  const pts = (d) => [{ x: bt.x - d, y: bt.y, id: 1 }, { x: bt.x + d, y: bt.y, id: 2 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: bt.x - 4, y: bt.y, id: 1 }] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pts(4) });
  for (const d of [8, 12, 16, 20]) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pts(d) });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await page.waitForTimeout(900);
  box.touchScale = +((await benchNow()).widthM / b0.widthM).toFixed(2);
} catch (e) { box.touchScale = `error: ${String(e.message ?? e)}`; }
console.log("box:", JSON.stringify(box));
const boxOk = box.corners === 4 && box.stem === 1 && box.oldKnobs === 0 && /^\d+°$/.test(box.turnReadout ?? "") && box.turned % 5 === 0 && Math.abs(box.turned - 60) <= 15
  && /^\d+(\.\d)? m$/.test(box.sizeReadout ?? "") && box.scaled >= 1.2 && box.scaled <= 2.2 && Math.abs(box.wheelTurn - 9) < 0.01 && box.pinchScale > 1.3 && box.cameraZoomed && box.benchKept;
console.log(boxOk ? "Selection box: PASS (four corners and a stem, no knobs; the stem turns it on 5° steps with a readout, a corner resizes it with a readout, the wheel turns it 9° for 100 px, ctrl and the wheel resize it, elsewhere the wheel zooms the camera)" : "Selection box: FAIL");
const touchOk = typeof box.touchScale === "number" && box.touchScale > 1.3;
console.log(touchOk ? "Touch pinch: PASS (two fingers spread on the bench resize it)" : `Touch pinch: FAIL (${box.touchScale})`);

// ── votes: a second voter's drag makes a drawing of theirs; the author's stays, and stays the author's to change ──
const voteAs = (who, id, dir) => fetch(`${api}/submissions/${id}/vote`, { method: "POST", headers: { "Content-Type": "application/json", "X-Voter-Id": who }, body: JSON.stringify({ dir }) }).then((r) => r.status);
const listAll = () => fetch(`${api}/submissions`).then((r) => r.json());
const votes = {};
const benchStored = (await listAll()).find((s) => s.id === result.benchId);
const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page2 = await ctx2.newPage();
page2.on("pageerror", (e) => errors.push(`second voter pageerror: ${e.message}`));
await page2.goto(url.toString(), { waitUntil: "load" });
await page2.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
await page2.locator("#name-plate button", { hasText: "Skip" }).click({ timeout: 15_000 }).catch(() => {});
Object.assign(votes, await page2.evaluate(async (id) => {
  const { tools, grid } = window.exit12n;
  await tools.refresh();
  tools.setMode("select");
  tools.select(id);
  const s = tools.selected(), [x, y] = s.coords[0];
  const fork = await tools.moveShape(id, grid.local.toLatLon(x + 2, y));
  return { fork: { id: fork.id, authorId: fork.authorId, forkedFrom: fork.forkedFrom, votes: fork.votes.map((v) => [v.voterId, v.dir]), movedM: +(fork.coords[0][0] - x).toFixed(2) },
    selected: tools.selected()?.id === fork.id, second: localStorage.getItem("exit12n.deviceId") };
}, result.benchId));
await ctx2.close();
const afterFork = await listAll();
const orig = afterFork.find((s) => s.id === result.benchId), fork = afterFork.find((s) => s.id === votes.fork.id);
votes.originalUnchanged = JSON.stringify(orig) === JSON.stringify(benchStored);
votes.authorsVotes = [benchStored.votes.length, benchStored.votes[0]?.dir];
votes.forkStored = !!fork && fork.forkedFrom === result.benchId && fork.votes.length === 1 && fork.votes[0].voterId !== benchStored.votes[0].voterId;
// someone else votes on the author's bench: the author still moves it, in place
votes.secondVote = await voteAs(votes.second, result.benchId, 1);
votes.authorMove = await page.evaluate(async (id) => {
  const { tools, grid } = window.exit12n;
  await tools.refresh();
  tools.select(id);
  const s = tools.selected(), [x, y] = s.coords[0];
  try { const m = await tools.moveShape(id, grid.local.toLatLon(x + 1, y)); return { sameId: m.id === id, movedM: +(m.coords[0][0] - x).toFixed(2), votes: m.votes.length }; } catch (e) { return { error: String(e.message) }; }
}, result.benchId);
await voteAs(votes.second, result.benchId, 0); // taken back
const forkDeleted = await fetch(`${api}/submissions/${votes.fork.id}`, { method: "DELETE", headers: { "X-Voter-Id": votes.second } }).then((r) => r.status);
votes.forkDeleted = forkDeleted;
console.log("votes:", JSON.stringify(votes));
const votesOk = result.auto.saved && JSON.stringify(result.auto.votes) === "[1]" && result.auto.mine && votes.authorsVotes[0] === 1 && votes.authorsVotes[1] === 1
  && votes.fork.forkedFrom === result.benchId && votes.fork.id !== result.benchId && votes.fork.votes.length === 1 && votes.fork.votes[0][1] === 1 && Math.abs(votes.fork.movedM - 2) < 0.05 && votes.selected
  && votes.forkStored && votes.originalUnchanged && votes.secondVote === 200 && votes.authorMove.sameId && Math.abs(votes.authorMove.movedM - 1) < 0.05 && votes.authorMove.votes === 2 && forkDeleted === 204;
console.log(votesOk ? "Votes: PASS (placed with one vote, its author's; a second voter's drag makes a second drawing, theirs, with their vote, forked from the first, which is unchanged; the author still moves theirs after someone else voted)" : "Votes: FAIL");
await page.evaluate(() => window.exit12n.tools.setShowOthers(true));
// Persistence: a fresh page load must show the same drawings (via the API) and the same vote.
await page.reload({ waitUntil: "load" });
await page.waitForFunction(() => !!window.exit12n?.tools, null, { timeout: 120_000 });
result.afterReload = await page.evaluate(([lineId, ids]) => { const subs = window.exit12n.tools.submissions(); const line = subs.find((s) => s.id === lineId); return { count: ids.filter((id) => subs.some((s) => s.id === id)).length, net: line ? line.votes.reduce((n, v) => n + v.dir, 0) : null, waypoints: line?.waypoints?.length, store: window.exit12n.tools.storeKind }; }, [result.lineId, result.ids]);
console.log(JSON.stringify(result, null, 1));
const ok = result.line.pathM >= result.line.chordsM && result.votedOnRelease === 1 && result.extend.legsRerouted === 1 && result.bend.legsRerouted === 2 && result.bend.waypoints === 4
  && result.move.legsRerouted === 2 && result.move.waypoints === 4 && result.clampedWidth === 30 && result.net === 1 && result.count === result.ids.length
  && result.bench.rotationDeg === 30 && Math.abs(result.bench.movedM - 3) < 0.05 && result.dot.typeId === "add-tree";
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
process.exit(ok && areas && persisted && waypointsOk && endsOk && boxOk && touchOk && votesOk && errors.length === 0 ? 0 : 1);
