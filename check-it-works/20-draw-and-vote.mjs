// node check-it-works/20-draw-and-vote.mjs [--url http://localhost:5173/] [--out shots/m3-drawing.png] [--shots dir] [--api <the votes API; default: the one the page calls>]
// Drives step 30 headlessly through the same gestures a hand makes: place a tree and a bench
// (moved and turned), each saved at once with its author's + (one vote, theirs), press out a
// path over the bluff (saved on release, with that +), extend it from its end, bend its
// body, move the bend; checks path lengths against chords and that each gesture re-routes only
// the legs it touches. Then the study areas: a place and a path in the neighbourhood (beyond the
// 1 m grid, routed on the 2 m one) are accepted, a place in New Jersey is refused. With the real
// pointer: hovering the path shows one hollow circle on its nearest 0.5 m node, a press and drag
// there makes a bend (the circle filled while it moves), a click on that bend removes it; the
// path's start, hovered, shows its circle and no "+" (there is none since 2026-11-01), and dragged 10 m it moves (on the
// 0.5 m grid) with only the first leg re-routed, the path still two-ended. The bench's selection
// box: its stem turns it (5° steps, a readout in degrees), a corner resizes it (a readout in metres), an edge
// midpoint dragged 3 m makes it a rectangle 3 m longer (a W × L readout; Undo puts it back); over it the wheel, ctrl and the wheel (a trackpad's pinch), a two-finger touch pinch and R move the camera
// (or nothing) and never turn or size it (Eric, 2026-11-04), as the wheel elsewhere zooms the camera. Votes: a
// second voter (another browser) dragging the bench makes a second drawing, theirs, with their
// vote, forked from the first, which is unchanged; the author still moves the bench after
// someone else voted on it.
// Each verdict line stands on its own: a step that fails says where (the wait it gave up on), puts back what the later
// steps need, and the run goes on. The waits are on the app's state (a frame drawn, a drawing saved), never a fixed
// sleep. Every row the run made (seen in the page's own POSTs) is deleted in a `finally`, so a timeout leaves none.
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
const t0 = Date.now();

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
const verdicts = new Map();
/** One verdict line: PASS with what it shows, or FAIL with what was measured. */
const say = (name, ok, pass, fail = "") => { verdicts.set(name, ok); console.log(ok ? `${name}: PASS (${pass})` : `${name}: FAIL${fail ? ` (${fail})` : ""}`); };
const firstLine = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 300);
/** A step of the run: an error in it is its own FAIL line, and the next step still runs. */
async function step(name, fn) {
  try { return await fn(); } catch (e) { say(name, false, "", `stopped: ${firstLine(e)}`); return null; }
}
// the votes API the page itself calls (the dev proxy, or a build's own API URL): the second voter and the cleanup go there too
let api = opt("--api", null);
/** Every drawing the run's pages saved (their POSTs), by who may delete it, and the bench's other voter. */
const created = new Map(), pendingSeen = [];
let me = null, second = null, secondVotedOn = new Set();
function watchSaves(page, who) {
  page.on("request", (r) => { const m = /^(.*)\/submissions(\?|$)/.exec(r.url()); if (m && !api) api = m[1]; });
  page.on("response", (r) => {
    if (r.request().method() !== "POST" || !/\/submissions$/.test(new URL(r.url()).pathname) || r.status() >= 300) return;
    pendingSeen.push(r.json().then((s) => { if (s?.id) created.set(s.id, who); }, () => {}));
  });
}

