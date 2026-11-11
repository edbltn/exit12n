// node check-it-works/22-shape-a-path.mjs [--url http://localhost:5173/] [--shots shots] [--api <the votes API; default: the one the page calls>]
// The path's hover cues, with the real pointer (2026-11-02 call: "dragging midpoints needs a clearer hover state",
// "extending a path at its end needs something visible"; the lead kept the "+" out, so the cue is words). Draws a
// two-ended path by the courts, then: hovering its middle grows the node's circle and a plate beside it says
// "Drag to bend", the cursor `grab`; pressing and dragging there says "Bending", the cursor `grabbing`; hovering its end
// says "Drag to extend" and the end's circle carries a tick pointing out of the path; dragging the end 10 m further out
// says "Extending" while it moves and extends the path (the end moved about 10 m, still two waypoints, longer); on a
// touch screen (no hover) a tap on the path's middle shows "Drag to bend" for about 1.5 s, then it goes. Selected (no
// hover), the path stands a circle on each end, 18 px from 800 m and from 40 m; dragging the start's 10 m extends it (2
// waypoints); deselected, they go. The circle shows a dot on a plain node and an × on a bend ("Click to remove, drag to
// move"). A thing already there, selected, is two solid draped vector lines, nothing dashed (2026-11-04).
// Each verdict stands on its own; the waits are on the app's state, never a fixed sleep; every drawing the run saved is
// deleted in a `finally`.
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const shots = opt("--shots", "shots");
mkdirSync(shots, { recursive: true });
const url = new URL(opt("--url", "http://localhost:5173/"));
url.searchParams.set("view", "viaduct");
let api = opt("--api", null);
const t0 = Date.now();

const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
const verdicts = new Map();
const say = (name, ok, pass, fail = "") => { verdicts.set(name, ok); console.log(ok ? `${name}: PASS (${pass})` : `${name}: FAIL${fail ? ` (${fail})` : ""}`); };
const firstLine = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 300);
async function step(name, fn) { try { return await fn(); } catch (e) { say(name, false, "", `stopped: ${firstLine(e)}`); return null; } }
const created = new Set(), pendingSeen = [];
let me = null, page;

