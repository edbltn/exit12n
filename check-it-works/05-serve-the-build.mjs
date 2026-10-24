// node check-it-works/05-serve-the-build.mjs [--skip-build] [--port 5180] [--base /exit12n/] [--api http://127.0.0.1:5112/api]
// Builds the production bundle (VITE_BASE_PATH, VITE_API_URL), serves dist/ as a static host would
// (GitHub Pages: no compression, .gz files sent as they are), measures what the first paint and the
// structures cost in bytes and time, then runs the four headless checks against the built bundle.
// Needs the API (:5112) and the fake Tales room (:5151) running; Vite's dev server is not used.
import { spawnSync, spawn } from "node:child_process";
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { chromium } from "playwright";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const port = Number(opt("--port", "5180"));
const base = opt("--base", "/exit12n/");
const api = opt("--api", "http://127.0.0.1:5112/api");
const root = resolve(new URL("..", import.meta.url).pathname);
const dist = join(root, "dist");

if (!args.includes("--skip-build")) {
  const built = spawnSync("npx", ["vite", "build"], { cwd: root, stdio: "inherit", env: { ...process.env, VITE_BASE_PATH: base, VITE_API_URL: api } });
  if (built.status !== 0) { console.log("Build: FAIL"); process.exit(1); }
}

// ── a static host: files under the base path, no compression, a byte counter ──
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".jpg": "image/jpeg",
  ".svg": "image/svg+xml", ".wasm": "application/wasm", ".gz": "application/gzip", ".geojson": "application/geo+json" };
let served = [];
const server = createServer((req, res) => {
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
const browser = await chromium.launch({ headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--enable-webgl"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => { if (m.type() === "error" && !m.text().includes("favicon")) errors.push(`console: ${m.text().slice(0, 300)}`); });
// The page notes the moment the terrain shows (the structures start right after it, faster than a
// round trip from here), so the first paint is what was asked for up to that moment.
await page.addInitScript(() => {
  const t = setInterval(() => { if (window.exit12n?.state?.terrainLoaded) { window.__groundAt = Date.now(); clearInterval(t); } }, 2);
});
served = [];
const t0 = Date.now();
await page.goto(`${url}?view=default`, { waitUntil: "load" });
await page.waitForFunction(() => !!window.__groundAt || !!window.exit12n?.state?.error, null, { timeout: 180_000 });
const groundAt = await page.evaluate(() => window.__groundAt ?? Date.now());
const groundMs = groundAt - t0;
await page.waitForFunction(() => (window.exit12n?.state?.structuresLoaded === true && window.exit12n.state.streetsLoaded === true) || !!window.exit12n?.state?.error, null, { timeout: 180_000 });
const allMs = Date.now() - t0;
const all = served.slice();
const ground = all.filter((f) => f.at <= groundAt);
const state = await page.evaluate(() => ({ error: window.exit12n?.state?.error ?? null, phase: window.exit12n?.state?.phase }));
await browser.close();
const mb = (list) => (list.reduce((s, f) => s + f.size, 0) / 1e6).toFixed(2);
console.log("first paint (ground + chrome):");
for (const f of ground.filter((f) => f.size > 50_000).sort((a, b) => b.size - a.size)) console.log(`  ${(f.size / 1e6).toFixed(2)} MB  ${f.path.slice(base.length)}`);
console.log(`  ${ground.length} files, ${mb(ground)} MB, terrain shown in ${(groundMs / 1000).toFixed(1)} s (headless, software WebGL, localhost)`);
const later = all.filter((f) => f.at > groundAt);
console.log(`structures and streets after the ground: ${later.length} files, ${mb(later)} MB, all standing at ${(allMs / 1000).toFixed(1)} s`);
const budgetOk = Number(mb(ground)) < 15 && !state.error && errors.length === 0;
console.log(budgetOk ? `Payload: PASS (${mb(ground)} MB first paint < 15 MB)` : `Payload: FAIL (${mb(ground)} MB; ${state.error ?? errors.join("; ")})`);

// ── the four checks against the build ─────────────────────────────────────
const checks = ["10-shoot-the-ground.mjs", "20-draw-and-vote.mjs", "30-find-hotspots.mjs", "40-describe-in-tales.mjs"];
let ok = budgetOk;
for (const c of checks) {
  const outShot = `shots/build-${c.replace(/\.mjs$/, "")}.png`;
  const child = spawn("node", [join(root, "check-it-works", c), "--url", url, "--out", outShot, "--api", api], { cwd: root });
  let text = "";
  child.stdout.on("data", (d) => { text += d; });
  child.stderr.on("data", (d) => { text += d; });
  const code = await new Promise((r) => child.on("close", r));
  const lines = text.split("\n").filter((l) => /PASS|FAIL|SKIPPED|page errors|pageerror|console:/.test(l));
  console.log(`${c} (exit ${code}):\n  ${lines.join("\n  ")}`);
  ok &&= code === 0;
}
server.close();
console.log(ok ? "Built bundle: PASS (payload and the four checks)" : "Built bundle: FAIL");
process.exit(ok ? 0 : 1);
