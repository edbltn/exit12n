// node check-it-works/81-show-the-map-once.mjs [--dist dist --base /riverside/ --api http://127.0.0.1:<port>/api | --url https://sphericalharmonics.org/riverside/] [--cache cold|warm|both] [--runs 1] [--keep <dir>]
// node check-it-works/81-show-the-map-once.mjs --from <a recorded run's folder>      (judge a recording, load nothing)
// Headless Chromium on this Mac's GPU (ANGLE Metal; the hex-tiled ground only runs on a real GPU), iPhone 15 profile, 4x CPU slowdown and
// 12 Mbps / 150 ms (check 78's phone profile). Run under the shared browser lock:
//   lockf -k -t 1200 /tmp/exit12n-headless.lock node check-it-works/81-show-the-map-once.mjs --dist dist --base /riverside/
// Loads the built page cold (an empty cache) or warm (everything cached) and takes a screenshot about every 100 ms from navigation, with an
// in-page log of what the ground is made of at each change. The map must show once, finished (Eric, 2026-11-16: "the initial texture is
// visible before the final one replaces it"):
//   1. at the first moment the map is visible (the scene is shown and has drawn), the ground's textures, both orthos, the streets, the
//      structures and the street names are all in;
//   2. from then on none of them changes;
//   3. the first frame with the map and the frame two seconds later differ by less than a hair (mean over the map, 0..255), so no
//      texture, level of detail or object swapped in between;
//   4. until the map shows, the page is its plain background (no ground pixels in the middle of the screen) and says "Loading the map…";
// and it prints when the map was first visible and when it last changed, per run, so the wait can be compared before and after a change.
import { chromium, devices } from "playwright";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync } from "node:fs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const flag = (n) => args.includes(n);
const from = opt("--from", null);
const dist = opt("--dist", "dist"), base = opt("--base", "/riverside/"), liveUrl = opt("--url", null);
const caches = opt("--cache", "cold") === "both" ? ["cold", "warm"] : [opt("--cache", "cold")];
const runs = Number(opt("--runs", "1")), cpu = Number(opt("--cpu", "4")), maxSecs = Number(opt("--max-secs", "60")), every = Number(opt("--every", "100"));
const search = opt("--search", "?tip=0");
const api = opt("--api", null);
const keep = opt("--keep", null);
const out = keep ? resolve(keep) : mkdtempSync(join(tmpdir(), "exit12n-79-"));

/** How far two frames may differ over the map (mean absolute difference per channel, 0..255, JPEG noise included). */
const SAME_PICTURE = 2.0;
/** The middle of the phone's screen, clear of the toolbar, the status line and the dock: where the map is (CSS px of a 393 x 659 viewport). */
const MAP_BOX = { x: 12, y: 170, w: 369, h: 330 };

