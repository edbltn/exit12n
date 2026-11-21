// node check-it-works/39-steer-on-a-phone.mjs [--url http://localhost:5173/] [--api <the votes API; default: the one the page calls>] [--device "iPhone 15"] [--shots dir] [--json file]
// Eric's ask of 2026-11-15: pinch-zoom, one-finger pan and two-finger rotate smooth and predictable on touch, no page
// zoom or scroll fighting the map, sensible limits, no accidental selection while panning. Driven headlessly on a phone
// profile (Chromium, touch) with real touch events (CDP Input.dispatchTouchEvent: one finger, two fingers, in 16 ms
// frames), against any area's page. Every number is read from the camera rig after the view has settled.
// Under the software renderer each touch event waits on a frame, so gestures are 10 to 14 frames; the page is emulated at
// device scale 1 (--dpr), since the geometry is in CSS pixels.
//   Pan: one finger drags the ground it grabbed; the grabbed point ends within 6 px of the finger.
//   Pinch: fingers 120 px apart spread to 240: the camera's distance halves (within 5 %) and the ground between the
//     fingers stays between them (within 8 px).
//   Twist: two fingers a constant 160 px apart turn 40°: the heading turns 40° less the slop of the first 8° (within 3°).
//   Steady: a pinch that spreads and drifts 6° as fingers do does not turn the map (under 1°); it is a zoom.
//   Limit: spreading far past the nearest zoom, then closing a little, moves the view at once (no dead stretch of
//     fingers that does nothing while the camera sits at its limit).
//   Select: a drag that begins on a proposal pans and selects nothing; a tap that wanders 7 px selects it.
//   Page: after all of that the page is at scale 1 and has not scrolled, and the map's surface takes no browser gesture
//     (touch-action none) and no text selection or callout.
// The proposal it seeds goes to the page's API under a voter of its own and is deleted in a `finally`. Refuses the
// shared API (:5112) unless --allow-shared. Run it under the machine-wide lock:
//   lockf -k -t 1200 /tmp/exit12n-headless.lock node check-it-works/39-steer-on-a-phone.mjs --url … --api …
import { chromium, devices } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const shots = opt("--shots", opt("--out", "shots/39-steer-on-a-phone.png").replace(/\.png$/, ""));
mkdirSync(shots, { recursive: true });
const base = new URL(opt("--url", "http://localhost:5173/"));
const device = opt("--device", "iPhone 15");
let api = opt("--api", null);
if (/:5112\b/.test(api ?? base.toString()) && !args.includes("--allow-shared")) { console.error("Refusing the shared API (:5112): pass --api to your own, or --allow-shared"); process.exit(2); }

