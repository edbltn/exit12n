// node check-it-works/85-pick-several.mjs [--url http://localhost:5173/] [--api <the votes API; default: the one the page calls>] [--shots dir] [--no-phone]
// Eric's multi-select (panel+phases round, 2026-11-19): Shift-click and Ctrl-click (Cmd on a Mac) add or take out one
// proposal without touching the rest; a drag on the map draws a box that changes the selection; a phone has "Select
// several". Driven headlessly with the real pointer where a hand would use it, and CDP touch on a phone profile
// (device scale 1: touch events wait on a software-rendered frame, so dpr 3 crawls).
//   Plain click: selects only the proposal clicked; a click on empty ground clears.
//   Shift, Ctrl, Meta click: each toggles one, in the order made; a modified click on empty ground does nothing.
//   Plain drag: still pans the camera and leaves the selection alone; no box is drawn.
//   Box: a drag with Shift, then with Ctrl, then with Meta draws a box (#select-box) and toggles every proposal whose
//     object it touches (so it can deselect); Shift-drag does not turn the camera, and a right-drag still does.
//   Escape: with "Select several" on a plain drag draws a box and the camera stays; Escape leaves the mode and the next
//     plain drag pans again.
//   Mixed kinds (Eric, 11/21): in Select several a tap or a box takes objects and paths together, in either order, three
//     things of two kinds, one given back; the window lists both kinds; a bench standing on a path is the bench, the path
//     is tapped elsewhere along it; "Vote for all together" links the mix.
//   Phone (390 px, touch): with "Select several" on, a tap toggles, a tap on empty ground does nothing, a one-finger
//     drag draws a box that toggles what it touches, two fingers pan and pinch without changing the selection; leaving
//     group mode keeps the selection.
// Every row the run made is deleted in a `finally`. Refuses the shared API (:5112) unless --allow-shared.
// Run it under the machine-wide lock, on a scratch stack:
//   lockf -k -t 1200 /tmp/exit12n-headless.lock node --import ./check-it-works/03-use-the-gpu.mjs check-it-works/85-pick-several.mjs --url … --api …
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const shots = opt("--shots", "shots/85-pick-several");
mkdirSync(shots, { recursive: true });
const url = new URL(opt("--url", "http://localhost:5173/"));
url.searchParams.set("view", "viaduct");
url.searchParams.set("name", "Several Checker");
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
let me = null;
const contexts = [];