/** Serve the build as the site does (04-serve-a-build: the loader told there is no fast lane, build.json naming the scratch API). */
async function serve(root) {
  const port = await new Promise((res) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
  const argv = ["check-it-works/04-serve-a-build.mjs", "--dist", root, "--port", String(port), "--base", base, ...(api ? ["--api", api] : [])];
  const child = spawn("node", argv, { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise((res, rej) => { child.stdout.on("data", (d) => /serving/.test(String(d)) && res()); child.on("exit", () => rej(new Error("04-serve-a-build exited"))); });
  return { server: { close: () => child.kill("SIGTERM") }, origin: `http://127.0.0.1:${port}` };
}

/** In the page from its first line: what the ground is made of, logged whenever it changes (a frame's granularity). */
function instrument() {
  const log = (window.__log = []);
  const t = () => Math.round(performance.now());
  let last = "";
  const look = () => {
    const ex = window.exit12n, s = ex?.state, sc = ex?.scene;
    let surf = null, texSet = 0; const ortho = []; let streets = false, structures = false, names = 0;
    const scene = document.getElementById("scene"), canvas = scene?.querySelector("canvas");
    // the map is visible when its container is shown, laid out, holds the canvas, and the canvas has drawn
    const visible = !!canvas && getComputedStyle(scene).visibility !== "hidden" && scene.clientWidth > 0 && (ex?.frameStats?.frames ?? 0) >= 1;
    if (sc) {
      // found once and kept: walking the whole scene every frame would slow the page it measures
      const terrain = (look.terrain ??= sc.getObjectByName("terrain") ?? null);
      if (terrain) {
        if (!look.mat) look.mat = terrain.getObjectByName("terrain-inner")?.children[0]?.material ?? terrain.children.find((c) => c.name.startsWith("terrain-"))?.children[0]?.material ?? null;
        const u = look.mat?.uniforms;
        if (u) { surf = u.uSurfOn?.value ?? null; texSet = ["uTexAsphalt", "uTexConcrete", "uTexGrass", "uTexLitter"].filter((k) => u[k]?.value).length; }
        for (const c of terrain.children) if (c.name.startsWith("terrain-")) { const img = c.children[0]?.material?.uniforms?.uOrtho?.value?.image; ortho.push(!!img && img.width > 1); }
        streets = terrain.children.some((c) => c.name === "streets");
      }
      structures = sc.children.some((c) => c.name === "structures");
      names = sc.children.find((c) => c.name === "ground-text")?.children.length ?? 0;
    }
    const status = document.querySelector("#status"), statusText = status && !status.hidden ? status.textContent.trim() : null;
    const snap = JSON.stringify({ visible, surf, texSet, ortho, streets, structures, names: names > 0, phase: s?.phase, status: statusText });
    if (snap !== last) { last = snap; log.push({ t: t(), ...JSON.parse(snap) }); }
  };
  const loop = () => { try { look(); } catch (e) { log.push({ t: t(), error: String(e) }); } requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
}

/** One load of the page: the log, the frames and the renderer's name. */
async function record(browser, target, cache, dir) {
  mkdirSync(join(dir, "frames"), { recursive: true });
  const context = await browser.newContext({ ...devices["iPhone 15"] });
  let page = null;
  if (cache === "warm") {
    const p = await context.newPage();
    await p.goto(target, { waitUntil: "load" });
    await p.waitForFunction(() => ["ready", "failed"].includes(window.exit12n?.state?.phase), null, { timeout: 240_000 }).catch(() => {});
    await p.waitForTimeout(3000);
    // the measured page is opened before the first is closed (closing a context's only page leaves the next one detached)
    page = await context.newPage();
    await p.close();
  }
  page ??= await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  await page.addInitScript(instrument);
  const cdp = await context.newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
  await cdp.send("Network.enable");
  // cold = a fresh browser context (an empty cache) with the cache on, as a first visit has it: the page may reuse what it fetched itself
  await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: (12 * 1024 * 1024) / 8, uploadThroughput: (3 * 1024 * 1024) / 8, connectionType: "cellular4g" });
  const t0 = performance.now();
  const nav = cdp.send("Page.navigate", { url: target }); // not awaited: the first shots are of the load itself
  const shots = [];
  let i = 0, visibleAt = null, readyAt = null;
  while (performance.now() - t0 < maxSecs * 1000) {
    const wait = t0 + i * every - performance.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    // a screenshot can be refused while the navigation commits: that frame is skipped, the next is taken
    const shot = await cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 70, fromSurface: true, optimizeForSpeed: true, clip: { x: 0, y: 0, width: 393, height: 659, scale: 1 } }).catch(() => null);
    const done = Math.round(performance.now() - t0);
    if (shot) shots.push({ i, done, data: shot.data });
    i++;
    // stop three seconds after the map was first seen and the page said it was ready (the page's own clock and ours agree to a frame or so)
    if (i % 5 === 0 && (visibleAt === null || readyAt === null)) {
      const log = await page.evaluate(() => window.__log ?? []).catch(() => []);
      visibleAt ??= log.find((e) => e.visible)?.t ?? null;
      readyAt ??= log.find((e) => e.phase === "ready")?.t ?? null;
    }
    if (visibleAt !== null && readyAt !== null && done > Math.max(visibleAt + 3500, readyAt + 3000)) break;
  }
  await nav.catch(() => {});
  const log = await page.evaluate(() => window.__log ?? []).catch(() => []);
  const renderer = await page.evaluate(() => { const c = document.querySelector("#scene canvas"); const gl = c && (c.getContext("webgl2") || c.getContext("webgl")); const e = gl?.getExtension("WEBGL_debug_renderer_info"); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : null; }).catch(() => null);
  const frames = shots.map((s) => {
    const name = `f${String(s.i).padStart(3, "0")}_${String(s.done).padStart(5, "0")}.jpg`;
    writeFileSync(join(dir, "frames", name), Buffer.from(s.data, "base64"));
    return { i: s.i, at: s.done, name };
  });
  await context.close();
  const report = { target, cache, cpu, renderer, errors, log, frames };
  writeFileSync(join(dir, "log.json"), JSON.stringify(report, null, 1));
  return report;
}

