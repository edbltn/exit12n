// node check-it-works/20-draw-and-vote.mjs [--out shots/m3-drawing.png] [--google]
// Drives step 30 headlessly through the same gestures a hand makes: place a tree and a bench
// (moved and turned), each provisional until its + saves it (an unconfirmed one is discarded,
// never saved), press out a path over the bluff and cast + on release (that saves it),
// extend it from its end, bend its body, move the bend; checks path lengths
// against chords and that each gesture re-routes only the legs it touches. Then the study
// areas: a place and a path in the neighbourhood (beyond the 1 m grid, routed on the 2 m one)
// are accepted, a place in New Jersey is refused.
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const out = opt("--out", "shots/m3-drawing.png");
mkdirSync(dirname(out), { recursive: true });
const url = new URL(opt("--url", "http://localhost:5173/"));
url.searchParams.set("view", "viaduct");
if (args.includes("--google")) url.searchParams.set("google", "1");

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon")) errors.push(`console: ${m.text().slice(0, 300)}`); });
await page.goto(url.toString(), { waitUntil: "load" });
await page.waitForFunction(() => !!window.exit12n?.tools && (window.exit12n.state.terrainLoaded || window.exit12n.state.googleLoaded), null, { timeout: 180_000 });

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
  r.count = tools.submissions().length - r.before;
  tools.setMode("select");
  tools.select(line.id);
  await tools.modelsSettled();
  return r;
});
await page.waitForTimeout(1500);
await page.screenshot({ path: out });
console.log(`screenshot: ${out}`);
// Persistence: a fresh page load must show the same drawings (via the API) and the same vote.
await page.reload({ waitUntil: "load" });
await page.waitForFunction(() => !!window.exit12n?.tools, null, { timeout: 120_000 });
result.afterReload = await page.evaluate((lineId) => { const subs = window.exit12n.tools.submissions(); const line = subs.find((s) => s.id === lineId); return { count: subs.length, net: line ? line.votes.reduce((n, v) => n + v.dir, 0) : null, waypoints: line?.waypoints?.length, store: window.exit12n.tools.storeKind }; }, result.lineId);
console.log(JSON.stringify(result, null, 1));
const ok = result.line.pathM >= result.line.chordsM && result.votedOnRelease === 1 && result.extend.legsRerouted === 1 && result.bend.legsRerouted === 2 && result.bend.waypoints === 4
  && result.move.legsRerouted === 2 && result.move.waypoints === 4 && result.clampedWidth === 30 && result.net === 1 && result.count === 5
  && result.bench.rotationDeg === 30 && Math.abs(result.bench.movedM - 3) < 0.05 && result.dot.typeId === "add-tree"
  && result.unconfirmed.saved === 0 && result.unconfirmed.selected && result.unconfirmed.afterDiscard === 0;
console.log(ok ? "M3 checks: PASS" : "M3 checks: FAIL");
const t = result.tiers, nb = result.neighbourhood;
const areas = t.ramp === 0 && t.courts === 1 && t.park === 1 && t.newJersey === 2 && nb.linePoints > 2 && nb.linePathM >= nb.lineChordM - 0.01 && result.newJersey === "outside the editable area";
console.log(areas ? "Study areas: PASS (easement 0, neighbourhood 1 takes a place and a routed path, New Jersey 2 refused)" : "Study areas: FAIL");
const persisted = result.afterReload.store === "api" && result.afterReload.count === result.before + result.count && result.afterReload.net === 1 && result.afterReload.waypoints === 4;
console.log(persisted ? "M4 persistence: PASS (api store, drawings, reshapes and vote survive reload)" : `M4 persistence: ${result.afterReload.store === "api" ? "FAIL" : "SKIPPED (in-memory store; is the API running?)"}`);
if (errors.length) console.log("page errors:\n  " + errors.join("\n  "));
await browser.close();
process.exit(ok && areas && persisted && errors.length === 0 ? 0 : 1);
