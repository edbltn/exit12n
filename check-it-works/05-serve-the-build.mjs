// node check-it-works/05-serve-the-build.mjs [--skip-build] [--port 5180] [--base /exit12n/] [--api-port 5182] [--dist FOLDER] [--lock /tmp/exit12n-headless.lock] [--gl metal]
// node check-it-works/05-serve-the-build.mjs --api http://127.0.0.1:<port>/api [--db <its votes.sqlite>] [--allow-shared]
// Builds the production bundle (VITE_BASE_PATH, VITE_API_URL), serves dist/ as a static host would
// (GitHub Pages: no compression, .gz files sent as they are), measures what the first paint and the
// structures cost in bytes and time, then runs the headless checks (10, 12, 20, 22, 24, 25, 27, 28, 32, 36, 38, 39, 41, 42, 43, 44, 70, 72, 74, 76, 77) against the built bundle.
// By default it brings up its own votes API on a throwaway SQLite database (EXIT12N_DB_PATH in a temp directory) and
// on --api-port, and stops it and removes the database at the end: it
// never writes to anyone's drawings, and passes on an empty database. With --api it uses that API instead, refusing the shared one (:5112) unless --allow-shared. Either way it says
// at the end whether the checks left any drawing behind. Vite's dev server is not used.
import { spawnSync, spawn } from "node:child_process";
import { createReadStream, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize, resolve } from "node:path";
import { chromium } from "playwright";
import { judge, KNOWN } from "./02-spare-the-known-failures.mjs";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const port = Number(opt("--port", "5180"));
const base = opt("--base", "/exit12n/");
const area = opt("--area", "");
if (area && !/^[a-z0-9-]+$/.test(area)) throw new Error("--area must be an area key");
if (area) process.env.EXIT12N_AREA = area;
const root = resolve(new URL("..", import.meta.url).pathname);
const dist = resolve(opt("--dist", join(root, "dist"))); // another folder leaves dist/ to a publish that is using it
// --gl metal: every check runs on this Mac's GPU, still headless (03-use-the-gpu.mjs is loaded before each)
const gpu = opt("--gl", "swiftshader") === "metal" ? ["--import", join(root, "check-it-works/03-use-the-gpu.mjs")] : [];
// --lock FILE: every browser this runs (its own first paint, then each check) takes the machine's headless lock for
// itself and gives it back, so the other panes' checks take their turns between this suite's instead of waiting it out
const lock = opt("--lock", null);
async function withTheLock(run) {
  if (!lock) return run();
  const holder = spawn("lockf", ["-k", "-t", "7200", lock, "sh", "-c", "echo got; read _"], { stdio: ["pipe", "pipe", "inherit"] });
  await new Promise((res, rej) => { holder.stdout.once("data", res); holder.once("exit", () => rej(new Error("the headless lock was not got in two hours"))); });
  try { return await run(); } finally { holder.stdin.end("\n"); await new Promise((r) => holder.once("exit", r)); }
}
const own = !args.includes("--api");
const apiPort = Number(opt("--api-port", "5182"));
const api = own ? `http://127.0.0.1:${apiPort}/api` : opt("--api", null);
// the key 77 reads the voice log back with: its own API's, or --voice-log-key for the API named with --api (without it 77 is skipped)
const voiceLogKey = own ? "serve-the-build-voice-log-key" : opt("--voice-log-key", "");
const children = [];
let tmp = null, db = own ? null : opt("--db", null), server = null, ok = false;