/** Mean absolute difference per channel (0..255) over the map's box between two recorded frames, measured in a blank page. */
async function difference(browser, dir, a, b) {
  const page = await browser.newPage();
  try {
    const url = (n) => `data:image/jpeg;base64,${readFileSync(join(dir, "frames", n)).toString("base64")}`;
    return await page.evaluate(async ({ ua, ub, box }) => {
      const load = (u) => new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = u; });
      const [ia, ib] = await Promise.all([load(ua), load(ub)]);
      const get = (im) => { const c = document.createElement("canvas"); c.width = box.w; c.height = box.h; const g = c.getContext("2d"); g.drawImage(im, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h); return g.getImageData(0, 0, box.w, box.h).data; };
      const da = get(ia), db = get(ib);
      let sum = 0, n = 0;
      for (let k = 0; k < da.length; k += 4) { sum += Math.abs(da[k] - db[k]) + Math.abs(da[k + 1] - db[k + 1]) + Math.abs(da[k + 2] - db[k + 2]); n += 3; }
      return sum / n;
    }, { ua: url(a), ub: url(b), box: MAP_BOX });
  } finally { await page.close(); }
}

/** How much the map's middle varies (standard deviation of its brightness): a plain background has none. */
async function plainness(browser, dir, name) {
  const page = await browser.newPage();
  try {
    const u = `data:image/jpeg;base64,${readFileSync(join(dir, "frames", name)).toString("base64")}`;
    return await page.evaluate(async ({ u, box }) => {
      const im = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = u; });
      const c = document.createElement("canvas"); c.width = box.w; c.height = box.h; const g = c.getContext("2d"); g.drawImage(im, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
      const d = g.getImageData(0, 0, box.w, box.h).data; let s = 0, s2 = 0, n = 0;
      for (let k = 0; k < d.length; k += 4) { const v = (d[k] + d[k + 1] + d[k + 2]) / 3; s += v; s2 += v * v; n++; }
      return Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2));
    }, { u, box: MAP_BOX });
  } finally { await page.close(); }
}

const MATERIAL = (e) => JSON.stringify([e.surf, e.texSet, e.ortho, e.streets, e.structures, e.names]);
const complete = (e) => e.surf === 1 && e.texSet === 4 && e.ortho?.length > 0 && e.ortho.every(Boolean) && e.streets && e.structures && e.names;