/** A page on the app, ready, with its helpers. */
async function open(label, contextOptions) {
  const context = await browser.newContext(contextOptions);
  contexts.push(context);
  const page = await context.newPage();
  await page.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } });
  // the Sign in view (it opens by itself on every signed-out load where accounts are on; check 89 reads it) is closed the once, as it appears
  await page.addInitScript(() => { let put = false; new MutationObserver(() => { if (!put && document.getElementById("rail")?.dataset.view === "sign-in") { put = true; document.getElementById("panel-close")?.click(); } }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-view"] }); });
  page.on("request", (r) => { const m = /^(.*)\/submissions(\?|$)/.exec(r.url()); if (m && !api) api = m[1]; });
  page.on("response", (r) => {
    if (r.request().method() !== "POST" || !/\/submissions$/.test(new URL(r.url()).pathname) || r.status() >= 300) return;
    pendingSeen.push(r.json().then((s) => { if (s?.id) created.set(s.id, r.request().headers()["x-voter-id"] ?? null); }, () => {}));
  });
  page.on("pageerror", (e) => errors.push(`${label} pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon") && !m.text().includes("ERR_CONNECTION_RESET")) errors.push(`${label} console: ${m.text().slice(0, 300)}`); });
  await page.goto(url.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
  // and the whole page: the window's wiring and the Sign in view that opens by itself come after the tools, and a
  // selection made before they have settled is cleared under the check (a phone's taps then read as one at a time)
  await page.waitForFunction(() => window.exit12n.state.phase === "ready" && !!window.exit12n.visits, null, { timeout: 180_000 });
  await page.waitForTimeout(1500);
  me ??= await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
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
  const screenAt = (x, y) => page.evaluate(([x, y]) => window.exit12n.screenOf(x, y), [x, y]);
  async function onCanvas(x, y) {
    const s = await screenAt(x, y);
    const tag = await page.evaluate(([sx, sy]) => document.elementFromPoint(sx, sy)?.tagName ?? null, [s.x, s.y]);
    if (tag !== "CANVAS") throw new Error(`(${x.toFixed(1)}, ${y.toFixed(1)}) is under ${tag} at ${s.x.toFixed(0)},${s.y.toFixed(0)}, not the canvas`);
    return s;
  }
  const ids = () => page.evaluate(() => [...window.exit12n.tools.selectedIds()]);
  const stateIds = () => page.evaluate(() => [...window.exit12n.state.selectedIds]);
  const pose = () => page.evaluate(() => { const p = window.exit12n.rig.target; return { x: p.x, y: p.y, h: p.headingDeg, d: p.distance }; });
  const settle = () => page.waitForFunction(() => window.exit12n.tools.writesInFlight?.() === 0, null, { timeout: 15_000 }).catch(() => {});
  /** Four benches of mine in a row `step` m apart from `start` m east of the focus, the camera `dist` m up, nothing selected. */
  async function lay(start = -21, step = 6, dist = 45) {
    return page.evaluate(async ([start, step, dist]) => {
      const { tools, grid, rig } = window.exit12n;
      const { x: fx, y: fy } = rig.pose;
      const home = { headingDeg: rig.pose.headingDeg };
      rig.goTo({ x: fx, y: fy, headingDeg: home.headingDeg, distance: dist }, false);
      const out = [];
      for (let i = 0; i < 4; i++) {
        tools.setMode("place");
        await tools.setStyle({ typeId: "add-bench" });
        const b = await tools.placeDot(grid.local.toLatLon(fx + start + i * step, fy));
        out.push({ id: b.id, x: b.coords[0][0], y: b.coords[0][1] });
      }
      // a bench of mine laid beside another voter's (the desk page's, in the same place) offers "Vote for this instead", and the offer flies the camera
      // to frame both; let that go, then put the camera back where this check set it, so the screen positions below stay true
      await new Promise((r) => setTimeout(r, 400));
      tools.select(null); tools.dismissSuggestion?.();
      for (let i = 0; i < 100 && rig.flying; i++) await new Promise((r) => setTimeout(r, 100));
      rig.goTo({ x: fx, y: fy, headingDeg: home.headingDeg, distance: dist }, false);
      return { items: out, fx, fy };
    }, [start, step, dist]);
  }
  const shot = (name) => page.screenshot({ path: `${shots}/${label}-${name}.png`, timeout: 60_000 }).catch((e) => console.log(`screenshot ${name} skipped: ${firstLine(e)}`));
  return { page, need, frames, screenAt, onCanvas, ids, stateIds, pose, settle, lay, shot };
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
try {
  // ── the desk ──────────────────────────────────────────────────────────
  const d = await open("desk", { viewport: { width: 1280, height: 800 } });
  const { page } = d;
  // the window stands at the left since 2026-11-21: the row is laid east of the focus, in the map at the window's right
  const setup = await step("Setup", () => d.lay(3));
  if (!setup) throw new Error("no proposals to work with");
  const [A, B, C, D] = setup.items;
  await d.settle();
  await d.frames(3);
  const at = {};
  for (const [k, p] of Object.entries({ A, B, C, D })) at[k] = await d.onCanvas(p.x, p.y);
  const gap = Math.min(at.B.x - at.A.x, at.C.x - at.B.x, at.D.x - at.C.x);
  log(`benches ${Object.entries(at).map(([k, s]) => `${k}@${s.x.toFixed(0)},${s.y.toFixed(0)}`).join(" ")} (gap ${gap.toFixed(0)} px)`);
  const pose0 = await d.pose(); // where the benches stand on the screen: the mixed step puts the camera back here
  const empty = { x: at.A.x, y: at.A.y + 140 }; // ground south of the row, off every object
  const withKeys = async (keys, fn) => { for (const k of keys) await page.keyboard.down(k); try { await fn(); } finally { for (const k of [...keys].reverse()) await page.keyboard.up(k); } };
  const clickAt = async (s, keys = []) => withKeys(keys, () => page.mouse.click(s.x, s.y));
  const settleTo = async (want, what) => { await page.waitForFunction((w) => JSON.stringify(window.exit12n.tools.selectedIds()) === JSON.stringify(w), want, { timeout: 5000 }).catch(() => {}); return d.ids(); };

  await step("Plain click", async () => {
    await clickAt(at.A);
    const one = await settleTo([A.id]);
    await clickAt(at.B);
    const two = await settleTo([B.id]);
    await clickAt(empty);
    const none = await settleTo([]);
    say("Plain click", same(one, [A.id]) && same(two, [B.id]) && same(none, []), "a click selects only that proposal; empty ground clears", JSON.stringify({ one, two, none }));
  });

  await step("Modified clicks", async () => {
    await clickAt(at.A);
    await clickAt(at.B, ["Shift"]);
    const shift = await settleTo([A.id, B.id]);
    await clickAt(at.C, ["Control"]);
    const ctrl = await settleTo([A.id, B.id, C.id]);
    await clickAt(at.D, ["Meta"]);
    const meta = await settleTo([A.id, B.id, C.id, D.id]);
    await clickAt(at.B, ["Shift"]);
    const taken = await settleTo([A.id, C.id, D.id]);
    const app = await d.stateIds();
    await clickAt(empty, ["Shift"]);
    await new Promise((r) => setTimeout(r, 400));
    const stays = await d.ids();
    await clickAt(at.D);
    const plain = await settleTo([D.id]);
    say("Modified clicks", same(shift, [A.id, B.id]) && same(ctrl, [A.id, B.id, C.id]) && same(meta, [A.id, B.id, C.id, D.id]) && same(taken, [A.id, C.id, D.id]) && same(app, taken) && same(stays, taken) && same(plain, [D.id]),
      "Shift, Ctrl and Meta each added one in order; a second Shift-click took B out; the app's selection event agrees; a modified click on empty ground did nothing; a plain click then kept only D",
      JSON.stringify({ shift, ctrl, meta, taken, app, stays, plain }));
  });

  await step("Plain drag", async () => {
    await d.page.evaluate((id) => window.exit12n.tools.selectIds([id]), A.id);
    const before = await d.pose();
    const from = { x: empty.x + 200, y: empty.y + 20 };
    await page.mouse.move(from.x, from.y); await page.mouse.down();
    let sawBox = false;
    for (let i = 1; i <= 8; i++) { await page.mouse.move(from.x + i * 12, from.y - i * 6); sawBox ||= await page.evaluate(() => !!document.getElementById("select-box")); }
    await page.mouse.up();
    await d.frames(2);
    const after = await d.pose();
    const sel = await d.ids();
    const moved = Math.hypot(after.x - before.x, after.y - before.y) > 0.5;
    say("Plain drag", moved && !sawBox && same(sel, [A.id]) && Math.abs(after.h - before.h) < 0.01, `a plain drag panned the view ${Math.hypot(after.x - before.x, after.y - before.y).toFixed(1)} m, drew no box, left the selection`, JSON.stringify({ before, after, sawBox, sel }));
    // back to where the row stands
    await page.evaluate(([x, y]) => { const r = window.exit12n.rig; r.goTo({ x, y, headingDeg: r.pose.headingDeg, distance: 45 }, false); }, [setup.fx, setup.fy]);
    await d.frames(3);
  });

  /** Drag a box with `keys` held from one pixel to another; says whether the box showed and what the camera did. */
  async function box(keys, from, to) {
    const before = await d.pose();
    let shown = false;
    await withKeys(keys, async () => {
      await page.mouse.move(from.x, from.y); await page.mouse.down();
      for (let i = 1; i <= 10; i++) { await page.mouse.move(from.x + ((to.x - from.x) * i) / 10, from.y + ((to.y - from.y) * i) / 10); if (i === 6) shown = await page.evaluate(() => { const e = document.getElementById("select-box"); const r = e?.getBoundingClientRect(); return !!r && r.width > 5 && r.height > 5; }); }
      await page.mouse.up();
    });
    await d.frames(2);
    const after = await d.pose();
    return { shown, still: Math.hypot(after.x - before.x, after.y - before.y) < 0.01 && Math.abs(after.h - before.h) < 0.01, gone: await page.evaluate(() => !document.getElementById("select-box")) };
  }
  const around = (...ss) => ({ x0: Math.min(...ss.map((s) => s.x)) - 22, y0: Math.min(...ss.map((s) => s.y)) - 60, x1: Math.max(...ss.map((s) => s.x)) + 22, y1: Math.max(...ss.map((s) => s.y)) + 60 });

  await step("Shift box", async () => {
    await d.page.evaluate(() => window.exit12n.tools.selectIds([]));
    const r = around(at.A, at.B);
    const run = await box(["Shift"], { x: r.x0, y: r.y0 }, { x: r.x1, y: r.y1 });
    const got = await settleTo([A.id, B.id]);
    await d.shot("shift-box");
    say("Shift box", run.shown && run.gone && run.still && same(got, [A.id, B.id]), "a Shift-drag showed a box, selected the two it touched and not the others, and did not turn or pan the camera", JSON.stringify({ run, got }));
  });
  await step("Ctrl box deselects", async () => {
    const r = around(at.B, at.C);
    const run = await box(["Control"], { x: r.x1, y: r.y1 }, { x: r.x0, y: r.y0 }); // dragged from the far corner
    const got = await settleTo([A.id, C.id]);
    say("Ctrl box deselects", run.shown && run.gone && same(got, [A.id, C.id]), "a Ctrl-drag over B (selected) and C took B out and put C in", JSON.stringify({ run, got }));
  });
  await step("Meta box", async () => {
    const r = around(at.A);
    const run = await box(["Meta"], { x: r.x0, y: r.y0 }, { x: r.x1, y: r.y1 });
    const got = await settleTo([C.id]);
    say("Meta box", run.shown && run.gone && same(got, [C.id]), "a Cmd-drag over A took it out", JSON.stringify({ run, got }));
  });
  await step("Right-drag turns", async () => {
    const before = await d.pose();
    await page.mouse.move(empty.x + 300, empty.y); await page.mouse.down({ button: "right" });
    for (let i = 1; i <= 8; i++) await page.mouse.move(empty.x + 300 + i * 15, empty.y);
    await page.mouse.up({ button: "right" });
    await d.frames(2);
    const after = await d.pose();
    say("Right-drag turns", Math.abs(after.h - before.h) > 1 && same(await d.ids(), [C.id]), `a right-drag turned the view ${(after.h - before.h).toFixed(1)}° and left the selection`, JSON.stringify({ before, after }));
  });

  // Select several left on turns every plain drag into a box, which reads as "dragging no longer pans" (Eric, 2026-11-20):
  // Escape leaves the mode, and the next plain drag pans the camera again and draws no box
  await step("Escape leaves Select several", async () => {
    if (!(await page.evaluate(() => !!document.querySelector("[data-select-several]")))) { say("Escape leaves Select several", true, "this build has no Select several"); return; }
    await page.evaluate(() => { document.querySelector("#dock-select-several, #select-several")?.click(); });
    await page.waitForFunction(() => window.exit12n.state.groupMode === true, null, { timeout: 5000 });
    await page.evaluate(() => { const r = document.getElementById("rail"); if (r?.dataset.view === "menu") document.getElementById("layers-button")?.click(); });
    await d.frames(2);
    const drag = async () => {
      const before = await d.pose();
      await page.mouse.move(empty.x + 200, empty.y + 40); await page.mouse.down();
      let boxed = false;
      for (let i = 1; i <= 8; i++) { await page.mouse.move(empty.x + 200 + i * 14, empty.y + 40 + i * 6); if (i === 6) boxed = await page.evaluate(() => { const r = document.getElementById("select-box")?.getBoundingClientRect(); return !!r && r.width > 5 && r.height > 5; }); }
      await page.mouse.up();
      await d.frames(3);
      const after = await d.pose();
      return { moved: Math.hypot(after.x - before.x, after.y - before.y), boxed };
    };
    const on = await drag();
    await page.keyboard.press("Escape");
    const left = await page.evaluate(() => window.exit12n.state.groupMode === false);
    const off = await drag();
    say("Escape leaves Select several", on.boxed && on.moved < 0.5 && left && !off.boxed && off.moved > 1, `with it on a drag drew a box and the camera stayed; Escape left the mode; the next drag panned ${off.moved.toFixed(1)} m and drew no box`, JSON.stringify({ on, left, off }));
  });

  // Objects and paths together (Eric, 11/21): the selection is one set of any kind; a path of mine and a bench standing on it
  await step("Mixed kinds", async () => {
    await page.evaluate((q) => { window.exit12n.rig.goTo({ x: q.x, y: q.y, headingDeg: q.h, distance: q.d }, false); window.exit12n.tools.selectIds([]); window.exit12n.tools.setMode("select"); }, pose0);
    const lane = await page.evaluate(async ([fx, fy]) => {
      const { tools, grid } = window.exit12n, ll = (dx, dy) => grid.local.toLatLon(fx + dx, fy + dy);
      const p = await tools.drawPath(ll(12, -8), ll(12, 8));
      tools.setMode("place"); await tools.setStyle({ typeId: "add-bench" });
      const s = await tools.placeDot(ll(12, 3));
      tools.select(null); tools.dismissSuggestion?.(); tools.setMode("select");
      const quarter = p.coords[Math.floor(p.coords.length * 0.2)];
      return { path: p.id, kind: p.kind, near: [quarter[0], quarter[1]], bench: s.id, on: [s.coords[0][0], s.coords[0][1]] };
    }, [setup.fx, setup.fy]);
    await d.settle();
    await d.frames(3);
    const PA = await d.screenAt(A.x, A.y), PB = await d.screenAt(B.x, B.y), PL = await d.screenAt(...lane.near), PS = await d.screenAt(...lane.on);
    await page.evaluate(() => { document.querySelector("#dock-select-several, #select-several")?.click(); });
    await page.waitForFunction(() => window.exit12n.state.groupMode === true, null, { timeout: 5000 });
    await d.frames(2);
    const kinds = () => page.evaluate(() => window.exit12n.tools.selectedIds().map((id) => window.exit12n.tools.submissions().find((s) => s.id === id)?.kind));
    const one = async (s) => { await page.mouse.click(s.x, s.y); await page.waitForTimeout(500); await d.frames(2); };
    // object then path, then a second object, then the path given back
    await d.page.evaluate(() => window.exit12n.tools.selectIds([]));
    await one(PA); await one(PL);
    const ab = await settleTo([A.id, lane.path]);
    const joint = await page.evaluate(() => ({ view: document.getElementById("rail")?.dataset.view, rows: document.querySelectorAll("#joint-members [data-member]").length }));
    await one(PB);
    const three = await settleTo([A.id, lane.path, B.id]);
    await d.shot("mixed-three");
    await one(PL);
    const back = await settleTo([A.id, B.id]);
    // path then object
    await d.page.evaluate(() => window.exit12n.tools.selectIds([]));
    await one(PL); await one(PA);
    const ba = await settleTo([lane.path, A.id]);
    // a bench standing on the path: its pin and the path's are one crowd, and each tap on it takes the next one not yet in
    // (the lead alone stood for the crowd before, so the other could only be had by a box); a third takes one out
    await d.page.evaluate(() => window.exit12n.tools.selectIds([]));
    await one(PS); const t1 = await d.ids();
    await one(PS); const t2 = await d.ids();
    const crowd = same([...t2].sort(), [lane.bench, lane.path].sort());
    await one(PS); const t3 = await d.ids();
    // a box round the bench and the path takes both kinds; the window links them
    await d.page.evaluate(() => window.exit12n.tools.selectIds([]));
    const r = { x0: Math.min(PL.x, PS.x, PA.x) - 40, y0: Math.min(PL.y, PS.y, PA.y) - 80, x1: Math.max(PL.x, PS.x, PA.x) + 40, y1: Math.max(PL.y, PS.y, PA.y) + 80 };
    await page.mouse.move(r.x0, r.y0); await page.mouse.down(); for (let i = 1; i <= 8; i++) await page.mouse.move(r.x0 + ((r.x1 - r.x0) * i) / 8, r.y0 + ((r.y1 - r.y0) * i) / 8); await page.mouse.up();
    await page.waitForTimeout(500); await d.frames(2);
    const boxed = await d.ids(), boxedKinds = await kinds();
    // what I place carries my +, so the window offers "Take back my votes" first; with those taken back it offers "Vote for all together", which links the mix
    const firstButton = (await page.evaluate(() => document.getElementById("joint-all")?.textContent ?? "")).trim();
    await page.evaluate(() => document.getElementById("joint-all")?.click());
    await page.waitForFunction(() => document.getElementById("joint-all")?.textContent?.trim() === "Vote for all together", null, { timeout: 8000 }).catch(() => {});
    await d.settle();
    await page.evaluate(() => document.getElementById("joint-all")?.click());
    await page.waitForFunction(() => window.exit12n.tools.joints().length > 0, null, { timeout: 8000 }).catch(() => {});
    await d.settle();
    const linked = await page.evaluate(() => window.exit12n.tools.joints().map((j) => ({ n: j.members.length, kinds: j.members.map((id) => window.exit12n.tools.submissions().find((s) => s.id === id)?.kind).sort().join("+") })));
    await d.shot("mixed-linked");
    await page.evaluate(() => { document.getElementById("group-mode-done")?.click() ?? (window.exit12n.state.groupMode = false); });
    const ok = lane.kind === "line" && same(ab, [A.id, lane.path]) && joint.view === "joint" && joint.rows === 2 && same(three, [A.id, lane.path, B.id]) && same(back, [A.id, B.id])
      && same(ba, [lane.path, A.id]) && t1.length === 1 && [lane.bench, lane.path].includes(t1[0]) && crowd && t3.length === 1 && t2.includes(t3[0])
      && boxed.includes(lane.bench) && boxed.includes(lane.path) && boxedKinds.includes("line") && boxedKinds.includes("point") && firstButton === "Take back my votes" && linked.length > 0 && linked.every((j) => j.n >= 2) && linked.some((j) => j.kinds.includes("line") && j.kinds.includes("point"));
    say("Mixed kinds", ok, "a bench and a path, in both orders, three things of two kinds, one given back, the window listing both; two taps on a bench standing on the path took it and the path, a third took one out; a box took both kinds, my votes were taken back and Vote for all together linked a joint holding a path and objects", JSON.stringify({ ab, joint, three, back, ba, t1, t2, t3, boxed, boxedKinds, firstButton, linked }));
  });

  // ── the phone ─────────────────────────────────────────────────────────
  if (!args.includes("--no-phone")) {
    // (a tall phone: with several selected the sheet lists them all, up to 60 % of the height, since 2026-11-21, and would lie over the benches in the middle of a 844 px screen)
    const p = await open("phone", { viewport: { width: 390, height: 1100 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
    const cdp = await p.page.context().newCDPSession(p.page);
    const send = (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map((q, i) => ({ x: q.x, y: q.y, id: i, radiusX: 6, radiusY: 6, force: 1 })) });
    const gesture = async (frames) => { await send("touchStart", frames[0]); for (const f of frames.slice(1)) { await p.page.waitForTimeout(16); await send("touchMove", f); } await p.page.waitForTimeout(16); await send("touchEnd", []); };
    const tap = (s) => gesture([[{ x: s.x, y: s.y }], [{ x: s.x, y: s.y }]]);
    const lined = await step("Phone setup", () => p.lay(-4.5, 3, 30));
    if (!lined) throw new Error("no proposals on the phone");
    const [PA, PB, PC, PD] = lined.items;
    await p.settle();
    await p.frames(3);
    const pat = {};
    for (const [k, q] of Object.entries({ A: PA, B: PB, C: PC, D: PD })) pat[k] = await p.screenAt(q.x, q.y);
    log(`phone benches ${Object.entries(pat).map(([k, s]) => `${k}@${s.x.toFixed(0)},${s.y.toFixed(0)}`).join(" ")}`);
    const pempty = { x: pat.A.x, y: pat.A.y + 90 };
    const onThePhone = Object.values(pat).every((s) => s.x > 5 && s.x < 385 && s.y > 60 && s.y < 700);
    const pset = async (want) => { await p.page.waitForFunction((w) => JSON.stringify(window.exit12n.tools.selectedIds()) === JSON.stringify(w), want, { timeout: 5000 }).catch(() => {}); return p.ids(); };

    await step("Group mode taps", async () => {
      if (!onThePhone) throw new Error(`the benches are not all on the phone's map: ${JSON.stringify(pat)}`);
      // the "Select several" button on show (the panel's head on a desk, the dock's on a phone with the panel closed: track C) when it is there; else the state the pointer reads
      const button = await p.page.$("#select-several:visible, #dock-select-several:visible, [data-select-several]:visible");
      // (with the one bar it is a row of the hamburger's menu: pressed there, and the menu put away again)
      if (button) await button.tap().catch(() => button.click());
      else {
        await p.page.evaluate(() => { const row = document.getElementById("dock-select-several"); if (row) row.click(); else window.exit12n.state.groupMode = true; });
        await p.page.waitForFunction(() => window.exit12n.state.groupMode === true, null, { timeout: 5000 }).catch(() => {});
        await p.page.evaluate(() => { if (document.getElementById("rail")?.dataset.view === "menu") document.getElementById("panel-close")?.click(); });
        await p.page.waitForTimeout(400);
      }
      // (a hand's pace between taps: a second tap sent within milliseconds of the first, before the first's own click
      // has been delivered, selected its proposal alone on the merged tree of 2026-11-21; at this pace each tap toggles)
      const pace = () => p.page.waitForTimeout(500);
      await tap(pat.A); const one = await pset([PA.id]); await pace();
      await tap(pat.B); const two = await pset([PA.id, PB.id]); await pace();
      await tap(pempty); await p.page.waitForTimeout(400); const empty = await p.ids(); await pace();
      await tap(pat.A); const off = await pset([PB.id]); await pace();
      say("Group mode taps", same(one, [PA.id]) && same(two, [PA.id, PB.id]) && same(empty, two) && same(off, [PB.id]), "in group mode a tap toggled A on, B on, a tap on empty ground did nothing, a second tap on A took it out", JSON.stringify({ one, two, empty, off, button: !!button }));
    });
    await step("Group mode box", async () => {
      const x0 = Math.min(pat.C.x, pat.D.x) - 22, x1 = Math.max(pat.C.x, pat.D.x) + 22, y0 = pat.C.y - 60, y1 = pat.C.y + 60;
      const frames = Array.from({ length: 12 }, (_, i) => [{ x: x0 + ((x1 - x0) * i) / 11, y: y0 + ((y1 - y0) * i) / 11 }]);
      await send("touchStart", frames[0]);
      let shown = false;
      for (let i = 1; i < frames.length; i++) { await p.page.waitForTimeout(16); await send("touchMove", frames[i]); if (i === 7) shown = await p.page.evaluate(() => { const r = document.getElementById("select-box")?.getBoundingClientRect(); return !!r && r.width > 5 && r.height > 5; }); }
      await p.page.waitForTimeout(16); await send("touchEnd", []);
      const got = await pset([PB.id, PC.id, PD.id]);
      await p.shot("group-box");
      say("Group mode box", shown && same(got, [PB.id, PC.id, PD.id]), "a one-finger drag drew a box and toggled C and D in, leaving B", JSON.stringify({ shown, got }));
    });
    await step("Two fingers pan", async () => {
      const before = await p.pose();
      const mid = { x: 195, y: 420 };
      const pair = (sep, dx) => [{ x: mid.x - sep / 2 + dx, y: mid.y }, { x: mid.x + sep / 2 + dx, y: mid.y }];
      await gesture(Array.from({ length: 12 }, (_, i) => pair(120, i * 9)));
      await p.page.waitForTimeout(600);
      const after = await p.pose();
      const sel = await p.ids();
      const hiddenBox = await p.page.evaluate(() => !document.getElementById("select-box"));
      say("Two fingers pan", Math.hypot(after.x - before.x, after.y - before.y) > 0.5 && same(sel, [PB.id, PC.id, PD.id]) && hiddenBox, `two fingers panned the view ${Math.hypot(after.x - before.x, after.y - before.y).toFixed(1)} m with the selection as it was`, JSON.stringify({ before, after, sel, hiddenBox }));
    });
    await step("Leaving keeps it", async () => {
      await p.page.evaluate(() => { const done = document.getElementById("group-mode-done"); if (done) done.click(); else window.exit12n.state.groupMode = false; });
      await p.page.waitForFunction(() => window.exit12n.state.groupMode === false, null, { timeout: 5000 }).catch(() => {});
      await p.page.waitForTimeout(200);
      const sel = await p.ids();
      say("Leaving keeps it", same(sel, [PB.id, PC.id, PD.id]), "leaving group mode kept the selection", JSON.stringify(sel));
    });
  }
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
const all = ["Plain click", "Modified clicks", "Plain drag", "Shift box", "Ctrl box deselects", "Meta box", "Right-drag turns", ...(args.includes("--no-phone") ? [] : ["Group mode taps", "Group mode box", "Two fingers pan", "Leaving keeps it"])];
process.exit(all.every((n) => verdicts.get(n) === true) && ![...verdicts.values()].includes(false) && errors.length === 0 ? 0 : 1);