try {
  page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("request", (r) => { const m = /^(.*)\/submissions(\?|$)/.exec(r.url()); if (m && !api) api = m[1]; });
  page.on("response", (r) => {
    if (r.request().method() !== "POST" || !/\/submissions$/.test(new URL(r.url()).pathname) || r.status() >= 300) return;
    pendingSeen.push(r.json().then((s) => { if (s?.id) created.add(s.id); }, () => {}));
  });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon")) errors.push(`console: ${m.text().slice(0, 300)}`); });
  await page.goto(url.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
  me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));

  const need = (what, fn, arg, ms = 30_000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => { throw new Error(`${what}: not within ${ms / 1000} s`); });
  const until = (fn, arg, ms = 30_000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
  async function frames(k = 2) {
    for (let i = 0; i < k; i++) {
      const n = await page.evaluate(() => { window.exit12n.requestRender(); return window.exit12n.frameStats.frames; });
      await need("a frame drawn", (n) => window.exit12n.frameStats.frames > n, n, 60_000);
    }
  }
  const shot = (path) => page.screenshot({ path, timeout: 60_000 }).then(() => path, (e) => { console.log(`screenshot ${path} skipped: ${firstLine(e)}`); return null; });
  const subNow = (id) => page.evaluate((id) => window.exit12n.tools.submissions().find((d) => d.id === id) ?? null, id);
  const screenAt = (x, y) => page.evaluate(([x, y]) => window.exit12n.screenOf(x, y), [x, y]);
  /** What the hover shows now: the node's circle (size, whether held), its cue plate's words and how far it sits from the
   *  pointer, an end's tick, and the canvas's cursor. */
  const cueAt = (p) => page.evaluate((p) => {
    // the hover's circle, not a selected path's standing end circles (.path-end)
    const n = document.querySelector(".waypoint-node:not(.path-end)"), cue = document.querySelector(".node-cue"), r = n?.getBoundingClientRect(), c = cue?.getBoundingClientRect();
    return { node: r ? { size: Math.round(r.width), held: n.classList.contains("held") } : null, text: cue?.textContent ?? null,
      cueFromPointerPx: c ? Math.round(Math.hypot(c.x + c.width / 2 - p.x, c.y + c.height / 2 - p.y)) : null,
      tick: !!n?.querySelector(".node-tick"), dot: !!n?.querySelector(".node-dot"), x: !!n?.querySelector(".node-x"),
      cursor: getComputedStyle(document.querySelector("#scene > canvas")).cursor };
  }, p);
  /** What the held node shows, read while it is on the page: the handles are rebuilt on each routed step and a CSS2D
   *  element reaches the DOM only on the next frame, so a read can fall between the two (run 2 of 2026-11-04) */
  async function heldCue(p) {
    let c = null;
    for (let i = 0; i < 10; i++) {
      await until(() => !!document.querySelector(".waypoint-node.held"));
      c = await cueAt(p);
      if (c.node?.held) return c;
    }
    return c;
  }
  /** The pointer onto the path near a local point where a press would take it (the hover on it, its circle shown). */
  async function aimAt(id, x, y, node) {
    const s = await screenAt(x, y);
    for (const [dx, dy] of [[0, 0], [0, -5], [0, 5], [-5, 0], [5, 0], [0, -10], [0, 10]]) {
      await page.mouse.move(s.x + dx - 2, s.y + dy); await page.mouse.move(s.x + dx, s.y + dy);
      if (await until(([id, node]) => window.exit12n.state.hover?.id === id && !!document.querySelector(node), [id, node], 8000)) return { x: s.x + dx, y: s.y + dy };
    }
    return null;
  }
  /** A grip on the path at a local point, as a person finds one by turning the view (nothing standing in front). */
  async function findGrip(id, x, y, node = ".waypoint-node") {
    for (const headingDeg of [160, 340, 70, 250]) {
      await page.evaluate(([x, y, headingDeg]) => window.exit12n.rig.goTo({ x, y, headingDeg, distance: 120 }, false), [x, y, headingDeg]);
      await frames();
      const at = await aimAt(id, x, y, node);
      if (at) return at;
    }
    return null;
  }

  // a two-ended path by the courts (saved at once with its author's +), nothing else of anyone's in the way
  const line = await page.evaluate(async () => {
    const { tools } = window.exit12n;
    tools.select(null);
    const l = await tools.drawPath({ lat: 40.79705, lon: -73.97685 }, { lat: 40.7973, lon: -73.9766 });
    tools.select(null);
    tools.setMode("select");
    tools.setShowOthers(false);
    return l;
  });
  const skip = page.locator("#name-plate button", { hasText: "Skip" }); // no longer asked on a first visit (2026-11-10): a bundle from before only
  if (await skip.waitFor({ state: "visible", timeout: 1_000 }).then(() => true, () => false)) await skip.click();
  await need("the path saved", (id) => window.exit12n.tools.submissions().some((d) => d.id === id && !window.exit12n.tools.isProvisional?.(d)), line.id);

  await step("Bend cue", async () => {
    const mid = line.coords[Math.floor(line.coords.length / 2)];
    const at = await findGrip(line.id, mid[0], mid[1], ".waypoint-node.node-node");
    if (!at) throw new Error("the pointer found no grip on the path's middle");
    const hover = await cueAt(at);
    await shot(`${shots}/v22-bend-hover.png`);
    await page.mouse.down();
    let held = null;
    try {
      for (let i = 1; i <= 10; i++) await page.mouse.move(at.x, at.y - 6 * i);
      held = await heldCue({ x: at.x, y: at.y - 60 });
      await shot(`${shots}/v22-bend-drag.png`);
    } finally { await page.mouse.up(); }
    // put the path back: the bend just made taken away
    const bent = await until((id) => window.exit12n.tools.submissions().find((d) => d.id === id)?.waypoints.length === 3, line.id, 30_000);
    // the bend just made, hovered (never clicked: a click removes it): an × in the circle and its words
    let onBend = null;
    if (bent) {
      const b = (await subNow(line.id)).waypoints[1];
      const bat = await findGrip(line.id, b[0], b[1], ".waypoint-node.node-bend");
      if (bat) { onBend = await cueAt(bat); await shot(`${shots}/v22-bend-x.png`); }
      await page.mouse.move(4, 400);
    }
    let restored = false;
    for (let i = 0; i < 3 && bent && !restored; i++) {
      await page.evaluate((id) => window.exit12n.tools.removeBend(id, 1), line.id);
      restored = await until((id) => window.exit12n.tools.submissions().find((d) => d.id === id)?.waypoints.length === 2, line.id, 10_000);
    }
    const r = { hover, held, bent, onBend, restored };
    console.log("bend:", JSON.stringify(r));
    // 2026-11-04: an 18 px circle with a dot on a plain node; an × and "Click to remove, drag to move" on a bend
    const ok = hover.text === "Drag to bend" && hover.cueFromPointerPx !== null && hover.cueFromPointerPx < 120 && hover.node?.size === 18 && !hover.node.held && !hover.tick && hover.dot && !hover.x && hover.cursor === "grab"
      && !!held && held.node?.held && (held.text === "Bending" || held.text === null) && held.cursor === "grabbing"
      && !!onBend && onBend.text === "Click to remove, drag to move" && onBend.x && !onBend.dot && onBend.node?.size === 18 && restored;
    say("Bend cue", ok, `"${hover.text}" ${hover.cueFromPointerPx} px from the pointer over a ${hover.node?.size} px circle with a dot, cursor grab; "${held?.text}" and grabbing while dragged; on the bend an × and "${onBend?.text}"`, JSON.stringify(r));
  });

  await step("End cue", async () => {
    await page.evaluate(() => window.exit12n.tools.select(null));
    const before = await subNow(line.id);
    const e = before.waypoints[before.waypoints.length - 1];
    const at = await findGrip(line.id, e[0], e[1], ".waypoint-node.node-end");
    if (!at) throw new Error("the pointer found no grip on the path's end");
    const hover = await cueAt(at);
    await shot(`${shots}/v22-end-hover.png`);
    // 10 m further out, along the path's last metres (else across it), inside the drawable area
    const target = await page.evaluate(([id, e]) => {
      const { tools, region } = window.exit12n;
      const s = tools.submissions().find((d) => d.id === id), c = [...s.coords].reverse().find((p) => Math.hypot(p[0] - e[0], p[1] - e[1]) >= 5) ?? s.coords[0];
      const l = Math.hypot(e[0] - c[0], e[1] - c[1]), ux = (e[0] - c[0]) / l, uy = (e[1] - c[1]) / l;
      for (const [dx, dy] of [[ux, uy], [-uy, ux], [uy, -ux]]) { const t = [e[0] + 10 * dx, e[1] + 10 * dy]; if (region.contains(t[0], t[1])) return t; }
      return null;
    }, [line.id, e]);
    if (!target) throw new Error("no spot 10 m past the end inside the drawable area");
    const ts = await screenAt(target[0], target[1]);
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    let held = null;
    try {
      for (let i = 1; i <= 12; i++) await page.mouse.move(at.x + ((ts.x - at.x) * i) / 12, at.y + ((ts.y - at.y) * i) / 12);
      held = await heldCue(ts);
      await shot(`${shots}/v22-end-drag.png`);
    } finally { await page.mouse.up(); }
    await need("the moved end saved on release", ([id, x, y]) => { const s = window.exit12n.tools.submissions().find((d) => d.id === id); const w = s?.waypoints[s.waypoints.length - 1]; return w && Math.hypot(w[0] - x, w[1] - y) > 1; }, [line.id, e[0], e[1]]);
    const after = await subNow(line.id);
    const len = (c) => c.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - c[i][0], p[1] - c[i][1]), 0);
    const n = after.waypoints[after.waypoints.length - 1];
    const r = { hover, held, movedM: +Math.hypot(n[0] - e[0], n[1] - e[1]).toFixed(2), waypoints: [before.waypoints.length, after.waypoints.length], lengthM: [+len(before.coords).toFixed(1), +len(after.coords).toFixed(1)] };
    console.log("end:", JSON.stringify(r));
    const ok = hover.text === "Drag to extend" && hover.cueFromPointerPx !== null && hover.cueFromPointerPx < 120 && hover.tick && !hover.dot && !hover.x && hover.node?.size === 18 && hover.cursor === "grab"
      && !!held && held.node?.held && (held.text === "Extending" || held.text === null) && held.cursor === "grabbing"
      && Math.abs(r.movedM - 10) <= 1.5 && r.waypoints[0] === r.waypoints[1] && r.lengthM[1] > r.lengthM[0] + 5;
    say("End cue", ok, `"${hover.text}" with a tick, cursor grab; "${held?.text}" while dragged; the end moved ${r.movedM} m and the path grew ${r.lengthM[0]} → ${r.lengthM[1]} m`, JSON.stringify(r));
  });

  // 2026-11-04 (Eric: "a little floating circle in the same exact style ... so I can add new waypoints on either
  // extremity"): a selected path stands a circle on each end without a hover; dragging one extends the path as the end
  // drag does; deselected, they go
  await step("End circles", async () => {
    const before = await subNow(line.id);
    const s0 = before.waypoints[0], mid = before.coords[Math.floor(before.coords.length / 2)];
    await page.evaluate(() => window.exit12n.tools.select(null));
    await page.evaluate(([x, y]) => window.exit12n.rig.goTo({ x, y, headingDeg: 160, distance: 120 }, false), [mid[0], mid[1]]);
    await page.mouse.move(4, 400); // the pointer off the path: nothing hovered
    await frames();
    await page.evaluate((id) => window.exit12n.tools.select(id), line.id);
    await frames();
    const ends = await until(() => document.querySelectorAll(".waypoint-node.node-end").length === 2, null, 10_000);
    const standing = await page.evaluate((wps) => {
      const at = (w) => window.exit12n.screenOf(w[0], w[1]);
      const want = [at(wps[0]), at(wps[wps.length - 1])];
      const got = [...document.querySelectorAll(".waypoint-node.node-end")].map((n) => { const r = n.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, size: Math.round(r.width), tick: !!n.querySelector(".node-tick"), held: n.classList.contains("held") }; });
      const offPx = want.map((w) => Math.round(Math.min(...got.map((g) => Math.hypot(g.x - w.x, g.y - w.y)))));
      return { count: got.length, offPx, sizes: got.map((g) => g.size), ticks: got.every((g) => g.tick), held: got.some((g) => g.held), cue: !!document.querySelector(".node-cue"), start: want[0] };
    }, before.waypoints);
    await shot(`${shots}/v22-end-circles.png`);
    // the same pixel size from the default 800 m view and from 40 m (a screen-space handle)
    const sizeAt = async (distance) => {
      await page.evaluate(([x, y, distance]) => window.exit12n.rig.goTo({ x, y, headingDeg: 160, distance }, false), [s0[0], s0[1], distance]);
      await frames();
      return page.evaluate(() => [...document.querySelectorAll(".waypoint-node.path-end")].map((n) => Math.round(n.getBoundingClientRect().width)));
    };
    const zoomPx = { far: await sizeAt(800), near: await sizeAt(40) };
    await shot(`${shots}/v22-end-circles-40m.png`);
    await page.evaluate(([x, y]) => window.exit12n.rig.goTo({ x, y, headingDeg: 160, distance: 120 }, false), [mid[0], mid[1]]);
    await frames();
    if (!(await page.evaluate(() => document.querySelectorAll(".waypoint-node.path-end").length === 2))) throw new Error("the end circles went while the view moved");
    standing.start = await page.evaluate((w) => window.exit12n.screenOf(w[0], w[1]), s0);
    // what a press there lands on: the end circle's hit area (else the kite or the canvas, which make the same drag)
    standing.pressOn = await page.evaluate((p) => { const t = document.elementFromPoint(p.x, p.y); return t?.closest(".path-end-hit") ? "end circle" : t?.closest(".kite") ? "kite" : t?.tagName?.toLowerCase() ?? null; }, standing.start);
    // the start's circle dragged 10 m further out, along the path's first metres (else across it), inside the drawable area
    const target = await page.evaluate(([id, e]) => {
      const { tools, region } = window.exit12n;
      const s = tools.submissions().find((d) => d.id === id), c = s.coords.find((p) => Math.hypot(p[0] - e[0], p[1] - e[1]) >= 5) ?? s.coords[s.coords.length - 1];
      const l = Math.hypot(e[0] - c[0], e[1] - c[1]), ux = (e[0] - c[0]) / l, uy = (e[1] - c[1]) / l;
      for (const [dx, dy] of [[ux, uy], [-uy, ux], [uy, -ux]]) { const t = [e[0] + 10 * dx, e[1] + 10 * dy]; if (region.contains(t[0], t[1])) return t; }
      return null;
    }, [line.id, s0]);
    if (!target) throw new Error("no spot 10 m past the start inside the drawable area");
    const ts = await screenAt(target[0], target[1]), at = standing.start;
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    try { for (let i = 1; i <= 12; i++) await page.mouse.move(at.x + ((ts.x - at.x) * i) / 12, at.y + ((ts.y - at.y) * i) / 12); }
    finally { await page.mouse.up(); }
    const moved = await until(([id, x, y]) => { const w = window.exit12n.tools.submissions().find((d) => d.id === id)?.waypoints[0]; return w && Math.hypot(w[0] - x, w[1] - y) > 1; }, [line.id, s0[0], s0[1]], 30_000);
    const after = await subNow(line.id);
    const len = (c) => c.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - c[i][0], p[1] - c[i][1]), 0);
    const n = after.waypoints[0];
    await page.mouse.move(4, 400);
    await page.evaluate(() => window.exit12n.tools.select(null));
    await frames();
    const gone = await until(() => document.querySelectorAll(".waypoint-node").length === 0, null, 10_000);
    const r = { ends, standing, zoomPx, moved, movedM: +Math.hypot(n[0] - s0[0], n[1] - s0[1]).toFixed(2), waypoints: [before.waypoints.length, after.waypoints.length], lengthM: [+len(before.coords).toFixed(1), +len(after.coords).toFixed(1)], gone };
    console.log("end circles:", JSON.stringify(r));
    const ok = ends && standing.count === 2 && standing.offPx.every((d) => d <= 4) && standing.sizes.every((z) => z === 18) && standing.ticks && !standing.held && !standing.cue
      && zoomPx.far.length === 2 && [...zoomPx.far, ...zoomPx.near].every((z) => z === 18)
      && moved && Math.abs(r.movedM - 10) <= 1.5 && r.waypoints[0] === 2 && r.waypoints[1] === 2 && r.lengthM[1] > r.lengthM[0] + 5 && gone;
    say("End circles", ok, `selected, two ${standing.sizes.join("/")} px circles with ticks stand ${standing.offPx.join("/")} px from the ends, no hover; the start's dragged ${r.movedM} m, the path ${r.lengthM[0]} → ${r.lengthM[1]} m on 2 waypoints (pressed on the ${standing.pressOn}); ${zoomPx.far[0]} px at 800 m and ${zoomPx.near[0]} px at 40 m; deselected, gone`, JSON.stringify(r));
  });

  // 2026-11-04 (Eric: the selected here-today outline "looks super blurry and pixely"): a thing already there, selected,
  // is the hover's two draped vector lines (dark under light), solid; nothing of it is painted into the layer
  await step("Here today", async () => {
    await page.evaluate(() => window.exit12n.tools.select(null));
    await page.mouse.move(4, 400);
    const mid = line.coords[Math.floor(line.coords.length / 2)];
    const thing = await page.evaluate(([cx, cy]) => {
      const { tools } = window.exit12n;
      for (let r = 0; r <= 80; r += 2) for (let a = 0; a < 360; a += 15) { const t = tools.thingAt(cx + r * Math.cos(a * Math.PI / 180), cy + r * Math.sin(a * Math.PI / 180)); if (t) return t; }
      return null;
    }, mid);
    if (!thing) throw new Error("no thing already there within 80 m of the path");
    await page.evaluate(([x, y]) => window.exit12n.rig.goTo({ x, y, headingDeg: 160, distance: 90 }, false), [thing.x, thing.y]);
    await frames();
    const lines = () => page.evaluate(() => window.exit12n.scene.children.filter((o) => o.name === "drawing-highlight").map((o) => ({ dashed: !!o.material.dashed, color: "#" + o.material.color.getHexString(), widthPx: o.material.linewidth })));
    const before = await lines();
    await page.evaluate((t) => window.exit12n.tools.selectThing(t), thing);
    await frames(3);
    const after = await lines();
    await shot(`${shots}/v22-here-today-selected.png`);
    await page.evaluate(() => window.exit12n.tools.selectThing(null));
    await frames();
    const cleared = await lines();
    const r = { thing: thing.id, before, after, cleared: cleared.length };
    console.log("here today:", JSON.stringify(r));
    const solid = after.filter((l) => !l.dashed);
    const ok = before.length === 0 && after.length >= 2 && after.every((l) => !l.dashed) && new Set(solid.map((l) => l.color)).size === 2
      && solid.some((l) => l.widthPx === 3) && solid.some((l) => l.widthPx === 1.5) && cleared.length === 0;
    say("Here today", ok, `selected ${thing.id}: ${after.length} solid draped lines (${[...new Set(after.map((l) => `${l.color} ${l.widthPx} px`))].join(", ")}), none dashed; gone when deselected`, JSON.stringify(r));
  });

  // a touch screen has no hover: a finger's first touch on a node shows the same cue for about 1.5 s, then it goes
  await step("Touch cue", async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, hasTouch: true });
    try {
      const tp = await ctx.newPage();
      tp.on("pageerror", (e) => errors.push(`touch pageerror: ${e.message}`));
      // the same device, so the path is mine to shape there too
      await tp.addInitScript((id) => localStorage.setItem("exit12n.deviceId", id), me);
      await tp.goto(url.toString(), { waitUntil: "load" });
      await tp.waitForFunction((id) => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded && window.exit12n.tools.submissions().some((d) => d.id === id), line.id, { timeout: 180_000 });
      const skipT = tp.locator("#name-plate button", { hasText: "Skip" });
      if (await skipT.waitFor({ state: "visible", timeout: 1_000 }).then(() => true, () => false)) await skipT.click();
      const mid = (await tp.evaluate((id) => window.exit12n.tools.submissions().find((d) => d.id === id), line.id)).coords;
      const m = mid[Math.floor(mid.length / 2)];
      let seen = null;
      for (const headingDeg of [160, 340, 70, 250]) {
        await tp.evaluate(([x, y, h]) => window.exit12n.rig.goTo({ x, y, headingDeg: h, distance: 120 }, false), [m[0], m[1], headingDeg]);
        for (let i = 0; i < 2; i++) { const n = await tp.evaluate(() => { window.exit12n.requestRender(); return window.exit12n.frameStats.frames; }); await tp.waitForFunction((n) => window.exit12n.frameStats.frames > n, n, { timeout: 60_000 }); }
        const at = await tp.evaluate(([x, y]) => window.exit12n.screenOf(x, y), [m[0], m[1]]);
        for (const dy of [0, -5, 5]) {
          await tp.touchscreen.tap(at.x, at.y + dy);
          seen = await tp.waitForFunction(() => document.querySelector(".waypoint-node.touch-cue .node-cue")?.textContent ?? false, null, { timeout: 3000 }).then((h) => h.jsonValue(), () => null);
          if (seen) break;
        }
        if (seen) break;
      }
      const shown = Date.now();
      const gone = seen ? await tp.waitForFunction(() => !document.querySelector(".touch-cue"), null, { timeout: 5000 }).then(() => Date.now() - shown, () => null) : null;
      await tp.evaluate(() => window.exit12n.tools.select(null)).catch(() => {});
      console.log("touch:", JSON.stringify({ seen, goneAfterMs: gone }));
      say("Touch cue", seen === "Drag to bend" && gone !== null && gone < 2500, `a tap on the path's middle shows "${seen}", gone after ${gone} ms`, JSON.stringify({ seen, gone }));
    } finally { await ctx.close(); }
  });
} catch (e) {
  say("Run", false, "", firstLine(e));
} finally {
  await Promise.all(pendingSeen);
  const cleaned = { deleted: 0, of: created.size, left: [] };
  if (api && me) {
    for (const id of created) {
      const status = await fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": me } }).then((r) => r.status, () => 0);
      if (status === 204 || status === 404) cleaned.deleted++; else cleaned.left.push(`${id} (${status})`);
    }
  } else if (created.size) cleaned.left.push("no API known to delete through");
  console.log("cleaned:", JSON.stringify(cleaned));
  if (cleaned.left.length) say("Cleanup", false, "", `${cleaned.left.length} drawing(s) left: ${cleaned.left.join(", ")}`);
  if (errors.length) console.log("page errors:\n  " + errors.join("\n  "));
  await browser.close();
  console.log(`took ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
const all = ["Bend cue", "End cue", "End circles", "Here today", "Touch cue"];
process.exit(all.every((n) => verdicts.get(n) === true) && ![...verdicts.values()].includes(false) && errors.length === 0 ? 0 : 1);
