// node check-it-works/96-drag-a-waypoint.mjs [--url http://localhost:5173/] [--api <the votes API>] [--shots dir] [--touch] [--only "a|b"]
// Eric's bug of 2026-11-23: "dragging a path waypoint is interpreted as panning the map. Fix the drag hierarchy so
// waypoint drags take priority." With a real mouse at 1280 × 800, or with --touch real CDP touch at 390 × 844 (device
// scale 1, as 39 does), in Select: one path of mine with a bend, then each verdict reads the camera before and after
// (rig.target: focus, heading, distance) and the path's waypoints:
//   a drag from an end or from the bend, the path not selected and selected, pressed on the dot and a few pixels off
//   it, a slow start (a small first move under the drag threshold), and a press during a flight: the waypoint moves, the
//   camera does not; a drag on the selected path's body bends it there; a tap on a waypoint of the path not selected
//   only selects it; a double-click on a waypoint does not recentre (mouse); a pinch starting on a waypoint is the
//   camera's and leaves the path (touch); a drag from empty ground, from the body of the path not selected and from
//   someone else's path pans and leaves the paths as they were.
// It draws its paths under a voter of its own and deletes them in a `finally`. Run it under the lock:
//   lockf -k -t 1200 /tmp/exit12n-headless.lock node check-it-works/96-drag-a-waypoint.mjs --url … --api …
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const touch = args.includes("--touch");
const shots = opt("--shots", "shots/96-drag-a-waypoint");
const tag = opt("--tag", touch ? "touch" : "mouse");
const only = opt("--only", null)?.split("|") ?? null;
mkdirSync(shots, { recursive: true });
const base = new URL(opt("--url", "http://localhost:5173/"));
let api = opt("--api", null);
if (/:5112\b/.test(api ?? base.toString()) && !args.includes("--allow-shared")) { console.error("Refusing the shared API (:5112): pass --api to your own, or --allow-shared"); process.exit(2); }
const t0 = Date.now();
const log = (m) => console.log(`[${Math.round((Date.now() - t0) / 1000)} s] ${m}`);
log(`start (${tag})`);
setTimeout(() => { console.log("watchdog: 9 minutes, stopping"); process.exit(3); }, 9 * 60_000).unref();
const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
const verdicts = new Map();
const say = (name, ok, pass, fail = "") => { verdicts.set(name, ok); console.log(ok ? `${name}: PASS (${pass})` : `${name}: FAIL (${fail || pass})`); };
const firstLine = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 300);
async function step(name, fn) { if (only && !only.includes(name)) return null; try { return await fn(); } catch (e) { say(name, false, "", `stopped: ${firstLine(e)}`); return null; } }
const owned = []; // { id, voterId }
let context, page, cdp;

