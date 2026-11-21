// node check-it-works/79-load-through-the-loader.mjs --dist dist --pointer FILE [--fail-the-stylesheet | --slow-the-script] [--site https://sphericalharmonics.org/riverside/] [--gl metal|swiftshader] [--out shots/m79-loader.png]
// node check-it-works/79-load-through-the-loader.mjs --url http://127.0.0.1:<04-serve-a-build>/exit12n/ --expect baked|pages [--desk] [--out ...]
// One load of a built page through its loader (03-load-the-build.ts) in a phone profile (iPhone 15; --desk: 1440×900).
//
// With --dist and --pointer it is the load a phone will make once the fast lane's pointer is flipped, before it is:
// the browser is at the site's own address, but the page (index.html, untouched) comes from --dist, and the pointer the
// loader asks the builds service for is answered with FILE (a signed pointer not yet published, as
// 70-deploy-the-prototype/75-keep-the-releases.mjs makes it). Everything else is real: the release key's signature is
// checked by the loader, the script, stylesheet, workers and data come from the builds service under their integrity,
// and the page talks to the live API (it only reads). It must load from the service, show the build and the release in
// the More menu, start both workers (a route comes back from the routing worker; the hotspots were found in theirs),
// and log no error.
//
// With --fail-the-stylesheet the service refuses the build's stylesheet: the app must still start, once (one canvas, one
// microphone, one script), with the stylesheet the page was published with.
//
// With --slow-the-script the service holds the build's script back for 15 s, past the loader's 12 s: the loader must go on
// to the site's copy, that copy must be the app, and the service's script, when it comes, must wait and not start a
// second one (one canvas, one microphone, one build's stylesheet, the build that runs still named as the one that runs).
//
// With --url it loads a served copy as it is and says where the build came from, which must be --expect: `pages` (the
// build.json beside the page) or `baked` (the build written into the page, when build.json is missing or broken).
import { chromium, devices } from "playwright";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, normalize, resolve } from "node:path";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const out = opt("--out", "shots/m79-loader.png");
mkdirSync(dirname(out), { recursive: true });
const gl = opt("--gl", "swiftshader");
const glArgs = gl === "swiftshader" ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : [`--use-angle=${gl}`, "--enable-gpu"];
const verdicts = [];
const say = (name, ok, detail) => { verdicts.push(ok); console.log(`${name}: ${ok ? "PASS" : "FAIL"} (${detail})`); };
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".jpg": "image/jpeg", ".gz": "application/gzip",
  ".geojson": "application/geo+json", ".glb": "model/gltf-binary", ".ttf": "font/ttf", ".wasm": "application/wasm" };
console.log(`${new Date().toISOString()} check 79 starts`);