/** The four verdicts and the two times for one recorded run. */
async function judge(browser, dir, report) {
  const log = report.log.filter((e) => !e.paint && !e.error);
  const verdicts = [];
  const say = (ok, what, detail = "") => verdicts.push({ ok, what, detail });
  if (!report.renderer || /swiftshader|software|llvmpipe/i.test(report.renderer)) { say(false, "runs on a real GPU", `renderer ${report.renderer}`); return { verdicts }; }
  const first = log.find((e) => e.visible);
  if (!first) { say(false, "the map became visible", "it never did"); return { verdicts }; }
  // the state the page held at the moment the map was first visible: the last entry up to then (all entries are frame-granular)
  say(complete(first), "1. at the first moment the map shows, the ground's textures, both orthos, the streets, the structures and the names are all in",
    complete(first) ? "" : `at ${first.t} ms: textures ${first.texSet}/4, surf ${first.surf}, orthos ${JSON.stringify(first.ortho)}, streets ${first.streets}, structures ${first.structures}, names ${first.names}`);
  const later = log.filter((e) => e.t > first.t && MATERIAL(e) !== MATERIAL(first));
  say(!later.length, "2. from then on none of them changes", later.length ? `changes at ${later.map((e) => e.t).join(", ")} ms` : "");
  const lastChange = Math.max(...log.filter((e) => e.t >= 0).map((e, k, all) => (k === 0 || MATERIAL(e) !== MATERIAL(all[k - 1]) ? e.t : 0)));
  const shown = report.frames.find((f) => f.at >= first.t + 300);
  const then = shown && report.frames.find((f) => f.at >= shown.at + 2000);
  if (shown && then) {
    const d = await difference(browser, dir, shown.name, then.name);
    say(d < SAME_PICTURE, `3. the first frame with the map (${shown.at} ms) and the one two seconds later (${then.at} ms) are the same picture`, `mean difference ${d.toFixed(2)} of 255 (limit ${SAME_PICTURE})`);
  } else say(false, "3. a frame with the map and one two seconds later were recorded", "the recording ended too soon");
  const before = report.frames.filter((f) => f.at < first.t - 150);
  const quiet = before.length ? Math.max(...await Promise.all(before.filter((_, k) => k % 3 === 0).map((f) => plainness(browser, dir, f.name)))) : 0;
  const said = log.some((e) => e.t < first.t && /Loading the map/.test(e.status ?? ""));
  say(quiet < 6 && said, "4. until the map shows, the middle of the page is plain and the status line says \"Loading the map…\"", `most varied middle before the map: ${quiet.toFixed(1)} (limit 6); line said: ${said}`);
  return { verdicts, visibleAt: first.t, lastChangeAt: Math.max(first.t, lastChange) };
}

let origin = null, server = null;
const browser = await chromium.launch({ headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-webgl"] });
let failed = false;
try {
  const runsOut = [];
  if (from) {
    const report = JSON.parse(readFileSync(join(resolve(from), "log.json"), "utf8"));
    runsOut.push({ name: from, ...(await judge(browser, resolve(from), report)), cache: report.cache });
  } else {
    if (!liveUrl) ({ server, origin } = await serve(resolve(dist)));
    const target = (liveUrl ?? `${origin}${base}`) + search;
    for (const cache of caches) for (let n = 1; n <= runs; n++) {
      const dir = join(out, `${cache}-${n}`);
      console.log(`${new Date().toTimeString().slice(0, 8)} loading ${target} (${cache} cache, run ${n} of ${runs})…`);
      const report = await record(browser, target, cache, dir);
      runsOut.push({ name: `${cache}-${n}`, cache, ...(await judge(browser, dir, report)), errors: report.errors });
    }
  }
  for (const r of runsOut) {
    console.log(`\n== ${r.name}`);
    for (const v of r.verdicts) console.log(`  ${v.ok ? "PASS" : "FAIL"}  ${v.what}${v.detail ? `\n        ${v.detail}` : ""}`);
    if (r.visibleAt !== undefined) console.log(`  map first visible at ${(r.visibleAt / 1000).toFixed(2)} s, last change to the ground at ${(r.lastChangeAt / 1000).toFixed(2)} s from navigation`);
    if (r.verdicts.some((v) => !v.ok)) failed = true;
  }
  const med = (xs) => xs.length ? [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] : null;
  for (const cache of caches) {
    const rs = runsOut.filter((r) => r.cache === cache && r.visibleAt !== undefined);
    if (rs.length) console.log(`\n${cache} cache, ${rs.length} run(s): map first visible ${rs.map((r) => (r.visibleAt / 1000).toFixed(2)).join(", ")} s (median ${(med(rs.map((r) => r.visibleAt)) / 1000).toFixed(2)}); last change ${rs.map((r) => (r.lastChangeAt / 1000).toFixed(2)).join(", ")} s (median ${(med(rs.map((r) => r.lastChangeAt)) / 1000).toFixed(2)})`);
  }
  console.log(failed ? "\nMap shows once, finished: FAIL" : "\nMap shows once, finished: PASS");
  if (!from) console.log(`(frames and logs in ${out})`);
} finally {
  await browser.close();
  server?.close();
}
process.exit(failed ? 1 : 0);
