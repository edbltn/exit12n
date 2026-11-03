// node check-it-works/26-feel-the-load.mjs --url https://sphericalharmonics.org/exit12n-staging/ [--seconds 60] [--clicks 10] [--label 100-agents]
//   [--json out.json] [--shot out.png] [--api URL] [--gl metal|swiftshader] [--allow-shared]
// One participant's page while others load the live stack (65-load-the-live-stack.py, or 60's agents): one headless
// Chromium page (software WebGL) looks at where the agents circle, then for --seconds records the interval between
// animation frames (the main thread's jank: p50, p95, max), the app's own frames and their CPU time, long tasks, the
// ghosts it draws and the live messages it hears, and its own GET /submissions timings (Resource Timing). Then
// --clicks times: it clicks its own bench (placed for the probe, deleted in a finally) and times pointer down to that
// bench selected and the next frame drawn. Pass: frame interval p95 under 50 ms and click p95 under 300 ms.
// It renders on the machine's GPU where headless Chromium can (--gl metal, the default on macOS: still headless, and frame
// times a participant's laptop would recognise); --gl swiftshader is the software renderer the other checks use, which is
// vertex-bound and seconds a frame on a busy machine, so its numbers only compare a step with its own baseline.
// Run it under the machine-wide headless lock: lockf -k -t 1200 /tmp/exit12n-headless.lock node check-it-works/26-feel-the-load.mjs ...
// Refuses production, and the shared local stack (API :5112, or the Vite on :5173 that proxies to it) unless --allow-shared.
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const url = new URL(opt("--url", "https://sphericalharmonics.org/exit12n-staging/"));
const seconds = Number(opt("--seconds", "60")), clicks = Number(opt("--clicks", "10"));
const label = opt("--label", "load"), jsonOut = opt("--json", null), shot = opt("--shot", null);
const FRAME_P95_MS = 50, CLICK_P95_MS = 300;
// where 60-simulate-the-neighbours.py's agents circle (its default centre's three lanes), and the probe's bench 22 m clear of
// every circle they may use (their drawings land on their circles: one on the bench would make a click open the pick list)
const LOOK = { x: -293, y: -461, distance: 140 }, BENCH = { x: -285, y: -440 };
const t0 = Date.now();
const lines = [];
const verdict = (name, ok, detail) => { lines.push(ok); console.log(`${name}: ${ok ? "PASS" : "FAIL"} (${detail})`); };
const pct = (xs, p) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return +s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))].toFixed(1); };