try {
  context = await browser.newContext(touch
    ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true }
    : { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  page = await context.newPage();
  await page.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } });
  await page.addInitScript(() => { new MutationObserver(() => document.getElementById("prompt-not-now")?.click()).observe(document, { childList: true, subtree: true }); });
  page.on("request", (r) => { const m = /^(.*)\/submissions(\?|$)/.exec(r.url()); if (m && !api) api = m[1]; });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon") && !m.text().includes("ERR_CONNECTION_RESET")) errors.push(`console: ${m.text().slice(0, 300)}`); });
  if (touch) cdp = await context.newCDPSession(page);
  log("opening the page");
  await page.goto(base.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => window.exit12n?.state?.phase === "ready" && !!window.exit12n.tools, null, { timeout: 240_000 });
  log("ready");
  await page.waitForTimeout(2000);

  const settle = async () => { await page.waitForFunction(() => !window.exit12n.rig.moving, null, { timeout: 20_000 }).catch(() => undefined); await page.waitForTimeout(400); };
  const first = await page.evaluate(() => ({ ...window.exit12n.rig.target }));
  const distance = touch ? 70 : 100;
  const reset = async () => { await page.evaluate(([f, d]) => window.exit12n.rig.goTo({ ...f, distance: d }, false), [first, distance]); await settle(); };

  // ── one path of mine across the view's middle, with a bend; another voter's path below it ──
  await reset();
  const seed = await page.evaluate(async () => {
    const e = window.exit12n, { x, y } = e.rig.pose;
    const ll = (dx, dy) => e.grid.local.toLatLon(x + dx, y + dy);
    let s = await e.tools.drawPath(ll(-14, 4), ll(14, 4));
    s = await e.tools.bendLine(s.id, ll(0, 4), ll(0, 10));
    // someone else's: drawn as mine, then saved again under another voter and mine taken away
    const t = await e.tools.drawPath(ll(-14, -10), ll(14, -10));
    e.tools.setMode("select");
    e.tools.select(null);
    return { id: s.id, wps: s.waypoints.length, other: t, voterId: e.tools.me()?.countingId ?? "" };
  });
  owned.push({ id: seed.id, voterId: seed.voterId });
  const otherVoter = `d96-other-${Date.now()}`, otherId = `d96-${Date.now()}-theirs`;
  {
    const t = seed.other;
    const body = { id: otherId, kind: "line", typeId: t.typeId, widthM: t.widthM, color: t.color, coords: t.coords, waypoints: t.waypoints, authorId: otherVoter, votes: [], createdAt: Date.now(), note: null };
    const r = await fetch(`${api}/submissions`, { method: "POST", headers: { "Content-Type": "application/json", "X-Voter-Id": otherVoter }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error(`seeding their path: ${r.status} ${(await r.text()).slice(0, 160)}`);
    owned.push({ id: otherId, voterId: otherVoter });
    await fetch(`${api}/submissions/${t.id}`, { method: "DELETE", headers: { "X-Voter-Id": seed.voterId } });
    await page.evaluate(() => window.exit12n.tools.refresh());
    await page.waitForFunction((id) => window.exit12n.tools.visible().some((s) => s.id === id), otherId, { timeout: 15_000 });
  }
  log(`seeded: mine ${seed.id} (${seed.wps} waypoints), theirs ${otherId}`);
  await reset();

  const sub = (id) => page.evaluate((id) => window.exit12n.tools.submissions().find((d) => d.id === id) ?? null, id);
  const wpsOf = async (id) => (await sub(id))?.waypoints?.map((w) => [w[0], w[1]]) ?? [];
  const camera = () => page.evaluate(() => ({ ...window.exit12n.rig.target }));
  const pose = () => page.evaluate(() => ({ ...window.exit12n.rig.pose }));
  const selected = () => page.evaluate(() => window.exit12n.state.selectedSubmissionId ?? null);
  const select = (id) => page.evaluate((id) => window.exit12n.tools.select(id), id);
  const camShift = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) + Math.abs(a.distance - b.distance) + Math.abs(a.headingDeg - b.headingDeg) / 10;
  const screen = (w) => page.evaluate(([x, y]) => window.exit12n.screenOf(x, y), w);
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const moved = (a, b) => (a.length !== b.length ? Infinity : Math.max(0, ...a.map((w, i) => dist(w, b[i]))));
  const sleep = (ms) => page.waitForTimeout(ms);
  const shotNow = (name) => page.screenshot({ path: `${shots}/${tag}-${name}.png`, timeout: 60_000 }).catch(() => undefined);
  const underAt = (p) => page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? `${e.tagName}.${e.className}` : null; }, [p.x, p.y]);

  const send = (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map((q, i) => ({ x: q.x, y: q.y, id: q.id ?? i, radiusX: 9, radiusY: 9, force: 1 })) });
  /** A drag: down at a, `n` moves to b, up. `slow`: first two moves of 2 px, 250 ms apart (under the drag threshold). */
  async function drag(a, b, { n = 8, slow = false, afterDown = null } = {}) {
    const pts = [];
    if (slow) pts.push({ x: a.x + 2, y: a.y + 1 }, { x: a.x + 3, y: a.y + 2 });
    for (let i = 1; i <= n; i++) pts.push({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n });
    if (touch) {
      await send("touchStart", [a]);
      if (afterDown) await afterDown();
      for (const [k, q] of pts.entries()) { await sleep(slow && k < 2 ? 250 : 30); await send("touchMove", [q]); }
      await sleep(30);
      await send("touchEnd", []);
    } else {
      await page.mouse.move(a.x, a.y);
      await page.mouse.down();
      if (afterDown) await afterDown();
      for (const [k, q] of pts.entries()) { await sleep(slow && k < 2 ? 250 : 30); await page.mouse.move(q.x, q.y); }
      await page.mouse.up();
    }
    await settle();
    await page.waitForFunction(() => !window.exit12n.tools.busy(), null, { timeout: 20_000 }).catch(() => undefined);
  }
  async function tap(a) {
    if (touch) { await send("touchStart", [a]); await sleep(60); await send("touchEnd", []); }
    else { await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.up(); }
    await sleep(900);
  }
  const off = touch ? { x: 0, y: 14 } : { x: 3, y: 6 }; // a few pixels off the dot: below it (the kite stands above)
  let flip = 1;
  /** Drag waypoint `index` of my path (selected first or not) from `at` (its dot plus an offset) by ~60 px. */
  async function waypointDrag(name, index, { selectFirst, offset = { x: 0, y: 0 }, slow = false, fly = false }) {
    await select(selectFirst ? seed.id : null);
    await reset();
    await sleep(500);
    const w0 = await wpsOf(seed.id), i = index < 0 ? w0.length + index : index;
    const s = await screen(w0[i]);
    const a = { x: s.x + offset.x, y: s.y + offset.y }, b = { x: a.x + 50 * flip, y: a.y + 35 * flip };
    flip = -flip;
    const under = await underAt(a);
    let flyingAfterPress = null, poseAtPress = null;
    const cam0 = await camera();
    if (fly) {
      // a slow flight 3 m east over 8 s, as Previous or Next starts one; the press comes while it is under way
      await page.evaluate(() => { const e = window.exit12n; void e.rig.fly({ ...e.rig.target, x: e.rig.target.x + 3 }, 8000); });
      await sleep(150);
      poseAtPress = await pose();
    }
    if (fly) await page.evaluate(() => { window.__downs = []; window.addEventListener("pointerdown", (ev) => { const t = ev.target; window.__downs.push({ on: t instanceof Element ? `${t.tagName}.${t.className}` : String(t), x: ev.clientX, y: ev.clientY, pose: { ...window.exit12n.rig.pose }, flying: window.exit12n.rig.flying }); }, { capture: true, once: true }); });
    let atDown = null;
    await drag(a, b, { slow, afterDown: fly ? async () => { atDown = await page.evaluate(() => ({ flying: window.exit12n.rig.flying, dragging: window.exit12n.tools.dragging(), enabled: window.exit12n.rig.enabled, pose: { ...window.exit12n.rig.pose }, downs: window.__downs })); flyingAfterPress = atDown.flying; } : null });
    if (fly) log(`flight press: ${JSON.stringify(atDown)}`);
    const w1 = await wpsOf(seed.id), cam1 = await camera(), sel = await selected();
    const shift = fly ? camShift(poseAtPress, await pose()) : camShift(cam0, cam1);
    const wpMoved = w1.length === w0.length ? dist(w1[i], w0[i]) : NaN;
    const othersStill = w1.length === w0.length && w0.every((w, k) => k === i || dist(w, w1[k]) < 0.01);
    const ok = wpMoved > 1 && othersStill && shift < (fly ? 0.3 : 0.01) && (!fly || flyingAfterPress === false);
    say(name, ok, `waypoint ${i} of ${w0.length} moved ${wpMoved.toFixed(2)} m, the others still, camera ${shift.toFixed(3)} m${fly ? `, flight stopped at the press: ${flyingAfterPress === false}` : ""}, selected ${sel === seed.id}`,
      JSON.stringify({ wpMoved, othersStill, shift, flyingAfterPress, under, a, w0, w1, cam0, cam1, sel }));
    return ok;
  }

  // ── a waypoint's drag takes the press, never the camera ──
  await step("End, not selected, on the dot", () => waypointDrag("End, not selected, on the dot", -1, { selectFirst: false }));
  await shotNow("1-end-not-selected");
  await step("Start, not selected, off the dot", () => waypointDrag("Start, not selected, off the dot", 0, { selectFirst: false, offset: off }));
  await step("Bend, not selected, on the dot", () => waypointDrag("Bend, not selected, on the dot", 1, { selectFirst: false }));
  await step("End, selected, on the dot", () => waypointDrag("End, selected, on the dot", -1, { selectFirst: true }));
  await step("Bend, selected, off the dot", () => waypointDrag("Bend, selected, off the dot", 1, { selectFirst: true, offset: off }));
  await shotNow("2-bend-selected");
  await step("Bend, slow start", () => waypointDrag("Bend, slow start", 1, { selectFirst: true, slow: true }));
  await step("End, slow start, not selected", () => waypointDrag("End, slow start, not selected", 0, { selectFirst: false, slow: true }));
  await step("End during a flight", () => waypointDrag("End during a flight", -1, { selectFirst: true, fly: true }));

  // ── the selected path's body bends ──
  await step("Selected body bends", async () => {
    await select(seed.id); await reset(); await sleep(500);
    const w0 = await wpsOf(seed.id);
    const mid = [(w0[0][0] + w0[1][0]) / 2, (w0[0][1] + w0[1][1]) / 2];
    // a point of the routed line near that middle
    const line = (await sub(seed.id)).coords.map((c) => [c[0], c[1]]);
    const near = line.reduce((b, c) => (dist(c, mid) < dist(b, mid) ? c : b), line[0]);
    const s = await screen(near), cam0 = await camera();
    await drag(s, { x: s.x + 20, y: s.y - 45 });
    const w1 = await wpsOf(seed.id), cam1 = await camera();
    say("Selected body bends", w1.length === w0.length + 1 && camShift(cam0, cam1) < 0.01, `waypoints ${w0.length} → ${w1.length}, camera ${camShift(cam0, cam1).toFixed(3)} m`, JSON.stringify({ w0, w1, cam0, cam1, s }));
    await shotNow("3-body-bend");
  });

  // ── a tap on a waypoint of the path not selected only selects it ──
  await step("Tap selects", async () => {
    await select(null); await reset(); await sleep(500);
    const w0 = await wpsOf(seed.id), s = await screen(w0[1]), cam0 = await camera();
    await tap(s);
    const w1 = await wpsOf(seed.id), sel = await selected(), cam1 = await camera();
    say("Tap selects", sel === seed.id && moved(w0, w1) < 0.01 && camShift(cam0, cam1) < 0.01, `a tap on the bend of the path not selected: selected ${sel === seed.id}, the path as it was (${w1.length} waypoints), camera ${camShift(cam0, cam1).toFixed(3)} m`, JSON.stringify({ sel, w0, w1 }));
  });

  if (!touch) await step("Double-click on an end", async () => {
    await select(seed.id); await reset(); await sleep(500);
    const w0 = await wpsOf(seed.id), s = await screen(w0[w0.length - 1]), cam0 = await camera();
    await page.mouse.dblclick(s.x, s.y);
    await settle();
    const w1 = await wpsOf(seed.id), cam1 = await camera();
    say("Double-click on an end", moved(w0, w1) < 0.01 && camShift(cam0, cam1) < 0.01, `the camera did not recentre (${camShift(cam0, cam1).toFixed(3)} m), the path as it was`, JSON.stringify({ cam0, cam1, w0, w1 }));
  });

  if (touch) await step("Pinch from a waypoint", async () => {
    await select(seed.id); await reset(); await sleep(500);
    const w0 = await wpsOf(seed.id), s = await screen(w0[w0.length - 1]), cam0 = await camera();
    const A = { x: s.x, y: s.y, id: 0 }, B = { x: s.x - 120, y: s.y + 10, id: 1 };
    await send("touchStart", [A]); await sleep(60);
    await send("touchStart", [A, B]);
    for (let k = 1; k <= 10; k++) { await sleep(30); await send("touchMove", [{ ...A, x: A.x + 6 * k }, { ...B, x: B.x - 6 * k }]); }
    await sleep(30); await send("touchEnd", []);
    await settle();
    const w1 = await wpsOf(seed.id), cam1 = await camera();
    const ratio = cam1.distance / cam0.distance;
    say("Pinch from a waypoint", ratio < 0.8 && moved(w0, w1) < 0.01, `a pinch with one finger on the end zoomed the camera (distance × ${ratio.toFixed(2)}) and left the path as it was`, JSON.stringify({ ratio, w0, w1 }));
    await shotNow("4-pinch");
  });

  // ── what pans today still pans ──
  async function pans(name, from, ids) {
    const w0 = await Promise.all(ids.map(wpsOf)), cam0 = await camera();
    await drag(from, { x: from.x + 60, y: from.y + 25 });
    const w1 = await Promise.all(ids.map(wpsOf)), cam1 = await camera();
    const still = w0.every((w, k) => moved(w, w1[k]) < 0.01);
    say(name, camShift(cam0, cam1) > 1 && still, `the camera moved ${camShift(cam0, cam1).toFixed(2)} m, the paths as they were`, JSON.stringify({ cam0, cam1, w0, w1, from }));
  }
  await step("Empty ground pans", async () => {
    await select(seed.id); await reset(); await sleep(500);
    const vp = page.viewportSize();
    await pans("Empty ground pans", { x: vp.width * 0.5, y: vp.height * (touch ? 0.25 : 0.15) }, [seed.id, otherId]);
  });
  await step("Body of the path not selected pans", async () => {
    await select(null); await reset(); await sleep(500);
    const w = await wpsOf(seed.id), line = (await sub(seed.id)).coords.map((c) => [c[0], c[1]]);
    const mid = [(w[1][0] + w[2][0]) / 2, (w[1][1] + w[2][1]) / 2];
    const near = line.reduce((b, c) => (dist(c, mid) < dist(b, mid) ? c : b), line[0]);
    await pans("Body of the path not selected pans", await screen(near), [seed.id]);
  });
  await step("Their path's end pans", async () => {
    await select(null); await reset(); await sleep(500);
    const w = await wpsOf(otherId);
    await pans("Their path's end pans", await screen(w[w.length - 1]), [otherId]);
    await shotNow("5-theirs-pans");
  });
} catch (e) {
  say("Run", false, "", firstLine(e));
} finally {
  for (const { id, voterId } of owned) await fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": voterId } }).catch(() => undefined);
  await browser.close().catch(() => undefined);
}
say("No page errors", errors.length === 0, "no page or console errors", errors.slice(0, 3).join(" | "));
log(`${[...verdicts.values()].filter(Boolean).length} of ${verdicts.size} passed`);
process.exit([...verdicts.values()].every(Boolean) ? 0 : 1);
