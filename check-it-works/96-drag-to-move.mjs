// node check-it-works/96-drag-to-move.mjs [--url http://localhost:5173/] [--api <the votes API>] [--shots dir] [--gl swiftshader|metal]
// Eric's ask of 2026-11-21 ("click and drag on the placed object to move the object in select and move mode", then "still
// not working ... click and drag on the pin icon for an object should also move it"), with a real mouse on a desktop
// window (Playwright mouse events, no touch). In Select and move, the default: a press on one of my placed objects and a
// drag carries it from where it was grabbed, selected before or not, and the camera stays; the same drag from the object's
// pin does the same; a press let go without a drag only selects; a drag from empty ground pans. Its numbers are read from
// the app after it settles. It seeds one proposal under a voter of its own and deletes it in a `finally`. Run it under the lock:
//   lockf -k -t 1200 /tmp/exit12n-headless.lock node check-it-works/96-drag-to-move.mjs --url … --api …
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const shots = opt("--shots", "shots/96-drag-to-move");
mkdirSync(shots, { recursive: true });
const base = new URL(opt("--url", "http://localhost:5173/"));
let api = opt("--api", null);
if (/:5112\b/.test(api ?? base.toString()) && !args.includes("--allow-shared")) { console.error("Refusing the shared API (:5112): pass --api to your own, or --allow-shared"); process.exit(2); }
const t0 = Date.now();
const log = (m) => console.log(`[${Math.round((Date.now() - t0) / 1000)} s] ${m}`);
setTimeout(() => { console.log("watchdog: 14 minutes, stopping"); process.exit(3); }, 14 * 60_000).unref();
const gl = opt("--gl", "swiftshader");
const glArgs = gl === "swiftshader" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [`--use-angle=${gl}`, "--enable-gpu"];
const browser = await chromium.launch({ headless: true, args: [...glArgs, "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
const verdicts = new Map();
const say = (name, ok, pass, fail = "") => { verdicts.set(name, ok); console.log(ok ? `${name}: PASS (${pass})` : `${name}: FAIL${fail ? ` (${fail})` : ""}`); };
const firstLine = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 300);
async function step(name, fn) { try { return await fn(); } catch (e) { say(name, false, "", `stopped: ${firstLine(e)}`); return null; } }
const owned = [];
let context, page;

try {
  context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  page = await context.newPage();
  await page.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } });
  await page.addInitScript(() => { new MutationObserver(() => document.getElementById("prompt-not-now")?.click()).observe(document, { childList: true, subtree: true }); });
  page.on("request", (r) => { const m = /^(.*)\/submissions(\?|$)/.exec(r.url()); if (m && !api) api = m[1]; });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon") && !m.text().includes("ERR_CONNECTION_RESET")) errors.push(`console: ${m.text().slice(0, 300)}`); });
  log("opening the page");
  await page.goto(base.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => window.exit12n?.state?.phase === "ready" && !!window.exit12n.visits, null, { timeout: 240_000 });
  log("ready");
  await page.waitForTimeout(3000);

  const settle = async () => { await page.waitForFunction(() => !window.exit12n.rig.moving, null, { timeout: 20_000 }).catch(() => undefined); await page.waitForTimeout(500); };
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
  });
  const first = await page.evaluate(() => ({ ...window.exit12n.rig.target }));
  const reset = async () => { await page.evaluate((f) => { const e = window.exit12n; e.rig.goTo({ ...f, distance: 100 }, false); }, first); await settle(); };

  const seed = await page.evaluate(async () => {
    const e = window.exit12n;
    const { x, y } = e.rig.pose;
    const { lat, lon } = e.grid.local.toLatLon(x, y);
    await e.tools.setStyle({ typeId: "create-your-own", widthM: 10, shape: "square" });
    const s = await e.tools.placeDot({ lat, lon });
    e.tools.setMode("select");
    e.tools.select(null);
    return { id: s.id };
  });
  owned.push(seed);
  await page.waitForFunction((id) => window.exit12n.tools.visible().some((s) => s.id === id), seed.id, { timeout: 15_000 });
  await page.evaluate(() => window.exit12n.tools.modelsSettled());
  await reset();
  await page.waitForTimeout(800);

  const coords = () => page.evaluate((id) => { const s = window.exit12n.tools.submissions().find((d) => d.id === id); return s ? [s.coords[0][0], s.coords[0][1]] : null; }, seed.id);
  const camera = () => page.evaluate(() => ({ ...window.exit12n.rig.target }));
  const selected = () => page.evaluate(() => window.exit12n.state.selectedSubmissionId ?? null);
  const camShift = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const spotOf = async () => { const c = await coords(); return page.evaluate(([x, y]) => window.exit12n.screenOf(x, y), c); };
  const pinOf = () => page.evaluate((id) => { const p = window.exit12n.tools.pinned().find((q) => q.id === id || q.ids.includes(id)); return p ? { x: p.headX, y: p.headY, ids: p.ids.length } : null; }, seed.id);
  /** A mouse drag: down at a, eight moves, up at b. */
  async function drag(a, b, n = 8) {
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    for (let i = 1; i <= n; i++) { await page.mouse.move(a.x + ((b.x - a.x) * i) / n, a.y + ((b.y - a.y) * i) / n); await page.waitForTimeout(30); }
    await page.mouse.up();
    await settle();
  }
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const what = (name, c0, c1, cam0, cam1, sel, from, to) => JSON.stringify({ name, c0, c1, cam0, cam1, sel, from, to });

  // ── a drag from the body of the proposal, nothing selected ──
  await step("Body drag", async () => {
    const s0 = await spotOf(), c0 = await coords(), cam0 = await camera();
    const from = { x: s0.x + 5, y: s0.y + 4 }, to = { x: s0.x + 105, y: s0.y + 64 };
    const g0 = await page.evaluate(([x, y]) => window.__localAt(x, y), [from.x, from.y]);
    const under = await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? `${e.tagName}.${e.className}` : null; }, [from.x, from.y]);
    await drag(from, to);
    const c1 = await coords(), cam1 = await camera(), sel = await selected();
    const g1 = await page.evaluate(([x, y]) => window.__localAt(x, y), [to.x, to.y]);
    const moved = dist(c1, c0), want = dist(g1, g0), off = Math.hypot((c1[0] - c0[0]) - (g1[0] - g0[0]), (c1[1] - c0[1]) - (g1[1] - g0[1]));
    say("Body drag", sel === seed.id && moved > 1 && off < Math.max(1, want * 0.1) && camShift(cam0, cam1) < 0.01, `an unselected proposal dragged from its body: selected, moved ${moved.toFixed(2)} m (the mouse's ground ${want.toFixed(2)} m, ${off.toFixed(2)} m off), camera ${camShift(cam0, cam1).toFixed(3)} m`, `${what("body", c0, c1, cam0, cam1, sel, from, to)} under ${under}`);
    await shotNow("1-body-drag");
  });

  // ── a drag from the body again, now selected ──
  await step("Selected body drag", async () => {
    await reset();
    const s0 = await spotOf(), c0 = await coords(), cam0 = await camera();
    const from = { x: s0.x - 4, y: s0.y + 3 }, to = { x: s0.x + 60, y: s0.y - 50 };
    await drag(from, to);
    const c1 = await coords(), cam1 = await camera(), sel = await selected();
    say("Selected body drag", sel === seed.id && dist(c1, c0) > 1 && camShift(cam0, cam1) < 0.01, `the selected proposal dragged: moved ${dist(c1, c0).toFixed(2)} m, camera ${camShift(cam0, cam1).toFixed(3)} m`, what("selected", c0, c1, cam0, cam1, sel, from, to));
  });

  // ── its pin ──
  await step("Pin drag", async () => {
    await page.evaluate(() => window.exit12n.tools.select(null));
    await reset();
    await page.waitForTimeout(600);
    const pin = await pinOf();
    if (!pin) throw new Error("no pin of the proposal is shown");
    const c0 = await coords(), cam0 = await camera();
    const from = { x: pin.x, y: pin.y }, to = { x: pin.x - 90, y: pin.y + 50 };
    const under = await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? `${e.tagName}.${e.className}` : null; }, [from.x, from.y]);
    await drag(from, to);
    const c1 = await coords(), cam1 = await camera(), sel = await selected();
    say("Pin drag", sel === seed.id && dist(c1, c0) > 1 && camShift(cam0, cam1) < 0.01, `a drag from the pin: selected, moved ${dist(c1, c0).toFixed(2)} m, camera ${camShift(cam0, cam1).toFixed(3)} m`, `${what("pin", c0, c1, cam0, cam1, sel, from, to)} under ${under} pin ${JSON.stringify(pin)}`);
    await shotNow("2-pin-drag");
  });

  // ── a click (no drag) on the body and on the pin only selects ──
  await step("Click", async () => {
    await page.evaluate(() => window.exit12n.tools.select(null));
    await reset();
    const s0 = await spotOf(), c0 = await coords();
    await page.mouse.move(s0.x + 3, s0.y + 2); await page.mouse.down(); await page.mouse.up();
    await page.waitForTimeout(800);
    const bodySel = await selected(), c1 = await coords();
    await page.evaluate(() => window.exit12n.tools.select(null));
    await reset();
    const pin = await pinOf();
    if (!pin) throw new Error("no pin of the proposal is shown");
    await page.mouse.move(pin.x, pin.y); await page.mouse.down(); await page.mouse.up();
    await page.waitForTimeout(800);
    const pinSel = await selected(), c2 = await coords();
    say("Click", bodySel === seed.id && pinSel === seed.id && dist(c0, c1) < 0.01 && dist(c0, c2) < 0.01, "a click on the body and a click on the pin each select it and move nothing", JSON.stringify({ bodySel, pinSel, c0, c1, c2 }));
  });

  // ── empty ground pans, with the proposal selected ──
  await step("Empty ground pans", async () => {
    await reset();
    const s0 = await spotOf(), c0 = await coords(), cam0 = await camera();
    const from = { x: s0.x + 380, y: s0.y + 150 };
    await drag(from, { x: from.x + 60, y: from.y + 20 });
    const c1 = await coords(), cam1 = await camera();
    say("Empty ground pans", camShift(cam0, cam1) > 1 && dist(c0, c1) < 0.01, `a drag from empty ground moved the camera ${camShift(cam0, cam1).toFixed(2)} m and the proposal ${dist(c0, c1).toFixed(3)} m`, what("empty", c0, c1, cam0, cam1, null, from, null));
  });
  async function shotNow(name) { await page.screenshot({ path: `${shots}/${name}.png`, timeout: 60_000 }).catch(() => undefined); }
} catch (e) {
  say("Run", false, "", firstLine(e));
} finally {
  for (const s of owned) await page?.evaluate((id) => window.exit12n.tools.select(id).then?.(() => 0), s.id).catch(() => undefined);
  for (const s of owned) await page?.evaluate(async (id) => { const t = window.exit12n.tools; t.select(id); await t.removeSelected(); }, s.id).catch((e) => console.log(`cleanup: ${firstLine(e)}`));
  await browser.close().catch(() => undefined);
}
say("No page errors", errors.length === 0, "no page or console errors", errors.slice(0, 3).join(" | "));
log(`${[...verdicts.values()].filter(Boolean).length} of ${verdicts.size} passed`);
process.exit([...verdicts.values()].every(Boolean) ? 0 : 1);