if (url.hostname === "sphericalharmonics.org" && /^\/exit12n\/?$/.test(url.pathname)) { console.log("Feel the load: REFUSED (that is production's page: staging or a local stack only)"); process.exit(2); }
const gl = opt("--gl", process.platform === "darwin" ? "metal" : "swiftshader");
const glArgs = gl === "swiftshader" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [`--use-angle=${gl}`, "--enable-gpu"];
const browser = await chromium.launch({ headless: true, args: [...glArgs, "--ignore-gpu-blocklist", "--enable-webgl"] });
let code = 1, api = opt("--api", null), me = null, benchId = null;
const out = { label, url: url.toString(), seconds, at: new Date().toISOString() };
try {
  const ctx = await browser.newContext({ viewport: { width: 960, height: 640 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon")) errors.push(`console: ${m.text().slice(0, 200)}`); });
  page.on("request", (r) => { const m = /^(.*)\/submissions(\?|$)/.exec(r.url()); if (m && !api) api = m[1]; });
  await page.addInitScript(() => { try { localStorage.setItem("exit12n.name", "Load probe"); } catch { /* storage off */ } });
  await page.goto(url.toString(), { waitUntil: "load" });
  await page.waitForFunction(() => !!window.exit12n?.tools && window.exit12n.state.terrainLoaded, null, { timeout: 180_000 });
  for (let i = 0; i < 60 && !api; i++) await page.waitForTimeout(500); // its first read may come late on a loaded API
  if (!api || /exit12n-api-(?!staging-)/.test(new URL(api).hostname)) throw new Error(`refusing: the page's API is ${api ?? "unknown"} (production, or none seen)`);
  if ((new URL(api).port === "5112" || url.port === "5173") && !args.includes("--allow-shared")) throw new Error(`refusing the shared stack (${url.host}, API ${api}): pass your own --url, or --allow-shared`);
  const skip = page.locator("#name-skip");
  if (await skip.waitFor({ state: "visible", timeout: 5_000 }).then(() => true, () => false)) await skip.click();
  await page.waitForFunction(() => window.exit12n?.live?.connected === true, null, { timeout: 20_000 }).catch(() => {});
  me = await page.evaluate(() => localStorage.getItem("exit12n.deviceId"));
  out.renderer = await page.evaluate(() => { const g = document.createElement("canvas").getContext("webgl2"); const e = g?.getExtension("WEBGL_debug_renderer_info"); return g ? (e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER)) : "no WebGL2"; });
  // look where the agents circle, and put down the probe's own bench to click
  benchId = await page.evaluate(async ({ LOOK, BENCH }) => {
    const { rig, grid, requestRender, tools } = window.exit12n;
    rig.goTo({ x: LOOK.x, y: LOOK.y, headingDeg: rig.pose.headingDeg, distance: LOOK.distance }, false); requestRender();
    tools.select(null); tools.setMode("place"); await tools.setStyle({ typeId: "add-bench" });
    const s = await tools.placeDot(grid.local.toLatLon(BENCH.x, BENCH.y));
    tools.setMode("select"); tools.select(null); requestRender();
    return s.id;
  }, { LOOK, BENCH });
  // warm up: the models loaded, then frames steady (the first draws at a new view build the terrain's tiles, seconds each in
  // software WebGL); the window starts once three frames in a row took under 100 ms of CPU, or after 120 s regardless
  const warm = Date.now();
  out.warmed = await page.evaluate(async () => {
    const { tools, frameStats, requestRender } = window.exit12n;
    await Promise.race([tools.modelsSettled(), new Promise((r) => setTimeout(r, 60_000))]);
    const until = performance.now() + 60_000;
    let quick = 0;
    while (quick < 3 && performance.now() < until) {
      const n = frameStats.frames; requestRender();
      await new Promise((r) => { const w = () => (frameStats.frames > n ? r() : requestAnimationFrame(w)); requestAnimationFrame(w); });
      quick = frameStats.cpuMs < 100 ? quick + 1 : 0;
    }
    return quick >= 3;
  });
  out.warmS = +((Date.now() - warm) / 1000).toFixed(1);

  // the window: frame intervals, app frames and their CPU, long tasks, ghosts drawn, messages heard, the page's own reads
  const w = await page.evaluate(async (seconds) => {
    const { frameStats, live } = window.exit12n;
    const gaps = [], cpu = [], ghosts = [], longs = [];
    // the page has filled the default 250-entry buffer with its tiles long before: make room for the window's reads
    performance.setResourceTimingBufferSize(100_000); performance.clearResourceTimings();
    const obs = new PerformanceObserver((l) => { for (const e of l.getEntries()) longs.push(e.duration); });
    try { obs.observe({ type: "longtask", buffered: false }); } catch { /* no long-task timing */ }
    const f0 = frameStats.frames, r0 = live.received, b0 = live.bytesReceived, start = performance.now();
    let last = start, lastFrames = f0;
    const sampler = setInterval(() => ghosts.push(live.ghosts), 500);
    await new Promise((done) => {
      const step = (t) => {
        gaps.push(t - last); last = t;
        if (frameStats.frames > lastFrames) { lastFrames = frameStats.frames; cpu.push(frameStats.cpuMs); }
        if (t - start < seconds * 1000) requestAnimationFrame(step); else done();
      };
      requestAnimationFrame(step);
    });
    obs.disconnect(); clearInterval(sampler);
    const el = (performance.now() - start) / 1000;
    const reads = performance.getEntriesByType("resource").filter((e) => /\/submissions(\?|$)/.test(e.name) && e.startTime >= start).map((e) => e.duration);
    return { gaps: gaps.slice(1), cpu, ghosts, longs, appFrames: frameStats.frames - f0, heardPerS: (live.received - r0) / el, kbPerS: (live.bytesReceived - b0) / 1024 / el, reads, elapsed: el };
  }, seconds);
  out.frame = { p50: pct(w.gaps, 50), p95: pct(w.gaps, 95), max: pct(w.gaps, 100), n: w.gaps.length };
  out.appFrames = { n: w.appFrames, perS: +(w.appFrames / w.elapsed).toFixed(1), cpuP50: pct(w.cpu, 50), cpuP95: pct(w.cpu, 95) };
  out.longTasks = { n: w.longs.length, totalMs: Math.round(w.longs.reduce((a, b) => a + b, 0)), max: pct(w.longs, 100) };
  out.ghosts = { median: pct(w.ghosts, 50), max: pct(w.ghosts, 100) };
  out.live = { heardPerS: +w.heardPerS.toFixed(1), kbPerS: +w.kbPerS.toFixed(1) };
  out.reads = { n: w.reads.length, p50: pct(w.reads, 50), p95: pct(w.reads, 95), max: pct(w.reads, 100) };
  // evidence only: a loaded machine's software WebGL can take long to give a screenshot, and that is no verdict
  if (shot) { mkdirSync(dirname(shot), { recursive: true }); await page.screenshot({ path: shot, timeout: 60_000 }).catch((e) => console.log(`no screenshot (${String(e.message).split("\n")[0]})`)); }

  // the clicks: pointer down on the bench → it selected → the next frame drawn
  const rtts = [], sels = [], misses = [];
  for (let k = 0; k < clicks; k++) {
    const at = await page.evaluate(({ id, BENCH }) => {
      const x = window.exit12n; x.tools.select(null); x.requestRender();
      const c = { down: 0, sel: 0, frame: 0 };
      window.__click = c;
      addEventListener("pointerdown", () => { if (!c.down) c.down = performance.now(); }, { capture: true, once: true });
      const watch = (t) => {
        if (c.down && !c.sel && x.tools.selected()?.id === id) c.sel = t;
        else if (c.sel && !c.frame) { c.frame = performance.now(); return; }
        if (performance.now() - (c.down || performance.now()) < 5000) requestAnimationFrame(watch);
      };
      requestAnimationFrame(watch);
      return x.screenOf(BENCH.x, BENCH.y);
    }, { id: benchId, BENCH });
    await page.waitForTimeout(1200); // apart enough that two clicks on one spot are never read as a double click
    await page.mouse.click(at.x, at.y);
    const ok = await page.waitForFunction(() => window.__click.frame > 0, null, { timeout: 5_000 }).then(() => true, () => false);
    const c = await page.evaluate(() => window.__click);
    if (ok) { rtts.push(c.frame - c.down); sels.push(c.sel - c.down); } else misses.push(c.down ? `not selected within 5 s (selected: ${await page.evaluate(() => window.exit12n.tools.selected()?.id ?? "nothing")})` : "no pointerdown");
  }
  out.click = { p50: pct(rtts, 50), p95: pct(rtts, 95), max: pct(rtts, 100), n: rtts.length, selectedP95: pct(sels, 95), misses };
  out.errors = errors;

  console.log(`Feel the load [${label}] on ${out.renderer}: warmed up in ${out.warmS} s${out.warmed ? "" : " (frames never steadied)"}; ${w.elapsed.toFixed(0)} s on ${url.host}${url.pathname}, ${out.ghosts.median} ghosts drawn (max ${out.ghosts.max}), ${out.live.heardPerS} live messages/s (${out.live.kbPerS} kB/s)`);
  console.log(`  app frames ${out.appFrames.perS}/s, CPU per frame p50 ${out.appFrames.cpuP50} ms p95 ${out.appFrames.cpuP95} ms; long tasks ${out.longTasks.n} (${out.longTasks.totalMs} ms, longest ${out.longTasks.max} ms)`);
  console.log(`  the page's own GET /submissions: ${out.reads.n}, p50 ${out.reads.p50} ms, p95 ${out.reads.p95} ms, max ${out.reads.max} ms`);
  verdict("Frames", out.frame.p95 !== null && out.frame.p95 < FRAME_P95_MS, `frame interval p50 ${out.frame.p50} ms, p95 ${out.frame.p95} ms, max ${out.frame.max} ms over ${out.frame.n} frames (p95 under ${FRAME_P95_MS})`);
  verdict("Click", rtts.length === clicks && out.click.p95 < CLICK_P95_MS, `pointer down → selected → frame drawn p50 ${out.click.p50} ms, p95 ${out.click.p95} ms, max ${out.click.max} ms over ${rtts.length} of ${clicks} clicks (to selected alone p95 ${out.click.selectedP95} ms)${misses.length ? `; missed: ${misses.join(", ")}` : ""} (p95 under ${CLICK_P95_MS})`);
  if (errors.length) console.log("page errors:\n  " + errors.slice(0, 10).join("\n  "));
  code = lines.every(Boolean) ? 0 : 1;
} catch (e) {
  out.failure = String(e?.message ?? e).split("\n")[0];
  console.log(`Feel the load: FAIL (${out.failure})`);
} finally {
  if (benchId && api && me) {
    const status = await fetch(`${api}/submissions/${benchId}`, { method: "DELETE", headers: { "X-Voter-Id": me } }).then((r) => r.status, () => 0);
    out.benchDeleted = status;
    console.log(`the probe's bench ${benchId}: delete answered ${status}`);
    if (status !== 204 && status !== 404) code = 1;
  }
  await browser.close();
  out.code = code;
  if (jsonOut) { mkdirSync(dirname(jsonOut), { recursive: true }); writeFileSync(jsonOut, JSON.stringify(out, null, 1)); }
  console.log(`took ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
process.exit(code);
