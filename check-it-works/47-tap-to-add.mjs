// node check-it-works/47-tap-to-add.mjs [--url http://localhost:5173/] [--api <the votes API>] [--shots dir] [--phone] [--gl swiftshader|metal]
// Eric's item 6 of 2026-11-23: "a plain tap/click opens the Add menu in place, with the keyboard open for search; choosing
// an option places it right there (flip the add flow). For paths: after the tap, prompt "click to place the second
// waypoint", then place the path." On a desk (1280 x 800, a mouse) or, with --phone, a phone (390 x 844, touch, dpr 1):
// a tap on empty ground opens Add there with its search focused (and still focused once the browser's own mouse events
// for the tap have passed); typing and choosing a bench puts it where the tap was; a tap, a path chosen, the prompt, a
// second tap: the path between the two; Escape (or Cancel on a phone) leaves without placing; a tap while something is
// selected only deselects; a drag pans and opens nothing; the bar's Add still opens under its button. An area whose menu
// has no paths (Riverside) skips the path's steps. It deletes what it placed in a `finally`. Run it under the lock:
//   lockf -k -t 1200 /tmp/exit12n-headless.lock node check-it-works/47-tap-to-add.mjs --url … --api …
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const phone = args.includes("--phone");
const shots = opt("--shots", "shots/47-tap-to-add");
const tag = opt("--tag", phone ? "phone" : "desk");
mkdirSync(shots, { recursive: true });
const base = new URL(opt("--url", "http://localhost:5173/"));
let api = opt("--api", null);
if (/:5112\b/.test(api ?? base.toString()) && !args.includes("--allow-shared")) { console.error("Refusing the shared API (:5112): pass --api to your own, or --allow-shared"); process.exit(2); }
const t0 = Date.now();
const log = (m) => console.log(`[${Math.round((Date.now() - t0) / 1000)} s] ${m}`);
setTimeout(() => { console.log("watchdog: 9 minutes, stopping"); process.exit(3); }, 9 * 60_000).unref();
const gl = opt("--gl", "swiftshader");
const glArgs = gl === "swiftshader" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [`--use-angle=${gl}`, "--enable-gpu"];
log(`starting (${tag})`);
const browser = await chromium.launch({ headless: true, ...(process.env.CHECK_CHROME ? { executablePath: process.env.CHECK_CHROME } : {}), args: [...glArgs, "--ignore-gpu-blocklist", "--enable-webgl"] });
const errors = [];
const verdicts = new Map();
const say = (name, ok, pass, fail = "") => { verdicts.set(name, ok); console.log(ok ? `${name}: PASS (${pass})` : `${name}: FAIL${fail ? ` (${fail})` : ""}`); };
const firstLine = (e) => String(e?.message ?? e).split("\n")[0].slice(0, 300);
async function step(name, fn) { try { return await fn(); } catch (e) { say(name, false, "", `stopped: ${firstLine(e)}`); return null; } }
const placed = [];
let context, page, cdp;