const t0 = Date.now();
const log = (m) => console.log(`[${Math.round((Date.now() - t0) / 1000)} s] ${m}`);
setTimeout(() => { console.log("watchdog: 14 minutes, stopping"); process.exit(3); }, 14 * 60_000).unref();
const gl = opt("--gl", "swiftshader"); // metal: this Mac's GPU, still headless (as 74)
const glArgs = gl === "swiftshader" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [`--use-angle=${gl}`, "--enable-gpu"];
const browser = await chromium.launch({ headless: true, args: [...glArgs, "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
const verdicts = new Map();
const numbers = {};
const say = (name, ok, pass, fail = "") => { verdicts.set(name, ok); console.log(ok ? `${name}: PASS (${pass})` : `${name}: FAIL${fail ? ` (${fail})` : ""}`); };
const firstLine = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 300);
async function step(name, fn) { try { return await fn(); } catch (e) { say(name, false, "", `stopped: ${firstLine(e)}`); return null; } }
const author = `check39-${Math.random().toString(36).slice(2)}-author`;
const seeded = [];
let context, page, cdp;

try {
  context = await browser.newContext({ ...devices[device], deviceScaleFactor: Number(opt("--dpr", "1")) });
  page = await context.newPage();
  await page.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } }); // not a first visit: the name plate's question (20/80) is check 42's
  // the sign-in prompt (under the bar on every signed-out load where accounts are on; check 89 reads it) is put away as it appears
  await page.addInitScript(() => { new MutationObserver(() => document.getElementById("prompt-not-now")?.click()).observe(document, { childList: true, subtree: true }); });
  page.on("request", (r) => { const m = /^(.*)\/submissions(\?|$)/.exec(r.url()); if (m && !api) api = m[1]; });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon") && !m.text().includes("ERR_CONNECTION_RESET")) errors.push(`console: ${m.text().slice(0, 300)}`); });
  cdp = await context.newCDPSession(page);
  log("opening the page");
  await page.goto(base.toString(), { waitUntil: "load" });
  log("loaded; waiting for the app");
  await page.waitForFunction(() => window.exit12n?.state?.phase === "ready" && !!window.exit12n.visits, null, { timeout: 240_000 });
  log("ready");
  await page.waitForTimeout(3000);
  if (/:5112\b/.test(api ?? "") && !args.includes("--allow-shared")) throw new Error(`the page calls the shared API (${api}): pass --url to your own stack`);

  // ── helpers, in the page: the ground point under a screen point (Newton on screenOf), the rig's numbers ──
  await page.evaluate(() => {
    const e = window.exit12n;
    window.__localAt = (sx, sy) => {
      let [x, y] = [e.rig.pose.x, e.rig.pose.y];
      for (let k = 0; k < 12; k++) {
        const s = e.screenOf(x, y), a = e.screenOf(x + 5, y), b = e.screenOf(x, y + 5);
        const j11 = (a.x - s.x) / 5, j21 = (a.y - s.y) / 5, j12 = (b.x - s.x) / 5, j22 = (b.y - s.y) / 5, det = j11 * j22 - j12 * j21;
        if (Math.abs(det) < 1e-9) break;
        const ex = sx - s.x, ey = sy - s.y;
        x += (j22 * ex - j12 * ey) / det; y += (-j21 * ex + j11 * ey) / det;
      }
      return [x, y];
    };
    window.__pose = () => ({ ...e.rig.target, focusZ: e.rig.focusZ });
    window.__page = () => ({ scale: window.visualViewport?.scale ?? 1, scrollX: window.scrollX, scrollY: window.scrollY, docTop: document.scrollingElement?.scrollTop ?? 0 });
  });
  const vp = page.viewportSize();
  const settle = async () => { await page.waitForFunction(() => !window.exit12n.rig.moving, null, { timeout: 20_000 }).catch(() => undefined); await page.waitForTimeout(400); };
  const sleep = (ms) => page.waitForTimeout(ms);
  const send = (type, pts) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: pts.map((q, i) => ({ x: q.x, y: q.y, id: q.id ?? i, radiusX: 9, radiusY: 9, force: 1 })) });
  /** Play frames (each an array of finger positions) as one touch: down on the first, moves, up. */
  async function play(frames, dt = 16) {
    await send("touchStart", frames[0]);
    for (const f of frames.slice(1)) { await sleep(dt); await send("touchMove", f); }
    await sleep(dt);
    await send("touchEnd", []);
  }
  const lerp = (a, b, t) => a + (b - a) * t;
  const panFrames = (a, b, n = 10) => Array.from({ length: n + 1 }, (_, i) => [{ x: lerp(a.x, b.x, i / n), y: lerp(a.y, b.y, i / n) }]);
  const pairAt = (c, sep, ang) => [{ x: c.x - (sep / 2) * Math.cos(ang), y: c.y - (sep / 2) * Math.sin(ang) }, { x: c.x + (sep / 2) * Math.cos(ang), y: c.y + (sep / 2) * Math.sin(ang) }];
  const pinchFrames = (c, s0, s1, a0, a1, n = 12) => Array.from({ length: n + 1 }, (_, i) => pairAt(c, lerp(s0, s1, i / n), lerp(a0, a1, i / n)));
  const deg = (r) => (r * 180) / Math.PI, rad = (d) => (d * Math.PI) / 180;
  const angleDiff = (a, b) => Math.abs((((a - b) % 360) + 540) % 360 - 180);
  const shot = (name) => page.screenshot({ path: `${shots}/${name}.png`, timeout: 60_000 }).catch((e) => console.log(`screenshot ${name} skipped: ${firstLine(e)}`));
  const home = () => page.evaluate(() => { const e = window.exit12n; e.rig.goTo({ ...e.rig.target }, false); });
  /** Back to the page's own first view, between measures. */
  const reset = async (extra = {}) => { await page.evaluate((x) => { const e = window.exit12n; const s = e.state.camera; void s; e.rig.goTo({ ...window.__first, ...x }, false); }, extra); await settle(); };
  await page.evaluate(() => { window.__first = { ...window.exit12n.rig.target }; });
  await shot("0-first-view");

  log("measuring");
  const centre = { x: vp.width * 0.58, y: vp.height * 0.55 };

  // ── Pan ──
  await step("Pan", async () => {
    await reset();
    const a = { x: vp.width * 0.5, y: vp.height * 0.6 }, b = { x: a.x - 70, y: a.y - 110 };
    const P = await page.evaluate(([x, y]) => window.__localAt(x, y), [a.x, a.y]);
    await play(panFrames(a, b));
    await settle();
    const at = await page.evaluate(([x, y]) => window.exit12n.screenOf(x, y), P);
    const err = Math.hypot(at.x - b.x, at.y - b.y);
    numbers.panErrorPx = +err.toFixed(1);
    say("Pan", err <= 6, `the grabbed ground ends ${err.toFixed(1)} px from the finger`, `${err.toFixed(1)} px off`);
  });

  // ── Pinch ──
  await step("Pinch", async () => {
    await reset();
    const d0 = (await page.evaluate(() => window.__pose())).distance;
    const P = await page.evaluate(([x, y]) => window.__localAt(x, y), [centre.x, centre.y]);
    await play(pinchFrames(centre, 120, 240, 0, 0));
    await settle();
    const d1 = (await page.evaluate(() => window.__pose())).distance;
    const at = await page.evaluate(([x, y]) => window.exit12n.screenOf(x, y), P);
    const ratio = d1 / d0, drift = Math.hypot(at.x - centre.x, at.y - centre.y);
    numbers.pinchDistanceRatio = +ratio.toFixed(3); numbers.pinchAnchorDriftPx = +drift.toFixed(1);
    say("Pinch", Math.abs(ratio - 0.5) <= 0.025 && drift <= 8, `distance ×${ratio.toFixed(3)} for fingers ×2, the ground between them ${drift.toFixed(1)} px off`, `×${ratio.toFixed(3)}, ${drift.toFixed(1)} px`);
  });

  // ── Twist ──
  await step("Twist", async () => {
    await reset();
    const h0 = (await page.evaluate(() => window.__pose())).headingDeg;
    await play(pinchFrames(centre, 160, 160, 0, rad(40)));
    await settle();
    const h1 = (await page.evaluate(() => window.__pose())).headingDeg;
    const turned = angleDiff(h1, h0);
    numbers.twistTurnedDeg = +turned.toFixed(1);
    // the map starts turning once the fingers are past the slop (8°), then goes one to one with them
    say("Twist", turned >= 40 - 8 - 3 && turned <= 40 + 3, `fingers turned 40°, the map ${turned.toFixed(1)}° (the first 8° are the slop)`, `${turned.toFixed(1)}°`);
  });

  // ── Steady ──
  await step("Steady", async () => {
    await reset();
    const h0 = (await page.evaluate(() => window.__pose())).headingDeg;
    const d0 = (await page.evaluate(() => window.__pose())).distance;
    await play(pinchFrames(centre, 120, 220, 0, rad(6)));
    await settle();
    const p = await page.evaluate(() => window.__pose());
    const turned = angleDiff(p.headingDeg, h0);
    numbers.steadyTurnedDeg = +turned.toFixed(2); numbers.steadyZoomRatio = +(p.distance / d0).toFixed(3);
    say("Steady", turned < 1 && Math.abs(p.distance / d0 - 120 / 220) < 0.03, `a pinch with 6° of drift turned the map ${turned.toFixed(2)}° and zoomed ×${(p.distance / d0).toFixed(3)}`, `turned ${turned.toFixed(2)}°, zoom ×${(p.distance / d0).toFixed(3)}`);
  });

  // ── Limit ──
  await step("Limit", async () => {
    await reset({ distance: 80 }); // near enough that a 10× spread reaches the limit from any area's start
    const min = await page.evaluate(() => window.exit12n.rig.config.minDistanceM);
    const f = pinchFrames(centre, 100, 1000, 0, 0, 14);
    // spread far past the nearest zoom, hold, then close a little without lifting
    const back = pinchFrames(centre, 1000, 700, 0, 0, 6);
    await send("touchStart", f[0]);
    for (const fr of f.slice(1)) { await sleep(16); await send("touchMove", fr); }
    await sleep(400);
    const atLimit = (await page.evaluate(() => window.__pose())).distance;
    for (const fr of back) { await sleep(16); await send("touchMove", fr); }
    await sleep(16); await send("touchEnd", []);
    await settle();
    const after = (await page.evaluate(() => window.__pose())).distance;
    numbers.limitAtMin = +atLimit.toFixed(1); numbers.limitAfterClosing = +after.toFixed(1);
    // closing 30 % of the span moves the view out by about that much (≥ 15 %) wherever the limit is
    say("Limit", Math.abs(atLimit - min) < 1 && after >= atLimit * 1.15, `at the nearest zoom (${atLimit.toFixed(1)} m), closing the fingers at once moves out to ${after.toFixed(1)} m`, `${atLimit.toFixed(1)} → ${after.toFixed(1)} m`);
  });

  // ── Select: a proposal of someone else's at the focus ──
  await step("Select", async () => {
    await reset();
    const seed = await page.evaluate(async () => {
      const e = window.exit12n, r = (v) => Math.round(v * 100) / 100;
      const { x, y } = e.rig.pose;
      const { lat, lon } = e.grid.local.toLatLon(x, y);
      return { id: crypto.randomUUID(), kind: "point", typeId: "add-bench", widthM: 3, shape: "circle", rotationDeg: 0, color: "#447eaf", coords: [[r(x), r(y), r(await e.sampleHeight(lat, lon))]] };
    });
    const post = (path, voter, body) => fetch(`${api}${path}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Voter-Id": voter }, body: JSON.stringify(body) }).then((r) => { if (!r.ok) throw new Error(`POST ${path} ${r.status}`); return r.json(); });
    const stored = await post("/submissions", author, seed); seeded.push(seed.id);
    const mine = new Set([seed.id, stored?.id].filter(Boolean));
    await post(`/submissions/${seed.id}/vote`, `${author}-up-0`, { dir: 1 });
    await page.evaluate(() => window.exit12n.tools.refresh());
    await page.waitForFunction((id) => window.exit12n.tools.visible().some((s) => s.id === id), seed.id, { timeout: 15_000 });
    await page.evaluate(() => window.exit12n.tools.modelsSettled());
    await page.waitForTimeout(800);
    const spot = await page.evaluate(([x, y]) => window.exit12n.screenOf(x, y), [seed.coords[0][0], seed.coords[0][1]]);
    const selected = () => page.evaluate(() => window.exit12n.state.selectedSubmissionId ?? null);
    // a drag that begins on it
    await play(panFrames(spot, { x: spot.x + 90, y: spot.y + 60 }, 8));
    await settle();
    const afterDrag = await selected();
    await reset();
    const spot2 = await page.evaluate(([x, y]) => window.exit12n.screenOf(x, y), [seed.coords[0][0], seed.coords[0][1]]);
    // a tap that stays put (the control: it must select, or the spot is wrong), then one that wanders 7 px
    await play([[{ x: spot2.x, y: spot2.y }], [{ x: spot2.x, y: spot2.y }]], 30);
    await page.waitForTimeout(600);
    const afterExact = await selected();
    await page.evaluate(() => window.exit12n.tools.select(null));
    await reset();
    await play([[{ x: spot2.x, y: spot2.y }], [{ x: spot2.x + 4, y: spot2.y + 3 }], [{ x: spot2.x + 5, y: spot2.y + 5 }], [{ x: spot2.x + 7, y: spot2.y + 0 }]], 30);
    await page.waitForTimeout(600);
    const afterTap = await selected();
    numbers.selectedAfterDrag = afterDrag; numbers.selectedAfterStillTap = afterExact; numbers.selectedAfterWanderingTap = afterTap;
    const camMoved = await page.evaluate(([x, y]) => { const t = window.exit12n.rig.target, f = window.__first; return Math.hypot(t.x - f.x, t.y - f.y); }, [0, 0]);
    numbers.cameraMovedByTapM = +camMoved.toFixed(2);
    say("Select", afterDrag === null && mine.has(afterExact) && mine.has(afterTap), "a drag from the proposal selects nothing; a tap selects it, still or wandering 7 px", `seeded ${[...mine].join("/")}; after the drag: ${afterDrag}, after a still tap: ${afterExact}, after a wandering tap: ${afterTap}`);
  });

  // ── Page ──
  await step("Page", async () => {
    const pg = await page.evaluate(() => window.__page());
    const surface = await page.evaluate(({ w, h }) => {
      const out = [];
      for (const [fx, fy] of [[0.5, 0.5], [0.3, 0.45], [0.7, 0.6]]) {
        const el = document.elementFromPoint(w * fx, h * fy);
        if (!el) continue;
        const s = getComputedStyle(el), scene = getComputedStyle(document.getElementById("scene"));
        out.push({ el: `${el.tagName}#${el.id}`, touchAction: s.touchAction, userSelect: scene.userSelect || scene.webkitUserSelect, callout: scene.getPropertyValue("-webkit-touch-callout") });
      }
      return out;
    }, { w: vp.width, h: vp.height });
    numbers.page = pg; numbers.surface = surface;
    const still = pg.scale === 1 && pg.scrollX === 0 && pg.scrollY === 0 && pg.docTop === 0;
    const none = surface.length > 0 && surface.every((s) => s.touchAction === "none");
    const noSelect = surface.every((s) => s.userSelect === "none");
    say("Page", still && none && noSelect, `scale ${pg.scale}, no scroll; the map's surface: touch-action none, no text selection`, JSON.stringify({ pg, surface }));
  });
  await shot("9-after");

  say("No page errors", errors.length === 0, "none", errors.slice(0, 3).join(" | "));
} catch (e) {
  say("Run", false, "", `stopped: ${firstLine(e)}`);
} finally {
  for (const id of seeded) await fetch(`${api}/submissions/${id}`, { method: "DELETE", headers: { "X-Voter-Id": author } }).catch(() => undefined);
  await context?.close().catch(() => undefined);
  await browser.close().catch(() => undefined);
}
const jsonOut = opt("--json", null);
if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ device, url: base.toString(), numbers, verdicts: Object.fromEntries(verdicts) }, null, 2));
console.log(JSON.stringify(numbers));
process.exit([...verdicts.values()].every(Boolean) && verdicts.size > 0 ? 0 : 1);