/** Something already answers on a loopback port. */
const taken = (p) => new Promise((r) => { const s = createServer(); s.once("error", () => r(true)); s.listen(p, "127.0.0.1", () => s.close(() => r(false))); });
/** Wait for a URL to answer (a child's start-up), or stop if the child died first. */
async function healthy(name, child, url, log) {
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error(`the ${name} exited during start-up:\n${log().slice(-1500)}`);
    if (await fetch(url).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`the ${name} did not answer ${url} within 20 s:\n${log().slice(-1500)}`);
}
function start(name, cmd, argv, env) {
  const child = spawn(cmd, argv, { cwd: root, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let text = ""; child.stdout.on("data", (d) => { text += d; }); child.stderr.on("data", (d) => { text += d; });
  children.push(child);
  return { child, log: () => text };
}

try {
  if (!api) throw new Error("--api needs a URL");
  if (!own && new URL(api).port === "5112" && !args.includes("--allow-shared")) throw new Error(`refusing the shared API (${api}): its database holds Eric's drawings; run without --api (its own API and Tales room), or pass --allow-shared`);
  for (const p of [port, ...(own ? [apiPort] : [])]) if (await taken(p)) throw new Error(`port ${p} is already in use: stop that process or pick another (--port, --api-port)`);

  // ── its own API on a throwaway database, ──
  if (own) {
    tmp = mkdtempSync(join(tmpdir(), "exit12n-05-"));
    db = join(tmp, "votes.sqlite");
    const py = join(root, ".venv/bin/python");
    if (!existsSync(py)) throw new Error("no .venv: run  uv venv --python 3.12 && uv pip install -r 00-set-up/requirements.txt");
    const pythonPath = ["10-fetch-the-ground", "15-scan-the-structures", "40-vote-on-proposals"].map((d) => join(root, d)).join(":");
    const a = start("votes API", py, ["-m", "uvicorn", "serve_the_votes:app", "--port", String(apiPort), "--host", "127.0.0.1", "--app-dir", "40-vote-on-proposals", "--ws", "websockets", "--log-level", "warning"],
      { PYTHONPATH: pythonPath, EXIT12N_DB_PATH: db, EXIT12N_DATABASE_URL: "", VOICE_LOG_READ_KEY: voiceLogKey, EXIT12N_VOICE_LOG: "on",
        DECIDE_PER_CLIENT_PER_MIN: "600" }); // the voice checks say more than 30 lines a minute between them when they run on the GPU
    await healthy("votes API", a.child, `http://127.0.0.1:${apiPort}/api/health`, a.log);
    console.log(`own API at ${api} (database ${db})`);
  }

  if (!args.includes("--skip-build")) {
    const built = spawnSync("npx", ["vite", "build", "--outDir", dist, "--emptyOutDir"], { cwd: root, stdio: "inherit", env: { ...process.env, VITE_API_URL: api, EXIT12N_FAST_LANE: "off", VITE_VOICE_LOG: "on" } }); // the voice log on, so 77 has it to check (production's build has it off) // no fast lane to ask from localhost; the bundle runs under any --base
    if (built.status !== 0) { console.log("Build: FAIL"); throw new Error("the build failed"); }
  } else {
    // the bundle carries its API's URL: a bundle built for another API would test that one
    const js = existsSync(join(dist, "assets")) ? readdirSync(join(dist, "assets")).filter((f) => f.endsWith(".js")) : [];
    if (!js.some((f) => readFileSync(join(dist, "assets", f), "utf8").includes(api))) throw new Error(`--skip-build: dist/ was not built for ${api}; build again (drop --skip-build)`);
  }

  // ── a static host: files under the base path, no compression, a byte counter ──
  const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".jpg": "image/jpeg",
    ".svg": "image/svg+xml", ".wasm": "application/wasm", ".gz": "application/gzip", ".geojson": "application/geo+json" };
  let served = [];
  server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (!path.startsWith(base)) { res.writeHead(404).end("outside the base path"); return; }
    let file = normalize(join(dist, path.slice(base.length)));
    if (!file.startsWith(dist)) { res.writeHead(403).end(); return; }
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
    if (!existsSync(file)) { res.writeHead(404, { "Content-Type": "text/plain" }).end("not found"); return; }
    const size = statSync(file).size;
    served.push({ path, size, at: Date.now() });
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Content-Length": size });
    createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(port, r));
  const url = `http://localhost:${port}${base}`;
  console.log(`serving dist/ at ${url}`);

  // ── what the first paint costs ────────────────────────────────────────────
  let budgetOk = false;
  await withTheLock(async () => {
  const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    const errors = [];
    page.on("pageerror", (e) => { errors.push(`pageerror: ${e.message}`); console.log(`pageerror: ${e.message}`); });
    page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon")) { errors.push(`console: ${m.text().slice(0, 300)}`); console.log(`console: ${m.text().slice(0, 300)}`); } });
    // The page notes the moment the terrain shows (the structures start right after it, faster than a
    // round trip from here), so the first paint is what was asked for up to that moment.
    await page.addInitScript(() => {
      const t = setInterval(() => { if (window.exit12n?.state?.terrainLoaded) { window.__groundAt = Date.now(); clearInterval(t); } }, 2);
    });
    served = [];
    const t0 = Date.now();
    await page.goto(`${url}?view=default`, { waitUntil: "load" });
    if (errors.length) throw new Error(errors.join("; "));
    await page.waitForFunction(() => !!window.__groundAt || !!window.exit12n?.state?.error, null, { timeout: 180_000 });
    console.log('loaded state:', await page.evaluate(() => ({ phase: window.exit12n?.state?.phase, error: window.exit12n?.state?.error })));
    const groundAt = await page.evaluate(() => window.__groundAt ?? Date.now());
    const groundMs = groundAt - t0;
    await page.waitForFunction(() => (window.exit12n?.state?.structuresLoaded === true && window.exit12n.state.streetsLoaded === true) || !!window.exit12n?.state?.error, null, { timeout: 180_000 });
    const allMs = Date.now() - t0;
    const all = served.slice();
    const ground = all.filter((f) => f.at <= groundAt);
    const state = await page.evaluate(() => ({ error: window.exit12n?.state?.error ?? null, phase: window.exit12n?.state?.phase }));
    const mb = (list) => (list.reduce((s, f) => s + f.size, 0) / 1e6).toFixed(2);
    console.log("first paint (ground + chrome):");
    for (const f of ground.filter((f) => f.size > 50_000).sort((a, b) => b.size - a.size)) console.log(`  ${(f.size / 1e6).toFixed(2)} MB  ${f.path.slice(base.length)}`);
    console.log(`  ${ground.length} files, ${mb(ground)} MB, terrain shown in ${(groundMs / 1000).toFixed(1)} s (headless, software WebGL, localhost)`);
    const later = all.filter((f) => f.at > groundAt);
    console.log(`structures and streets after the ground: ${later.length} files, ${mb(later)} MB, all standing at ${(allMs / 1000).toFixed(1)} s`);
    budgetOk = Number(mb(ground)) < 15 && !state.error && errors.length === 0;
    console.log(budgetOk ? `Payload: PASS (${mb(ground)} MB first paint < 15 MB)` : `Payload: FAIL (${mb(ground)} MB; ${state.error ?? errors.join("; ")})`);
  } finally { await browser.close(); }
  });

  // ── the checks against the build, one at a time, each pointed at this API ──
  const before = await fetch(`${api}/submissions`).then((r) => r.json()).then((l) => l.length);
  const inheritedChecks = ["10-shoot-the-ground.mjs", "12-read-the-scale.mjs", "13-place-the-scale.mjs", "20-draw-and-vote.mjs", "22-shape-a-path.mjs", "24-pick-and-copy.mjs", "25-see-the-neighbours.mjs", "27-suggest-your-own.mjs", "28-undo-and-redo.mjs", "32-list-the-proposals.mjs", "36-pick-the-parkway.mjs", "38-open-on-a-phone.mjs", "39-steer-on-a-phone.mjs", "41-find-me-on-a-phone.mjs", "42-hold-it-in-the-hand.mjs", "43-speak-in-voice-mode.mjs", "44-keep-the-controls-still.mjs", "45-open-while-the-api-sleeps.mjs", "70-keep-the-light-constant.mjs", "72-keep-the-objects-solid.mjs", "74-speak-a-command.mjs", "76-find-a-place-by-voice.mjs", "83-speak-a-curved-path.mjs", ...(voiceLogKey ? ["77-log-what-was-said.mjs"] : [])] // 38 (11/10) on an emulated phone, 39 and 41 (11/15) with touch gestures and the visitor's location; // the 11/3 checks (12, 22, 24, 28, 32, 70) and 11/4's 34 and 36 run here too
  const publicPlan = args.includes('--shared-map') || !!(area && JSON.parse(readFileSync(join(root, '10-fetch-the-ground/areas', area + '.json'), 'utf8')).cityProposals);
  // NYC gesture checks use NYC coordinates. A public-plan area exercises its own first view and real
  // local votes through the same built client and throwaway API, never through the live service.
  if (publicPlan && !own) throw new Error('public-plan suite requires its own throwaway API');
  const checks = publicPlan ? ['95-smoke-city-proposals.mjs'] : inheritedChecks;
  let known = 0;
  ok = budgetOk;
  for (const c of checks) {
    const outShot = publicPlan ? `shots/${area || "exit12n"}-shared-onload` : `shots/build-${c.replace(/\.mjs$/, "")}.png`;
    const extra = c.startsWith("77-") ? ["--key", voiceLogKey] : c === "95-smoke-city-proposals.mjs" && opt("--fixture", "") ? ["--fixture", opt("--fixture", "")] : [];
    const shared = args.includes("--allow-shared") ? ["--allow-shared"] : [];
    let text = "";
    const code = await withTheLock(() => {
      const child = spawn("node", [...gpu, join(root, "check-it-works", c), "--url", url, "--out", outShot, "--api", api, ...extra, ...shared], { cwd: root });
      child.stdout.on("data", (d) => { text += d; });
      child.stderr.on("data", (d) => { text += d; });
      return new Promise((r) => child.on("close", r));
    });
    if (code !== 0) console.log(text.slice(-6000));
    const lines = text.split("\n").filter((l) => /PASS|FAIL|SKIPPED|page errors|pageerror|console:|took /.test(l));
    console.log(`${c} (exit ${code}):\n  ${lines.join("\n  ")}`);
    const { verdict, note } = judge(c, code, text);
    if (verdict === "known") known++;
    if (note) console.log(verdict === "new" ? `NEW FAILURE: ${note}` : note);
    ok &&= verdict !== "new";
  }
  const after = await fetch(`${api}/submissions`).then((r) => r.json()).then((l) => l.length);
  const storeOk = after === before || (known > 0 && after === before + KNOWN.left); // a listed check leaves one behind
  console.log(storeOk ? `Store: PASS (${before} drawings before the checks, ${after} after${after === before ? "" : ", the one a listed check is known to leave"})` : `Store: FAIL (${before} drawings before the checks, ${after} after)`);
  ok &&= storeOk;
  if (known) console.log(`${known} of ${checks.length} checks fail as listed in 02-known-failures.json; nothing else may`);
} catch (e) {
  console.log(`Built bundle: FAIL (stopped: ${String(e?.message ?? e)})`);
  ok = false;
} finally {
  server?.close();
  for (const c of children) if (c.exitCode === null) c.kill("SIGTERM");
  await Promise.all(children.map((c) => (c.exitCode === null ? new Promise((r) => { c.once("exit", r); setTimeout(() => { c.kill("SIGKILL"); r(); }, 5000); }) : null)));
  if (tmp) rmSync(tmp, { recursive: true, force: true });
}
console.log(ok ? "Built bundle: PASS (payload, the checks and the store; any listed failures are named above)" : "Built bundle: FAIL");
process.exit(ok ? 0 : 1);