let page;
try {
  page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  watchSaves(page, "author");
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon")) errors.push(`console: ${m.text().slice(0, 300)}`); });
  await page.goto(url.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
  me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));

  // ── helpers: waits on the app's state ──
  /** Wait for fn in the page; on timeout, an error that names what did not happen (the step's FAIL line shows it). */
  const need = (what, fn, arg, ms = 30_000, on = page) => on.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => { throw new Error(`${what}: not within ${ms / 1000} s`); });
  /** A measured yes or no: did fn come true within ms? */
  const until = (fn, arg, ms = 30_000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
  /** k frames drawn from now (the scene renders on demand; after a camera move the next frame puts the camera, the
   *  overlays and the screen projection in step). */
  async function frames(k = 2, on = page) {
    for (let i = 0; i < k; i++) {
      const n = await on.evaluate(() => { window.exit12n.requestRender(); return window.exit12n.frameStats.frames; });
      await need("a frame drawn", (n) => window.exit12n.frameStats.frames > n, n, 60_000, on);
    }
  }
  /** Evidence, not a verdict: a screenshot that times out on a loaded machine is noted and the run goes on. */
  const shot = (path) => page.screenshot({ path, timeout: 60_000 }).then(() => path, (e) => { console.log(`screenshot ${path} skipped: ${firstLine(e)}`); return null; });
  const subNow = (id) => page.evaluate((id) => window.exit12n.tools.submissions().find((d) => d.id === id) ?? null, id);
  const storedNow = (id) => fetch(`${api}/submissions`).then((r) => r.json()).then((l) => l.find((s) => s.id === id) ?? null);
  /** Wait until a drawing in the page meets `pred` (a string of JS over `s`, the drawing) and the API holds the same: saved. */
  async function saved(what, id, pred, ms = 30_000) {
    await need(what, ([id, pred]) => { const s = window.exit12n.tools.submissions().find((d) => d.id === id); return !!s && new Function("s", `return (${pred});`)(s); }, [id, pred], ms);
    const deadline = Date.now() + ms;
    for (;;) {
      const [p, s] = await Promise.all([subNow(id), storedNow(id)]);
      const same = p && s && JSON.stringify([p.coords, p.widthM, p.rotationDeg ?? 0]) === JSON.stringify([s.coords, s.widthM, s.rotationDeg ?? 0]);
      if (same) return p;
      if (Date.now() > deadline) throw new Error(`${what}: the page has it, the API not within ${ms / 1000} s`);
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  // ── M3 and the study areas, through the tools' API ──
  const result = await step("M3 checks", () => page.evaluate(async () => {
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
  }));
  if (!result) throw new Error("the drawings were not made, so the pointer, box, votes and persistence steps cannot run");
  const m3ok = result.line.pathM >= result.line.chordsM && result.votedOnRelease === 1 && result.extend.legsRerouted === 1 && result.bend.legsRerouted === 2 && result.bend.waypoints === 4
    && result.move.legsRerouted === 2 && result.move.waypoints === 4 && result.clampedWidth === 30 && result.net === 1 && result.count === result.ids.length
    && result.bench.rotationDeg === 30 && Math.abs(result.bench.movedM - 3) < 0.05 && result.dot.typeId === "add-tree";
  const tiers = result.tiers, nb = result.neighbourhood;
  const areasOk = tiers.ramp === 0 && tiers.courts === 1 && tiers.park === 1 && tiers.newJersey === 2 && nb.linePoints > 2 && nb.linePathM >= nb.lineChordM - 0.01 && result.newJersey === "outside the editable area";
  await frames();
  if (await shot(out)) console.log(`screenshot: ${out}`);

  // ── with the real pointer: the waypoint nodes on the path ──
  const frame = async (id, distance) => {
    await page.evaluate(([id, distance]) => {
      const { tools, rig } = window.exit12n;
      const s = tools.submissions().find((d) => d.id === id);
      const c = s.kind === "point" ? s.coords[0] : s.coords[Math.floor(s.coords.length * 0.1)];
      rig.goTo({ x: c[0], y: c[1], headingDeg: rig.pose.headingDeg, distance }, false);
    }, [id, distance]);
    await frames();
  };
  const screenAt = (x, y) => page.evaluate(([x, y]) => window.exit12n.screenOf(x, y), [x, y]);
  const lineNow = () => subNow(result.lineId);
  const nodes = () => page.evaluate(() => [...document.querySelectorAll(".waypoint-node")].map((e) => (e.classList.contains("held") ? "filled" : "transparent")));
  const filledNode = () => [...document.querySelectorAll(".waypoint-node")].some((e) => (e.classList.contains("held") ? "filled" : "transparent") !== "transparent");
  /** The pointer onto a line of mine near one of some local points, where a press would take it: the hover lands on it
   *  and its hollow circle shows (nothing standing in front). Each point projected, then nudged up or down (the rendered
   *  terrain's level of detail can sit a little off the heights the projection uses). */
  async function aimAt(id, points) {
    for (const [x, y] of points) {
      const s = await screenAt(x, y);
      for (const dy of [0, -5, 5, -10, 10]) {
        await page.mouse.move(s.x - 2, s.y + dy); await page.mouse.move(s.x, s.y + dy);
        if (await until((id) => window.exit12n.state.hover?.id === id && !!document.querySelector(".waypoint-node:not(.path-end)"), id, 8000)) return { x: s.x, y: s.y + dy };
      }
    }
    return null;
  }
  const along = (coords, fractions) => fractions.map((f) => coords[Math.floor(coords.length * f)]);
  /** A grip on a line of mine where nothing stands in front, as a person finds one by turning the view: each point in
   *  turn at the centre of the view, from a few headings, until the pointer there takes it. */
  async function findGrip(id, points) {
    for (const [x, y] of points) for (const headingDeg of [160, 340, 70, 250]) {
      await page.evaluate(([x, y, headingDeg]) => window.exit12n.rig.goTo({ x, y, headingDeg, distance: 120 }, false), [x, y, headingDeg]);
      await frames();
      const at = await aimAt(id, [[x, y]]);
      if (at) return at;
    }
    return null;
  }
  // the name plate is no longer asked on a first visit (2026-11-10): a bundle from before puts it away here; others'
  // drawings (earlier runs may have drawn on the same spot) hidden while the pointer works, so it meets this run's path
  const skip = page.locator("#name-plate button", { hasText: "Skip" });
  if (await skip.waitFor({ state: "visible", timeout: 1_000 }).then(() => true, () => false)) await skip.click();
  await page.evaluate(() => { window.exit12n.tools.select(null); window.exit12n.tools.setShowOthers(false); });

  await step("Waypoints", async () => {
    await frame(result.lineId, 160);
    const before = await lineNow();
    const wp = {};
    try {
      const hs = await findGrip(result.lineId, along(before.coords, [0.1, 0.3, 0.5, 0.2, 0.4, 0.6]));
      if (!hs) throw new Error("the pointer found no grip on the path (no hover with its circle from any heading)");
      wp.hover = await nodes();
      await shot(`${shots}/v11-waypoint-hover.png`);
      await page.mouse.down();
      for (let i = 1; i <= 10; i++) await page.mouse.move(hs.x, hs.y - 6 * i);
      // the circles read in the same moment the filled one shows (the handles are rebuilt on every routed step)
      const inHand = await page.waitForFunction(() => { const n = [...document.querySelectorAll(".waypoint-node")].map((e) => (e.classList.contains("held") ? "filled" : "transparent")); return n.some((b) => b !== "transparent") ? n : false; }, null, { timeout: 30_000 }).then((h) => h.jsonValue(), () => null);
      wp.inHand = !!inHand;
      wp.drag = inHand ?? await nodes();
      await shot(`${shots}/v11-waypoint-drag.png`);
      await page.mouse.up();
      await need("the bend saved on release (a waypoint more)", ([id, n]) => window.exit12n.tools.submissions().find((d) => d.id === id)?.waypoints.length === n + 1, [result.lineId, before.waypoints.length]);
      const bent = await lineNow();
      wp.made = bent.waypoints.length - before.waypoints.length;
      const index = bent.waypoints.findIndex((w) => !before.waypoints.some((b) => Math.hypot(b[0] - w[0], b[1] - w[1]) < 0.01));
      // a click on the bend: the line selected shows a kite on each of its waypoints; the pointer goes where the bend's
      // kite stands (its anchor is the bend itself), nudged a pixel or two until the hollow circle under it sits on the
      // bend (not on a 0.5 m node beside it), and clicks there; if no spot on the path does, it clicks the bend's kite
      await page.evaluate((id) => window.exit12n.tools.select(id), result.lineId);
      const [bx, by] = bent.waypoints[index];
      await page.evaluate(([x, y]) => window.exit12n.rig.goTo({ x, y, headingDeg: window.exit12n.rig.pose.headingDeg, distance: 40 }, false), [bx, by]);
      await frames();
      // the kites in view only are on the page: the bend's is the one nearest where the bend projects
      const anchorJs = `(([bx, by]) => { const s = window.exit12n.screenOf(bx, by); let best = null, bd = 20;
        document.querySelectorAll(".kite-anchor").forEach((e) => { const r = e.getBoundingClientRect(), d = Math.hypot(r.x - s.x, r.y - s.y); if (d < bd) { bd = d; best = e; } }); return best; })`;
      await need("the bend's kite on the selected line", ([js, b]) => !!eval(js)(b), [anchorJs, [bx, by]]);
      const at = await page.evaluate(([js, b]) => { const r = eval(js)(b).getBoundingClientRect(); return { x: r.x, y: r.y }; }, [anchorJs, [bx, by]]);
      let clicked = null;
      for (const [dx, dy] of [[0, 0], [0, 1], [0, -1], [1, 0], [-1, 0], [0, 2], [0, -2], [2, 0], [-2, 0]]) {
        const p = { x: at.x + dx, y: at.y + dy };
        await page.mouse.move(p.x, p.y);
        await frames(1);
        const onBend = await page.evaluate(([p, at]) => {
          const n = document.querySelector(".waypoint-node:not(.path-end)")?.getBoundingClientRect(), top = document.elementFromPoint(p.x, p.y);
          return !!n && Math.hypot(n.x + n.width / 2 - at.x, n.y + n.height / 2 - at.y) < 0.75 && top?.tagName === "CANVAS";
        }, [p, at]);
        if (onBend) { await page.mouse.click(p.x, p.y); clicked = "on the path"; break; }
      }
      if (!clicked) {
        const b = await page.evaluate(([js, bend]) => { const k = eval(js)(bend)?.querySelector(".kite")?.getBoundingClientRect(); return k ? { x: k.x + k.width / 2, y: k.y + k.height / 2 } : null; }, [anchorJs, [bx, by]]);
        if (!b) throw new Error("the bend's kite is not on the page");
        await page.mouse.click(b.x, b.y);
        clicked = "on its kite";
      }
      wp.clicked = clicked;
      wp.removed = await until(([id, n]) => window.exit12n.tools.submissions().find((d) => d.id === id)?.waypoints.length === n, [result.lineId, before.waypoints.length], 30_000);
      wp.afterClick = (await lineNow()).waypoints.length - before.waypoints.length;
      console.log("waypoints:", JSON.stringify(wp));
      const ok = wp.hover.length === 1 && wp.hover[0] === "transparent" && wp.inHand && wp.drag.length === 1 && wp.drag[0] !== "transparent" && wp.made === 1 && wp.afterClick === 0;
      say("Waypoints", ok, `one hollow circle on hover, filled while dragged, a bend made, a click ${clicked} removes it`,
        !wp.inHand ? "no filled circle while the bend was dragged" : wp.afterClick !== 0 ? `the click ${clicked} left the bend (${wp.afterClick} more waypoint)` : JSON.stringify(wp));
    } finally {
      await page.mouse.up().catch(() => {});
      // put the path back as it was before this step (a bend the click left), so persistence checks its own thing
      const now = await lineNow();
      if (now && now.waypoints.length !== before.waypoints.length) {
        const extra = now.waypoints.map((w, i) => (before.waypoints.some((b) => Math.hypot(b[0] - w[0], b[1] - w[1]) < 0.01) ? -1 : i)).filter((i) => i > 0);
        for (const i of extra.reverse()) await page.evaluate(([id, i]) => window.exit12n.tools.removeBend(id, i), [result.lineId, i]).catch(() => null);
        console.log(`waypoints: put the path back to ${before.waypoints.length} waypoints for the later steps (it had ${now.waypoints.length})`);
      }
    }
  });

  // ── with the real pointer: the start of a two-ended path by the courts, hovered and dragged 10 m ──
  await step("Ends", async () => {
    await page.evaluate(() => window.exit12n.tools.select(null));
    const endsBefore = await subNow(result.eLineId);
    const s0 = endsBefore.waypoints[0];
    const ends = {};
    const es = await findGrip(result.eLineId, [[s0[0], s0[1]]]);
    if (!es) throw new Error("the pointer found no grip on the path's start");
    const start = await screenAt(s0[0], s0[1]);
    ends.hover = await page.evaluate(() => {
      const n = [...document.querySelectorAll(".waypoint-node")].map((e) => { const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, bg: (e.classList.contains("held") ? "filled" : "transparent") }; });
      return { nodes: n, pluses: document.querySelectorAll(".handle-add-start, .handle-add-end").length };
    });
    ends.onStartPx = ends.hover.nodes.length === 1 ? +Math.hypot(ends.hover.nodes[0].x - start.x, ends.hover.nodes[0].y - start.y).toFixed(1) : null;
    await shot(`${shots}/v12-path-end-hover.png`);
    // 10 m out from the start, in the first direction that stays in the drawable area (away from the path, or across it)
    const target = await page.evaluate(([id, s0]) => {
      const { tools, region } = window.exit12n;
      const s = tools.submissions().find((d) => d.id === id), c = s.coords.find((p) => Math.hypot(p[0] - s0[0], p[1] - s0[1]) >= 5) ?? s.coords[s.coords.length - 1];
      const l = Math.hypot(s0[0] - c[0], s0[1] - c[1]), ux = (s0[0] - c[0]) / l, uy = (s0[1] - c[1]) / l;
      for (const [dx, dy] of [[ux, uy], [-uy, ux], [uy, -ux]]) { const t = [s0[0] + 10 * dx, s0[1] + 10 * dy]; if (region.contains(t[0], t[1])) return t; }
      return null;
    }, [result.eLineId, s0]);
    if (!target) throw new Error("no spot 10 m from the start inside the drawable area");
    const ts = await screenAt(target[0], target[1]);
    await page.mouse.move(es.x, es.y);
    await page.mouse.down();
    try {
      for (let i = 1; i <= 12; i++) await page.mouse.move(es.x + ((ts.x - es.x) * i) / 12, es.y + ((ts.y - es.y) * i) / 12);
      ends.inHand = await until(filledNode);
      await shot(`${shots}/v12-path-end-drag.png`);
    } finally { await page.mouse.up(); }
    await need("the moved start saved on release", ([id, x, y]) => { const w = window.exit12n.tools.submissions().find((d) => d.id === id)?.waypoints[0]; return w && Math.hypot(w[0] - x, w[1] - y) > 1; }, [result.eLineId, s0[0], s0[1]]);
    const endsAfter = await subNow(result.eLineId);
    const n0 = endsAfter.waypoints[0], cutAt = (s, w) => s.coords.reduce((b, p, i) => (Math.hypot(p[0] - w[0], p[1] - w[1]) < Math.hypot(s.coords[b][0] - w[0], s.coords[b][1] - w[1]) ? i : b), 0);
    const tail = (s) => JSON.stringify(s.coords.slice(cutAt(s, s.waypoints[1])));
    Object.assign(ends, { movedM: +Math.hypot(n0[0] - s0[0], n0[1] - s0[1]).toFixed(2), onGrid: n0.slice(0, 2).every((v) => Math.abs(v * 2 - Math.round(v * 2)) < 1e-6),
      waypoints: [endsBefore.waypoints.length, endsAfter.waypoints.length], firstLegRerouted: JSON.stringify(endsAfter.coords[0]) !== JSON.stringify(endsBefore.coords[0]), restKept: tail(endsAfter) === tail(endsBefore),
      startsThere: Math.hypot(endsAfter.coords[0][0] - n0[0], endsAfter.coords[0][1] - n0[1]) < 1.5 });
    console.log("ends:", JSON.stringify(ends));
    const ok = ends.hover.nodes.length === 1 && ends.hover.nodes[0].bg === "transparent" && ends.onStartPx !== null && ends.onStartPx < 8 && ends.hover.pluses === 0 && ends.inHand
      && Math.abs(ends.movedM - 10) <= 1.5 && ends.onGrid && ends.waypoints[0] === ends.waypoints[1] && ends.firstLegRerouted && ends.restKept && ends.startsThere;
    say("Ends", ok, "the start's hollow circle on hover and no + at the ends, filled while dragged 10 m, on the 0.5 m grid, the first leg re-routed, still two-ended", JSON.stringify(ends));
  });

  // ── the bench's selection box, the wheel and the pinch ──
  const benchNow = () => subNow(result.benchId);
  const centreOf = (el) => page.locator(el).first().boundingBox().then((b) => (b ? { x: b.x + b.width / 2, y: b.y + b.height / 2 } : null));
  const readout = () => page.evaluate(() => document.querySelector(".box-readout")?.textContent ?? null);
  const box = { errors: {} };
  /** One part of the box's verdict: its error is noted under its name and the next part still runs. */
  const part = async (name, fn) => { try { await fn(); } catch (e) { box.errors[name] = firstLine(e); await page.mouse.up().catch(() => {}); } };
  await step("Selection box", async () => {
    await page.evaluate((id) => { const t = window.exit12n.tools; t.setMode("select"); t.select(id); }, result.benchId);
    await frame(result.benchId, 45);
    await need("the bench's box", () => document.querySelectorAll(".handle-corner").length === 4 && document.querySelectorAll(".handle-rotate").length === 1, null);
    Object.assign(box, await page.evaluate(() => ({ corners: document.querySelectorAll(".handle-corner").length, edges: document.querySelectorAll(".handle-edge").length, stem: document.querySelectorAll(".handle-rotate").length, oldKnobs: document.querySelectorAll(".handle-turn, .handle-size").length })));
    await shot(`${shots}/v12-selection-box.png`);
    const [bcx, bcy] = (await benchNow()).coords[0];
    // the stem dragged to 60° from north, 4 m out
    await part("stem", async () => {
      const b0 = await benchNow();
      const stem = await centreOf(".handle-rotate");
      if (!stem) throw new Error("no stem");
      const to60 = await screenAt(bcx + 4 * Math.sin(Math.PI / 3), bcy + 4 * Math.cos(Math.PI / 3));
      await page.mouse.move(stem.x, stem.y); await page.mouse.down();
      for (let i = 1; i <= 8; i++) await page.mouse.move(stem.x + ((to60.x - stem.x) * i) / 8, stem.y + ((to60.y - stem.y) * i) / 8);
      box.turnReadout = await readout();
      await page.mouse.up();
      box.turned = (await saved("the stem's turn saved", result.benchId, `(s.rotationDeg ?? 0) !== ${b0.rotationDeg ?? 0}`)).rotationDeg;
    });
    // a corner (one the pointer meets first: not under the name plate or the stem) dragged out to about half again as far
    // from the centre on the screen, once the next frame has put the box back after the turn
    await part("corner", async () => {
      await frames();
      await need("four corners after the turn", () => document.querySelectorAll(".handle-corner").length === 4, null);
      const b0 = await benchNow();
      const bc = await screenAt(bcx, bcy);
      const cornersSeen = await page.evaluate(() => [...document.querySelectorAll(".handle-corner")].map((e) => { const b = e.getBoundingClientRect(), at = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2); return { x: b.x + b.width / 2, y: b.y + b.height / 2, top: e.contains(at), over: at ? `${at.tagName}.${at.className}` : null }; }));
      const handleAt = cornersSeen.find((h) => h.top) ?? null;
      box.cornersAfterTurn = cornersSeen.length;
      if (!handleAt) { box.cornersSeen = cornersSeen; throw new Error("no corner the pointer meets first"); }
      const co = { x: bc.x + (handleAt.x - bc.x) * 1.6, y: bc.y + (handleAt.y - bc.y) * 1.6 };
      await page.mouse.move(handleAt.x, handleAt.y); await page.mouse.down();
      for (let i = 1; i <= 8; i++) await page.mouse.move(handleAt.x + ((co.x - handleAt.x) * i) / 8, handleAt.y + ((co.y - handleAt.y) * i) / 8);
      box.cornerAt = handleAt;
      box.sizeReadout = await readout();
      await page.mouse.up();
      box.scaled = +((await saved("the corner's resize saved", result.benchId, `s.widthM !== ${b0.widthM}`)).widthM / b0.widthM).toFixed(2);
    });
    // a midpoint (Eric, 2026-11-04: "the selection box has midpoints"): the north edge's dragged 3 m further out makes the
    // bench a rectangle, about 3 m longer and as wide, the readout "W × L m"; one "resize" entry, and Undo puts it back
    await part("midpoint", async () => {
      await frames();
      const b0 = await benchNow();
      const a = ((b0.rotationDeg ?? 0) * Math.PI) / 180, l0 = b0.lengthM ?? b0.widthM, [cx, cy] = b0.coords[0];
      const along = (d) => screenAt(cx + d * Math.sin(a), cy + d * Math.cos(a));
      const from = await along(l0 / 2), to = await along(l0 / 2 + 3);
      // the edge handle nearest the north edge's middle, and the pointer meets it first there
      const h = await page.evaluate(([fx, fy]) => {
        const all = [...document.querySelectorAll(".handle-edge")].map((e) => { const r = e.getBoundingClientRect(); return { e, x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
        all.sort((p, q) => Math.hypot(p.x - fx, p.y - fy) - Math.hypot(q.x - fx, q.y - fy));
        const n = all[0];
        return n ? { x: n.x, y: n.y, off: Math.hypot(n.x - fx, n.y - fy), top: n.e.contains(document.elementFromPoint(n.x, n.y)) } : null;
      }, [from.x, from.y]);
      if (!h || h.off > 4 || !h.top) throw new Error(`no north midpoint the pointer meets (${JSON.stringify(h)})`);
      await page.mouse.move(h.x, h.y); await page.mouse.down();
      for (let i = 1; i <= 8; i++) await page.mouse.move(h.x + ((to.x - h.x) * i) / 8, h.y + ((to.y - h.y) * i) / 8);
      box.edgeReadout = await readout();
      await page.mouse.up();
      const r = await saved("the midpoint's stretch saved", result.benchId, `(s.lengthM ?? s.widthM) > ${l0 + 1}`);
      const row = await storedNow(result.benchId);
      box.stretch = { lengthBy: +((row.lengthM ?? row.widthM) - l0).toFixed(2), widthKept: row.widthM === b0.widthM,
        southKept: (() => { const s0 = [cx - (l0 / 2) * Math.sin(a), cy - (l0 / 2) * Math.cos(a)], c = row.coords[0], l = row.lengthM; return +Math.hypot(c[0] - (l / 2) * Math.sin(a) - s0[0], c[1] - (l / 2) * Math.cos(a) - s0[1]).toFixed(2); })(),
        entry: await page.evaluate(() => window.exit12n.tools.history.undoLabel()), page: r.lengthM };
      await shot(`${shots}/v12-midpoint.png`);
      await page.evaluate(() => window.exit12n.tools.history.undo());
      const back = await saved("Undo put the bench back", result.benchId, `!s.lengthM || Math.abs(s.lengthM - ${l0}) < 0.01`);
      const backRow = await storedNow(result.benchId);
      box.stretch.undone = (backRow.lengthM ?? backRow.widthM) === l0 && JSON.stringify(backRow.coords) === JSON.stringify(b0.coords) && !!back;
    });
    // over it the wheel, ctrl and the wheel (a trackpad pinch) and R are the camera's or nothing's: it zooms, and the bench
    // stays as it is, nothing saved (Eric, 2026-11-04: rotation and size only through the selection box)
    const overIt = async (name, how) => part(name, async () => {
      await frames();
      const bs = await screenAt(bcx, bcy);
      const b0 = await benchNow();
      const dist0 = await page.evaluate(() => window.exit12n.rig.pose.distance);
      await page.mouse.move(bs.x, bs.y);
      await how();
      box[`${name}Zoomed`] = name === "r-key" ? null : await until((d) => window.exit12n.rig.pose.distance !== d, dist0, 15_000);
      await page.waitForTimeout(800); // longer than any save once a gesture rests
      await frames();
      box[`${name}Kept`] = JSON.stringify(await benchNow()) === JSON.stringify(b0);
    });
    await overIt("wheel", () => page.mouse.wheel(0, 100));
    await overIt("ctrl-wheel", async () => { await page.keyboard.down("Control"); await page.mouse.wheel(0, -40); await page.keyboard.up("Control"); });
    await overIt("r-key", async () => { await page.keyboard.press("r"); await page.keyboard.press("Shift+R"); });
    await shot(`${shots}/v12-wheel-over-it.png`);
    // elsewhere the wheel is the camera's too: it zooms, and the bench stays as it is
    await part("camera", async () => {
      const b0 = await benchNow();
      const dist0 = await page.evaluate(() => window.exit12n.rig.pose.distance);
      await page.mouse.move(60, 400); await page.mouse.wheel(0, 200);
      box.cameraZoomed = await until((d) => window.exit12n.rig.pose.distance !== d, dist0, 15_000);
      await frames();
      box.benchKept = JSON.stringify(await benchNow()) === JSON.stringify(b0);
    });
    console.log("box:", JSON.stringify(box));
    const ok = box.corners === 4 && box.edges === 4 && box.stem === 1 && box.oldKnobs === 0 && /^\d+°$/.test(box.turnReadout ?? "") && box.turned % 5 === 0 && Math.abs(box.turned - 60) <= 15
      && /^\d+(\.\d)? m$/.test(box.sizeReadout ?? "") && box.scaled >= 1.2 && box.scaled <= 2.2
      && /^\d+\.\d × \d+\.\d m$/.test(box.edgeReadout ?? "") && Math.abs((box.stretch?.lengthBy ?? 0) - 3) <= 0.6 && box.stretch?.widthKept && (box.stretch?.southKept ?? 9) < 0.3
      && /^resize /.test(box.stretch?.entry ?? "") && box.stretch?.undone
      && box.wheelZoomed && box.wheelKept && box["ctrl-wheelZoomed"] && box["ctrl-wheelKept"] && box["r-keyKept"] && box.cameraZoomed && box.benchKept;
    say("Selection box", ok, "four corners, four edge midpoints and a stem, no knobs; the north midpoint dragged 3 m stretches it about 3 m (W × L readout, its width and south edge kept, one resize entry, Undo puts it back); the stem turns it on 5° steps with a readout, a corner resizes it with a readout, over it the wheel and ctrl and the wheel zoom the camera and R does nothing (the bench unchanged), elsewhere the wheel zooms the camera",
      Object.keys(box.errors).length ? `stopped in ${JSON.stringify(box.errors)}` : "");
  });
  // two fingers on the selected bench, spread apart: the camera zooms and the bench keeps its size (Eric, 2026-11-04: a
  // pinch never sizes or turns a drawing). Framed from heading 160 every run.
  await step("Touch pinch", async () => {
    await page.evaluate((id) => { const t = window.exit12n.tools; t.setMode("select"); t.select(id); }, result.benchId);
    const [bcx, bcy] = (await benchNow()).coords[0];
    await page.evaluate(([x, y]) => window.exit12n.rig.goTo({ x, y, headingDeg: 160, distance: 45 }, false), [bcx, bcy]);
    await frames();
    const bt = await screenAt(bcx, bcy);
    await page.mouse.move(5, 5); // the mouse out of the way: the fingers are the only pointers on the bench
    const b0 = await benchNow(), dist0 = await page.evaluate(() => window.exit12n.rig.pose.distance);
    const cdp = await page.context().newCDPSession(page);
    try {
      await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 2 });
      const pts = (d) => [{ x: bt.x - d, y: bt.y, id: 1 }, { x: bt.x + d, y: bt.y, id: 2 }];
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: bt.x - 4, y: bt.y, id: 1 }] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pts(4) });
      for (const d of [8, 12, 16, 20]) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pts(d) });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    } finally { await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false }).catch(() => {}); }
    const zoomed = await until((d) => window.exit12n.rig.pose.distance !== d, dist0, 15_000);
    await page.waitForTimeout(800);
    const now = await benchNow(), stored = await storedNow(result.benchId);
    const kept = JSON.stringify(now) === JSON.stringify(b0) && stored?.widthM === b0.widthM && (stored?.rotationDeg ?? 0) === (b0.rotationDeg ?? 0);
    say("Touch pinch", zoomed && kept, "two fingers spread on the bench zoom the camera; the bench keeps its size and turn",
      `camera ${zoomed ? "zoomed" : "did not move"}; bench ${kept ? "kept" : `changed: ${JSON.stringify({ was: [b0.widthM, b0.rotationDeg], now: [now?.widthM, now?.rotationDeg], stored: [stored?.widthM, stored?.rotationDeg] })}`}`);
  });

  // ── votes: a second voter's drag makes a drawing of theirs; the original stays; another person's vote makes the author's next edit fork too ──
  const voteAs = (who, id, dir) => fetch(`${api}/submissions/${id}/vote`, { method: "POST", headers: { "Content-Type": "application/json", "X-Voter-Id": who }, body: JSON.stringify({ dir }) }).then((r) => r.status);
  const listAll = () => fetch(`${api}/submissions`).then((r) => r.json());
  await step("Votes", async () => {
    const votes = {};
    const benchStored = (await listAll()).find((s) => s.id === result.benchId);
    const ctx2 = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      const page2 = await ctx2.newPage();
      watchSaves(page2, "second");
      page2.on("pageerror", (e) => errors.push(`second voter pageerror: ${e.message}`));
      await page2.goto(url.toString(), { waitUntil: "load" });
      await page2.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
      second = await page2.evaluate(() => localStorage.getItem("exit12n.deviceId"));
      const skip2 = page2.locator("#name-plate button", { hasText: "Skip" }); // a bundle from before 2026-11-10 only
      if (await skip2.waitFor({ state: "visible", timeout: 1_000 }).then(() => true, () => false)) await skip2.click();
      Object.assign(votes, await page2.evaluate(async (id) => {
        const { tools, grid } = window.exit12n;
        await tools.refresh();
        tools.setMode("select");
        tools.select(id);
        const s = tools.selected(), [x, y] = s.coords[0];
        const fork = await tools.moveShape(id, grid.local.toLatLon(x + 2, y));
        return { fork: { id: fork.id, authorId: fork.authorId, forkedFrom: fork.forkedFrom, votes: fork.votes.map((v) => [v.voterId, v.dir]), movedM: +(fork.coords[0][0] - x).toFixed(2) },
          selected: tools.selected()?.id === fork.id };
      }, result.benchId));
    } finally { await ctx2.close(); }
    const afterFork = await listAll();
    const orig = afterFork.find((s) => s.id === result.benchId), fork = afterFork.find((s) => s.id === votes.fork.id);
    votes.originalUnchanged = JSON.stringify(orig) === JSON.stringify(benchStored);
    votes.authorsVotes = [benchStored.votes.length, benchStored.votes[0]?.dir];
    votes.forkStored = !!fork && fork.forkedFrom === result.benchId && fork.votes.length === 1 && fork.votes[0].voterId !== benchStored.votes[0].voterId;
    // someone else votes on the author's bench: the author's move forks too
    secondVotedOn.add(result.benchId);
    votes.secondVote = await voteAs(second, result.benchId, 1);
    votes.authorMove = await page.evaluate(async (id) => {
      const { tools, grid } = window.exit12n;
      await tools.refresh();
      tools.select(id);
      const s = tools.selected(), [x, y] = s.coords[0];
      try { const m = await tools.moveShape(id, grid.local.toLatLon(x + 1, y)); return { sameId: m.id === id, forkedFrom: m.forkedFrom, movedM: +(m.coords[0][0] - x).toFixed(2), votes: m.votes.length }; } catch (e) { return { error: String(e.message) }; }
    }, result.benchId);
    const votedOriginal = (await listAll()).find(s => s.id === result.benchId);
    votes.votedOriginalUnchanged = JSON.stringify(votedOriginal.coords) === JSON.stringify(benchStored.coords) && votedOriginal.votes.length === 2;
    await voteAs(second, result.benchId, 0); // taken back
    votes.forkDeleted = await fetch(`${api}/submissions/${votes.fork.id}`, { method: "DELETE", headers: { "X-Voter-Id": second } }).then((r) => r.status);
    if (votes.forkDeleted === 204) created.delete(votes.fork.id);
    console.log("votes:", JSON.stringify(votes));
    const ok = result.auto.saved && JSON.stringify(result.auto.votes) === "[1]" && result.auto.mine && votes.authorsVotes[0] === 1 && votes.authorsVotes[1] === 1
      && votes.fork.forkedFrom === result.benchId && votes.fork.id !== result.benchId && votes.fork.votes.length === 1 && votes.fork.votes[0][1] === 1 && Math.abs(votes.fork.movedM - 2) < 0.05 && votes.selected
      && votes.forkStored && votes.originalUnchanged && votes.secondVote === 200 && !votes.authorMove.sameId && votes.authorMove.forkedFrom === result.benchId && votes.votedOriginalUnchanged && Math.abs(votes.authorMove.movedM - 1) < 0.05 && votes.authorMove.votes === 1 && votes.forkDeleted === 204;
    say("Votes", ok, "placed with one vote, its author's; a second voter's drag makes a second drawing, theirs, with their vote, forked from the first, which is unchanged; the author's move after someone else votes makes a new proposal too");
  });

  console.log(JSON.stringify(result, null, 1));
  say("M3 checks", m3ok, "placed, pressed out, extended, bent and moved, each re-routing only its legs");
  say("Study areas", areasOk, "easement 0, neighbourhood 1 takes a place and a routed path, New Jersey 2 refused");
  // Persistence: a fresh page load must show the same drawings (via the API), the same vote and the path as it stood
  await step("M4 persistence", async () => {
    await page.evaluate(() => window.exit12n.tools.setShowOthers(true));
    const kept = await page.evaluate(([lineId, ids]) => { const subs = window.exit12n.tools.submissions(); const line = subs.find((s) => s.id === lineId); return { count: ids.filter((id) => subs.some((s) => s.id === id)).length, waypoints: line?.waypoints?.length }; }, [result.lineId, result.ids]);
    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(() => !!window.exit12n?.tools, null, { timeout: 180_000 });
    result.afterReload = await page.evaluate(([lineId, ids]) => { const subs = window.exit12n.tools.submissions(); const line = subs.find((s) => s.id === lineId); return { count: ids.filter((id) => subs.some((s) => s.id === id)).length, net: line ? line.votes.reduce((n, v) => n + v.dir, 0) : null, waypoints: line?.waypoints?.length, store: window.exit12n.tools.storeKind }; }, [result.lineId, result.ids]);
    console.log("persistence:", JSON.stringify({ beforeReload: kept, afterReload: result.afterReload }));
    if (result.afterReload.store !== "api") { verdicts.set("M4 persistence", false); console.log("M4 persistence: SKIPPED (in-memory store; is the API running?)"); return; }
    say("M4 persistence", result.afterReload.count === kept.count && result.afterReload.net === 1 && result.afterReload.waypoints === kept.waypoints,
      "api store, drawings, reshapes and vote survive reload", JSON.stringify({ beforeReload: kept, afterReload: result.afterReload }));
  });
} catch (e) {
  say("Run", false, "", firstLine(e));
} finally {
  // Leave the store as it was: the second voter's vote taken back, then every drawing this run saved, deleted by its author.
  await Promise.all(pendingSeen);
  const owner = { author: me, second };
  const cleaned = { deleted: 0, of: created.size, left: [] };
  if (api) {
    for (const id of secondVotedOn) if (second) await fetch(`${api}/submissions/${id}/vote`, { method: "POST", headers: { "Content-Type": "application/json", "X-Voter-Id": second }, body: JSON.stringify({ dir: 0 }) }).catch(() => {});
    for (const who of ["second", "author"]) for (const [id, w] of created) {
      if (w !== who || !owner[w]) continue;
      const status = await fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": owner[w] } }).then((r) => r.status, () => 0);
      if (status === 204 || status === 404) cleaned.deleted++; else cleaned.left.push(`${id} (${status})`);
    }
  } else if (created.size) cleaned.left.push("no API known to delete through");
  console.log("cleaned:", JSON.stringify(cleaned));
  if (cleaned.left.length) say("Cleanup", false, "", `${cleaned.left.length} drawing(s) left: ${cleaned.left.join(", ")}`);
  if (errors.length) console.log("page errors:\n  " + errors.join("\n  "));
  await browser.close();
  console.log(`took ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
const all = ["M3 checks", "Study areas", "Waypoints", "Ends", "Selection box", "Touch pinch", "Votes", "M4 persistence"];
process.exit(all.every((n) => verdicts.get(n) === true) && ![...verdicts.values()].includes(false) && errors.length === 0 ? 0 : 1);