try {
  context = await browser.newContext(phone
    ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true }
    : { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  page = await context.newPage();
  cdp = phone ? await context.newCDPSession(page) : null;
  await page.addInitScript(() => { try { localStorage.setItem("exit12n.name.asked", "1"); } catch { /* storage off */ } });
  await page.addInitScript(() => { new MutationObserver(() => document.getElementById("prompt-not-now")?.click()).observe(document, { childList: true, subtree: true }); });
  // where the tap's grey kite came and went (a failed "Tap opens Add" says whether it was never drawn or taken away)
  await page.addInitScript(() => { window.__spotLog = []; new MutationObserver((ms) => { for (const m of ms) { for (const n of m.addedNodes) if (n.classList?.contains("tap-spot")) window.__spotLog.push(`+${Math.round(performance.now())}`); for (const n of m.removedNodes) if (n.classList?.contains("tap-spot")) window.__spotLog.push(`-${Math.round(performance.now())}`); } }).observe(document, { childList: true, subtree: true }); });
  page.on("request", (r) => { const m = /^(.*)\/submissions(\?|$)/.exec(r.url()); if (m && !api) api = m[1]; });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon") && !m.text().includes("ERR_CONNECTION_RESET")) errors.push(`console: ${m.text().slice(0, 300)}`); });
  log("opening the page");
  await page.goto(base.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => window.exit12n?.state?.phase === "ready" && !!window.exit12n.visits && !!window.exit12n.tools, null, { timeout: 240_000 });
  log("ready");
  await page.evaluate(() => { window.__said = []; window.exit12n.app.on("status", (s) => window.__said.push(s.text.slice(0, 100))); });
  await page.waitForTimeout(2500);
  const shot = async (name) => { await page.screenshot({ path: `${shots}/${tag}-${name}.png` }); };
  const settle = async () => { await page.waitForFunction(() => !window.exit12n.rig.moving, null, { timeout: 20_000 }).catch(() => undefined); await page.waitForTimeout(400); };
  await page.evaluate(() => {
    const e = window.exit12n;
    window.__localAt = (sx, sy) => {
      let [x, y] = [e.rig.pose.x, e.rig.pose.y];
      for (let k = 0; k < 14; k++) {
        const s = e.screenOf(x, y), a = e.screenOf(x + 5, y), b = e.screenOf(x, y + 5);
        const j11 = (a.x - s.x) / 5, j21 = (a.y - s.y) / 5, j12 = (b.x - s.x) / 5, j22 = (b.y - s.y) / 5, det = j11 * j22 - j12 * j21;
        if (Math.abs(det) < 1e-9) break;
        const ex = sx - s.x, ey = sy - s.y;
        x += (j22 * ex - j12 * ey) / det; y += (-j21 * ex + j11 * ey) / det;
      }
      return [x, y];
    };
  });
  // a closer view, so a tap's metre is a few pixels
  // the crowns off (a tap on a tree selects the tree, by design, and a phone's narrow view of the park is mostly crowns)
  await page.evaluate((ph) => { const e = window.exit12n; e.app.setLayer("trees", false); e.rig.goTo({ ...e.rig.target, distance: 90 }, false); }, phone);
  await settle();

  const tap = async (x, y) => { if (phone) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y); };
  /** A drag on the map: the mouse's, or one finger's through CDP. */
  async function drag(a, b, n = 10) {
    if (!phone) {
      await page.mouse.move(a.x, a.y); await page.mouse.down();
      for (let i = 1; i <= n; i++) { await page.mouse.move(a.x + ((b.x - a.x) * i) / n, a.y + ((b.y - a.y) * i) / n); await page.waitForTimeout(25); }
      await page.mouse.up();
    } else {
      const pt = (q) => [{ x: q.x, y: q.y, id: 0, radiusX: 9, radiusY: 9, force: 1 }];
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: pt(a) });
      for (let i = 1; i <= n; i++) { await page.waitForTimeout(16); await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: pt({ x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n }) }); }
      await page.waitForTimeout(16);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    }
    await settle();
  }
  const state = () => page.evaluate(() => {
    const e = window.exit12n, a = document.activeElement, plate = document.getElementById("presets"), r = plate && !plate.hidden ? plate.getBoundingClientRect() : null;
    return { menu: e.state.menu ?? null, mode: e.tools.mode(), focus: a ? (a.id || a.tagName) : null, plate: r ? { left: Math.round(r.left), top: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) } : null,
      atPoint: !!plate?.hasAttribute("data-at-point"), spot: !!document.querySelector(".tap-spot"), prompt: document.getElementById("prompt-words")?.textContent ?? null,
      selected: e.tools.selectedIds(), count: e.tools.submissions().length, spotLog: (window.__spotLog ?? []).slice(-6).join(" "), status: (window.__said ?? []).slice(-3).join(" | ") };
  });
  const clear = async () => {
    await page.evaluate(() => { const e = window.exit12n; e.state.menu && e.tools.select(null); e.tools.setMode("select"); e.tools.select(null); e.tools.selectThing(null); });
    await page.keyboard.press("Escape").catch(() => undefined);
    await page.waitForTimeout(200);
  };
  /** Screen spots over open ground in the drawable area, none near a drawing or a thing already there, in the part of the
   *  screen the menus leave open. */
  const emptySpots = () => page.evaluate(([w, h, ph]) => {
    const e = window.exit12n, out = [];
    const subs = e.tools.visible();
    const [x0, x1, y0, y1] = ph ? [30, w - 30, 140, 640] : [260, w - 380, 230, h - 200];
    for (let sy = y0; sy <= y1; sy += 30) for (let sx = x0; sx <= x1; sx += 30) {
      const [x, y] = window.__localAt(sx, sy);
      if (!e.region.contains(x, y) || e.tools.thingAt(x, y)) continue;
      let near = false;
      for (const dx of [-3, 0, 3]) for (const dy of [-3, 0, 3]) if (e.tools.thingAt(x + dx, y + dy)) near = true;
      if (near || subs.some((s) => s.coords.some((c) => Math.hypot(c[0] - x, c[1] - y) < 8))) continue;
      out.push({ sx, sy, x, y });
    }
    return out;
  }, [phone ? 390 : 1280, phone ? 844 : 800, phone]);
  /** Tap spots until one opens Add (a crown or a walk path takes some taps): the spot, or null. */
  async function tapOpen(not = null) {
    const spots = (await emptySpots()).filter((s) => !not || Math.hypot(s.sx - not.sx, s.sy - not.sy) > 90);
    for (const s of spots.slice(0, 12)) {
      await tap(s.sx, s.sy);
      await page.waitForTimeout(700); // the browser's own mouse events for a finger's tap come after it: the focus must outlast them
      const st = await state();
      if (st.menu === "presets") return { ...s, st };
      await clear();
    }
    return null;
  }
  log(`${(await emptySpots()).length} open spots on the screen`);
  await shot("0-start");

  // ── a tap on empty ground opens Add there, its search focused ──
  const first = await step("Tap opens Add", async () => {
    const s = await tapOpen();
    if (!s) throw new Error("no tap opened the Add menu");
    // the kite is drawn in the next frame, which software rendering (swiftshader) can take a few hundred ms to finish
    await page.waitForSelector(".tap-spot", { state: "attached", timeout: 4000 }).catch(() => undefined);
    const st = { ...s.st, spot: (await state()).spot };
    // beside the point: right of it or, when that runs off the screen, left of it; below it or above it (65's placeAtAPoint)
    const p = st.plate, close = (a, b) => Math.abs(a - b) <= 2;
    const near = phone ? true : !!p && (close(p.left, s.sx + 8) || close(p.left + p.w, s.sx - 8)) && (close(p.top, s.sy + 8) || close(p.top + p.h, s.sy - 8) || p.top <= s.sy);
    await shot("1-tap-opens-add");
    say("Tap opens Add", st.focus === "preset-search" && st.atPoint && st.spot && near,
      `tapped (${s.sx}, ${s.sy}): the menu is open${phone ? " as the sheet" : ` beside the point, at (${st.plate.left}, ${st.plate.top})`}, the search has the focus 700 ms on, a grey kite on the spot`, JSON.stringify({ tapped: [s.sx, s.sy], ...st }));
    return s;
  });

  // ── type, choose a bench: it stands where the tap was ──
  await step("Bench where tapped", async () => {
    if (!first) throw new Error("no menu open");
    await page.keyboard.type("bench", { delay: 40 });
    await page.waitForTimeout(300);
    const row = await page.evaluate(() => { const r = [...document.querySelectorAll("#preset-list .row.type:not(.suggest)")].find((q) => /bench/i.test(q.textContent ?? "")); if (!r) return null; const b = r.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, type: r.dataset.type, label: r.querySelector(".name")?.textContent?.trim() }; });
    if (!row) throw new Error("no bench row in the search");
    await shot("2-typed-bench");
    const before = (await state()).count;
    await tap(row.x, row.y);
    await page.waitForFunction((n) => window.exit12n.tools.submissions().length > n, before, { timeout: 15_000 });
    await page.waitForTimeout(800);
    const s = await page.evaluate(() => { const e = window.exit12n, sel = e.tools.selected(); return sel ? { id: sel.id, typeId: sel.typeId, at: sel.coords[0], kind: sel.kind } : null; });
    if (s) placed.push(s.id);
    const off = s ? Math.hypot(s.at[0] - first.x, s.at[1] - first.y) : NaN;
    const st = await state();
    await shot("3-bench-placed");
    say("Bench where tapped", !!s && s.kind === "point" && s.typeId === row.type && off < 0.6 && st.menu === null && st.mode === "select" && !st.spot,
      `chose "${row.label}" (${row.type}): it stands ${off.toFixed(2)} m from the tapped point, selected, the menu shut, the tool back in Select`, JSON.stringify({ s, row, st, off }));
  });

  // ── a tap while it is selected only deselects ──
  await step("Tap deselects first", async () => {
    const spots = await emptySpots();
    // on a phone the status line hangs under the bar and the selection's card covers the foot: the tap goes between them
    const s = spots.find((q) => (!first || Math.hypot(q.sx - first.sx, q.sy - first.sy) > 120) && (!phone || (q.sy >= 160 && q.sy <= 620)));
    if (!s) throw new Error("no open spot");
    const was = await state();
    await tap(s.sx, s.sy);
    await page.waitForTimeout(600);
    const st = await state();
    say("Tap deselects first", was.selected.length === 1 && st.selected.length === 0 && st.menu === null, "with the bench selected, a tap on open ground deselected it and opened nothing", JSON.stringify({ was: was.selected, st }));
  });

  // ── a drag pans and opens nothing ──
  await step("Drag pans", async () => {
    await clear();
    const spots = await emptySpots();
    const s = spots[Math.floor(spots.length / 2)];
    if (!s) throw new Error("no open spot");
    const cam0 = await page.evaluate(() => ({ ...window.exit12n.rig.target }));
    await drag({ x: s.sx, y: s.sy }, { x: s.sx + (phone ? 70 : 140), y: s.sy + 40 });
    const cam1 = await page.evaluate(() => ({ ...window.exit12n.rig.target }));
    const st = await state();
    const moved = Math.hypot(cam1.x - cam0.x, cam1.y - cam0.y);
    await shot("4-drag-panned");
    say("Drag pans", moved > 1 && st.menu === null && !st.spot, `the camera moved ${moved.toFixed(1)} m and no menu opened`, JSON.stringify({ moved, st }));
  });

  // ── a path: tap, choose a path, the prompt, a second tap ──
  /** Type words until a path's row shows (its path icon), and give its centre (null in an area without paths). */
  const pathRow = async () => {
    for (const w of ["lane", "path", "walk", "bike"]) {
      await page.fill("#preset-search", w);
      await page.waitForTimeout(250);
      const r = await page.evaluate(() => { const q = [...document.querySelectorAll("#preset-list .row.type:not(.suggest)")].find((x) => x.querySelector('.kind-icon[data-kind="line"]')); if (!q) return null; const b = q.getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2, type: q.dataset.type, label: q.querySelector(".name")?.firstChild?.textContent?.trim() }; });
      if (r) return r;
    }
    return null;
  };
  // an area whose catalogue has no paths says so on its Add button (60's title: "an object to place", without "or a path")
  const hasPaths = await page.evaluate(() => /path/i.test(document.querySelector("#tool-add")?.title ?? ""));
  if (hasPaths) {
    await step("Path in two taps", async () => {
      await clear();
      const a = await tapOpen();
      if (!a) throw new Error("no tap opened the Add menu");
      const row = await pathRow();
      if (!row) throw new Error("no path type in the search");
      await tap(row.x, row.y);
      await page.waitForTimeout(600);
      const mid = await state();
      await shot("5-path-prompt");
      const want = `${phone ? "Tap" : "Click"} to place the second waypoint`;
      const spots = await emptySpots();
      const b = spots.filter((q) => Math.hypot(q.sx - a.sx, q.sy - a.sy) > 70).sort((p, q) => Math.hypot(p.sx - a.sx, p.sy - a.sy) - Math.hypot(q.sx - a.sx, q.sy - a.sy))[0];
      if (!b) throw new Error("no second open spot");
      if (!phone) { await page.mouse.move(b.sx - 20, b.sy - 10); await page.waitForTimeout(500); await page.mouse.move(b.sx, b.sy); await page.waitForTimeout(800); await shot("6-path-follows-the-cursor"); }
      const before = (await state()).count;
      await tap(b.sx, b.sy);
      await page.waitForFunction((n) => window.exit12n.tools.submissions().length > n, before, { timeout: 30_000 });
      await page.waitForTimeout(1000);
      const s = await page.evaluate(() => { const sel = window.exit12n.tools.selected(); return sel ? { id: sel.id, kind: sel.kind, typeId: sel.typeId, w: sel.waypoints } : null; });
      if (s) placed.push(s.id);
      const st = await state();
      const offA = s?.w ? Math.hypot(s.w[0][0] - a.x, s.w[0][1] - a.y) : NaN, offB = s?.w ? Math.hypot(s.w.at(-1)[0] - b.x, s.w.at(-1)[1] - b.y) : NaN;
      await shot("7-path-placed");
      say("Path in two taps", mid.prompt === want && mid.mode === "path" && !!s && s.kind === "line" && s.typeId === row.type && offA < 0.8 && offB < 0.8 && st.prompt === null && st.mode === "select",
        `"${row.label}" chosen: the strip said "${mid.prompt}"; the second ${phone ? "tap" : "click"} put the path down from ${offA.toFixed(2)} m of the first point to ${offB.toFixed(2)} m of the second, the prompt gone`, JSON.stringify({ mid, s, st, offA, offB }));
    });

    await step("Path cancelled", async () => {
      await clear();
      const a = await tapOpen();
      if (!a) throw new Error("no tap opened the Add menu");
      const row = await pathRow();
      if (!row) throw new Error("no path type in the search");
      await tap(row.x, row.y);
      await page.waitForTimeout(500);
      const before = await state();
      if (phone) { const c = await page.evaluate(() => { const b = document.getElementById("prompt-cancel")?.getBoundingClientRect(); return b ? { x: b.left + b.width / 2, y: b.top + b.height / 2 } : null; }); if (!c) throw new Error("no Cancel"); await tap(c.x, c.y); }
      else await page.keyboard.press("Escape");
      await page.waitForTimeout(500);
      const st = await state();
      say("Path cancelled", before.prompt !== null && st.prompt === null && st.mode === "select" && st.count === before.count, `${phone ? "Cancel" : "Escape"} left the path unplaced, the prompt gone, back in Select`, JSON.stringify({ before, st }));
    });
  } else console.log("no paths in this area's menu: the path's steps are skipped");

  // ── the bar's Add still opens under its button and arms a click ──
  await step("Bar's Add", async () => {
    await clear();
    const b = await page.evaluate(() => { const r = document.getElementById("tool-add")?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left, bottom: r.bottom } : null; });
    if (!b) throw new Error("no Add button");
    await tap(b.x, b.y);
    await page.waitForTimeout(500);
    const st = await state();
    await shot("8-bar-add");
    say("Bar's Add", st.menu === "presets" && !st.atPoint && !st.spot, `the bar's Add opened the menu ${phone ? "as the sheet" : `under its button (${st.plate?.left}, ${st.plate?.top})`}, not at a point`, JSON.stringify(st));
    await page.keyboard.press("Escape");
  });

  if (errors.length) console.log(`page errors:\n  ${errors.slice(0, 8).join("\n  ")}`);
} finally {
  // what this run placed goes again (my + taken back: the drawing is hidden; the scratch database is thrown away after)
  if (page) await page.evaluate(async (ids) => { for (const id of ids) { try { window.exit12n.tools.select(id); await window.exit12n.tools.withdrawSelected(); } catch { /* gone */ } } }, placed).catch(() => undefined);
  await browser.close();
}
const failed = [...verdicts].filter(([, ok]) => !ok).map(([n]) => n);
console.log(failed.length ? `FAILED: ${failed.join(", ")}` : `ALL ${verdicts.size} PASS`);
process.exit(failed.length ? 1 : 0);