const browser = await chromium.launch({ headless: true, args: [...glArgs, "--ignore-gpu-blocklist", "--enable-webgl"] });
try {
  const ctx = await browser.newContext(args.includes("--desk") ? { viewport: { width: 1440, height: 900 } } : { ...devices["iPhone 15"], hasTouch: true, deviceScaleFactor: 1 });
  await ctx.addInitScript(() => { try { localStorage.setItem("exit12n.name", "Loader check"); } catch { /* storage off */ } });
  const page = await ctx.newPage();
  const errors = [], fromService = [], warned = [];
  const slow = args.includes("--slow-the-script"), SLOW_MS = 15_000, LATE_WAIT_MS = 8000;
  page.on("console", (m) => { if (m.type() === "warning" && m.text().startsWith("exit12n:")) warned.push(m.text()); });
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon")) errors.push(`console: ${m.text().slice(0, 300)}`); });
  // a build.json that is not there is the case under test with --expect baked: the browser's own line about that one 404 is not the page's error
  let missingBuildJson = false;
  page.on("response", (r) => { if (r.status() === 404 && new URL(r.url()).pathname.endsWith("/build.json")) missingBuildJson = true; });

  let target, pointer = null, dist = null;
  if (opt("--pointer", null)) {
    dist = resolve(opt("--dist", "dist"));
    const signed = JSON.parse(readFileSync(opt("--pointer"), "utf8"));
    pointer = JSON.parse((signed.signed ?? signed).payload);
    const site = new URL(opt("--site", "https://sphericalharmonics.org/riverside/"));
    const service = new URL(pointer.client.root).origin;
    // the site's folder is answered from --dist, as GitHub Pages would answer it after an ordinary publish of this build
    await ctx.route(`${site.origin}${site.pathname}**`, (route) => {
      const path = decodeURIComponent(new URL(route.request().url()).pathname).slice(site.pathname.length);
      let file = normalize(join(dist, path));
      if (!file.startsWith(dist)) return route.fulfill({ status: 403, body: "" });
      if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
      if (!existsSync(file)) return route.fulfill({ status: 404, body: "not found" });
      return route.fulfill({ status: 200, body: readFileSync(file), headers: { "content-type": TYPES[extname(file)] ?? "application/octet-stream", "cache-control": "max-age=600" } });
    });
    // the pointer, and only the pointer, is the candidate's; the service answers everything else itself
    await ctx.route(`${service}/${pointer.env}/current.json`, (route) => route.fulfill({ status: 200, body: JSON.stringify(signed.signed ?? signed),
      headers: { "content-type": "application/json", "cache-control": "no-store", "access-control-allow-origin": site.origin } }));
    // --fail-the-stylesheet: the service answers 503 for the build's stylesheet, every time (review 2, finding 1)
    if (args.includes("--fail-the-stylesheet")) await ctx.route(`${pointer.client.root}**/*.css`, (route) => route.fulfill({ status: 503, body: "busy" }));
    // --slow-the-script: the service's script comes, but only after the loader has stopped waiting for it (review 3, N4)
    if (slow) await ctx.route(pointer.client.root + pointer.client.entry, async (route) => { await new Promise((r) => setTimeout(r, SLOW_MS)); await route.continue().catch(() => {}); });
    page.on("response", (r) => { if (r.url().startsWith(pointer.client.root)) fromService.push([r.status(), r.url().slice(pointer.client.root.length)]); });
    target = new URL("?tip=0", site).href;
  } else {
    target = new URL(opt("--url"));
    target.searchParams.set("tip", "0");
    target = target.href;
  }

  const t0 = Date.now();
  await page.goto(target, { waitUntil: "load" });
  await page.waitForFunction(() => (!!window.exit12n?.tools && window.exit12n.state.terrainLoaded) || !!window.exit12n?.state?.error, null, { timeout: 180_000 });
  const boot = await page.evaluate(() => { const b = window.__exit12nBoot; return b ? { source: b.source, root: b.root, build: b.info.build, seq: b.pointer?.seq ?? null, notes: b.notes } : null; });
  const state = await page.evaluate(() => ({ error: window.exit12n?.state?.error ?? null, phase: window.exit12n?.state?.phase }));
  console.log(`loaded in ${((Date.now() - t0) / 1000).toFixed(1)} s from "${boot?.source}" (${boot?.root}); notes ${JSON.stringify(boot?.notes)}`);
  if (pointer && slow) {
    say("The site's own copy is the app when the service's script is slow", (boot?.source === "pages" || boot?.source === "baked") && boot.build === pointer.client.build && !state.error
      && boot.notes.some((n) => /had not loaded in 12 s/.test(n)), `source ${boot?.source}, build ${boot?.build}; notes ${JSON.stringify(boot?.notes)}${state.error ? `; ${state.error}` : ""}`);
    // until the service's script has come and its wait is over
    await page.waitForTimeout(Math.max(0, SLOW_MS + LATE_WAIT_MS + 3000 - (Date.now() - t0)));
    const seen = await page.evaluate(() => ({ canvases: document.querySelectorAll("#scene canvas:not(.pin-layer)").length, mics: document.querySelectorAll(".voice-mic").length,
      runs: window.__exit12nBoot?.source, tried: (window.__exit12nBoots ?? []).map((b) => `${b.source}${b.givenUp ? " (given up)" : ""}`),
      sheets: [...document.querySelectorAll("link[rel=stylesheet]")].filter((l) => l.hasAttribute("integrity") || l.hasAttribute("data-exit12n-own")).map((l) => new URL(l.href).origin),
      styled: getComputedStyle(document.getElementById("toolbar")).display }));
    const came = fromService.some(([s, p]) => s === 200 && p === pointer.client.entry);
    say("The service's late script did not start a second app", seen.canvases === 1 && seen.mics === 1 && came && seen.runs === boot?.source && seen.tried[0] === "service (given up)"
      && warned.some((w) => /another copy of the app was loaded/.test(w)) && seen.sheets.length === 1 && seen.sheets[0] === new URL(target).origin && seen.styled === "flex",
      `${seen.canvases} canvas(es), ${seen.mics} microphone(s); the service's script ${came ? "came" : "never came"}; the build that runs: ${seen.runs}; tried ${JSON.stringify(seen.tried)}; said ${JSON.stringify(warned)}; build stylesheets from ${JSON.stringify(seen.sheets)}, the bar ${seen.styled}`);
  } else if (pointer) {
    say("Loaded from the builds service, as the signed pointer says", boot?.source === "service" && boot.root === pointer.client.root && boot.build === pointer.client.build && boot.seq === pointer.seq && !state.error,
      `source ${boot?.source}, build ${boot?.build}, release ${boot?.seq} (the pointer: ${pointer.client.build}, release ${pointer.seq})${state.error ? `; ${state.error}` : ""}`);
    const code = fromService.filter(([, p]) => /\.(js|css)$/.test(p));
    if (args.includes("--fail-the-stylesheet")) {
      await page.waitForTimeout(4000); // the stylesheet is asked for once more after 2 s
      const seen = await page.evaluate(() => ({ canvases: document.querySelectorAll("#scene canvas:not(.pin-layer)").length, mics: document.querySelectorAll(".voice-mic").length,
        scripts: document.querySelectorAll("script[type=module][src]").length, own: document.querySelectorAll("link[data-exit12n-own]").length,
        styled: getComputedStyle(document.getElementById("toolbar")).display, notes: window.__exit12nBoot?.notes ?? [] }));
      const refused = code.filter(([s, p]) => s === 503 && p.endsWith(".css")).length;
      say("One copy of the app, though the service's stylesheet failed", seen.canvases === 1 && seen.mics === 1 && seen.scripts === 1 && refused === 2 && seen.own === 1 && seen.styled === "flex"
        && seen.notes.some((n) => /stylesheet .* did not load, twice; the page keeps its own/.test(n)),
        `${seen.canvases} canvas(es), ${seen.mics} microphone(s), ${seen.scripts} script tag(s); the stylesheet was refused ${refused} time(s); the page's own stylesheet ${seen.own ? "kept" : "gone"}, the bar ${seen.styled}; notes ${JSON.stringify(seen.notes)}`);
      errors.splice(0, errors.length, ...errors.filter((e) => !/Failed to load resource.*503/.test(e))); // the browser's own lines for the two refusals
    } else {
      say("The script and the stylesheet came from the service", code.some(([s, p]) => s === 200 && p === pointer.client.entry) && pointer.client.css.every((c) => code.some(([s, p]) => s === 200 && p === c)),
        `${code.map(([s, p]) => `${s} ${p}`).join(", ")}; ${fromService.length} files from the service in all`);
    }
  } else {
    const want = opt("--expect", "pages");
    say(`Loaded from "${want}"`, boot?.source === want && !state.error, `source ${boot?.source}, build ${boot?.build}; notes ${JSON.stringify(boot?.notes)}${state.error ? `; ${state.error}` : ""}`);
  }

  // ── both workers start ──
  const routed = await page.evaluate(() => window.exit12n.tryARoute().then((n) => ({ n }), (e) => ({ error: String(e?.message ?? e) })));
  say("The routing worker started", routed.n > 1, routed.n ? `a 35 m leg came back with ${routed.n} points` : routed.error);
  const found = await page.waitForFunction(() => { const s = window.exit12n.hotspots?.stats; return s && s.recomputes >= 1 ? { recomputes: s.recomputes, worker: s.worker } : null; }, null, { timeout: 30_000 })
    .then((h) => h.jsonValue(), () => null);
  say("The hotspot worker started", !!found && found.worker === true, found ? `${found.recomputes} recompute(s), in the worker: ${found.worker}` : "no recompute in 30 s");

  // ── the build, small, at the foot of the More menu ──
  const line = await page.evaluate(() => document.getElementById("build-id")?.textContent ?? null);
  // (against the live site there is no --pointer: the release is the one the page itself was named by)
  const wantLine = pointer ? `build ${pointer.client.build}, release ${pointer.seq}` : `build ${boot?.build}${boot?.seq == null ? "" : `, release ${boot.seq}`}`;
  // (with --slow-the-script the site's copy runs: it shows the build, and the release once it has asked the pointer)
  say("The build is shown in the More menu", slow ? !!line?.startsWith(`build ${boot?.build}`) : line === wantLine, `"${line}"`);
  await page.waitForTimeout(1500);
  await page.screenshot({ path: out });
  console.log(`shot: ${out}`);
  // the page's own later asks for the pointer must not have moved it (the candidate is what it runs)
  const still = await page.evaluate(() => window.__exit12nBoot?.info.build);
  const real = errors.filter((e, i) => !(missingBuildJson && opt("--expect", "") === "baked" && /Failed to load resource.*404/.test(e) && errors.findIndex((x) => /Failed to load resource.*404/.test(x)) === i));
  say("No page errors", real.length === 0 && still === boot?.build, real.length ? real.slice(0, 4).join(" | ") : `none${real.length < errors.length ? " (but the browser's line for the missing build.json)" : ""}`);
} catch (e) {
  say("Load through the loader", false, `stopped: ${String(e?.message ?? e).slice(0, 400)}`);
} finally {
  await browser.close();
}
const ok = verdicts.length > 0 && verdicts.every(Boolean);
console.log(`Load through the loader: ${ok ? "PASS" : "FAIL"}`);
process.exit(ok ? 0 : 1);
