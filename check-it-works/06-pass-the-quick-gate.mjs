// node check-it-works/06-pass-the-quick-gate.mjs --dist dist --pointer FILE [--area riverside-85-120] [--site https://sphericalharmonics.org/riverside/] [--gl metal|swiftshader] [--shots shots/gate]
// The fast lane's headless stage (70-deploy-the-prototype/80-ship-a-fix.sh runs it inside one hold of the machine
// lock): against the folder that is about to be published, byte for byte, the voice checks 74, 76 and 77 on a scratch
// API of its own (this checkout's API code on a throwaway SQLite database, so an API fix is under test too), and 79,
// the load a phone will make through the loader, the builds service and the signed pointer, three times: as it is, with
// the service refusing the stylesheet, and with the service's script slow (the app must still start, once). The six run at once, on
// this Mac's GPU where there is one (still headless), and each prints its verdicts and its time. Exits 1 if any fails.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const root = resolve(new URL("..", import.meta.url).pathname);
const dist = resolve(opt("--dist", "dist"));
const area = opt("--area", "");
const gl = opt("--gl", process.platform === "darwin" ? "metal" : "swiftshader");
const shots = opt("--shots", "shots/gate");
// the page's own address on the site, for 79 (its default is Riverside's): the environment's folder
const site = opt("--site", "") ? ["--site", opt("--site")] : [];
const started = Date.now();
console.log(`${new Date().toISOString()} the quick gate's headless stage starts (--gl ${gl})`);

const freePort = () => new Promise((res) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
const children = [];
function start(cmd, argv, env = {}) {
  const child = spawn(cmd, argv, { cwd: root, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let text = ""; child.stdout.on("data", (d) => { text += d; }); child.stderr.on("data", (d) => { text += d; });
  children.push(child);
  return { child, log: () => text, done: new Promise((res) => child.on("close", res)) };
}
async function up(name, url, proc) {
  for (let i = 0; i < 150; i++) {
    if (proc.child.exitCode !== null) throw new Error(`the ${name} exited at its start:\n${proc.log().slice(-1200)}`);
    if (await fetch(url).then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`the ${name} did not answer ${url} in 15 s:\n${proc.log().slice(-1200)}`);
}

let tmp = null, ok = false;
try {
  tmp = mkdtempSync(join(tmpdir(), "exit12n-gate-"));
  const [apiPort, webPort] = [await freePort(), await freePort()];
  const key = "quick-gate-voice-log-key";
  const pythonPath = ["10-fetch-the-ground", "15-scan-the-structures", "40-vote-on-proposals", "60-describe-hotspots"].map((d) => join(root, d)).join(":");
  const areaEnv = area ? { EXIT12N_AREA: area, ...originOf(area) } : {};
  const api = start(join(root, ".venv/bin/python"), ["-m", "uvicorn", "serve_the_votes:app", "--port", String(apiPort), "--host", "127.0.0.1", "--app-dir", "40-vote-on-proposals", "--ws", "websockets", "--log-level", "warning"],
    { PYTHONPATH: pythonPath, EXIT12N_DB_PATH: join(tmp, "votes.sqlite"), EXIT12N_DATABASE_URL: "", VOICE_LOG_READ_KEY: key, EXIT12N_VOICE_LOG: "on", EXIT12N_BUILD: "the-quick-gate", DECIDE_PER_CLIENT_PER_MIN: "600", ...areaEnv });
  const apiUrl = `http://127.0.0.1:${apiPort}/api`;
  const web = start("node", [join(root, "check-it-works/04-serve-a-build.mjs"), "--dist", dist, "--port", String(webPort), "--base", "/site/", "--api", apiUrl]);
  const url = `http://127.0.0.1:${webPort}/site/`;
  await Promise.all([up("scratch API", `${apiUrl}/health`, api), up("build server", `${url}build.json`, web)]);

  const run = (name, argv) => { const t = Date.now(); const p = start("node", [join(root, "check-it-works", name), ...argv, "--gl", gl]); return p.done.then((code) => ({ name, code, s: (Date.now() - t) / 1000, text: p.log() })); };
  const local = ["--url", url, "--api", apiUrl];
  const results = await Promise.all([
    run("74-speak-a-command.mjs", [...local, "--out", `${shots}-74.png`]),
    run("76-find-a-place-by-voice.mjs", [...local, "--out", `${shots}-76.png`]),
    run("77-log-what-was-said.mjs", [...local, "--key", key, "--out", `${shots}-77.png`]),
    run("79-load-through-the-loader.mjs", ["--dist", dist, "--pointer", opt("--pointer"), ...site, "--out", `${shots}-79.png`]),
    run("79-load-through-the-loader.mjs", ["--dist", dist, "--pointer", opt("--pointer"), ...site, "--fail-the-stylesheet", "--out", `${shots}-79-no-stylesheet.png`]).then((r) => ({ ...r, name: "79 with the stylesheet refused" })),
    // (about 30 s, beside 76's two minutes and more: it adds nothing to the hold of the headless lock)
    run("79-load-through-the-loader.mjs", ["--dist", dist, "--pointer", opt("--pointer"), ...site, "--slow-the-script", "--out", `${shots}-79-slow-script.png`]).then((r) => ({ ...r, name: "79 with the script slow" })),
  ]);
  ok = results.every((r) => r.code === 0);
  for (const r of results) {
    const lines = r.text.split("\n").filter((l) => /PASS|FAIL|loaded in|stopped/.test(l));
    console.log(`${r.name}: ${r.code === 0 ? "PASS" : "FAIL"} in ${r.s.toFixed(1)} s${r.code === 0 ? ` (${lines.filter((l) => l.includes("PASS")).length} verdicts)` : `\n  ${lines.filter((l) => !l.includes(": PASS")).join("\n  ").slice(0, 2500)}`}`);
  }
} catch (e) {
  console.log(`The quick gate's headless stage: FAIL (stopped: ${String(e?.message ?? e)})`);
} finally {
  for (const c of children) if (c.exitCode === null) c.kill("SIGTERM");
  await new Promise((r) => setTimeout(r, 300));
  for (const c of children) if (c.exitCode === null) c.kill("SIGKILL");
  if (tmp) rmSync(tmp, { recursive: true, force: true });
}
console.log(`The quick gate's headless stage: ${ok ? "PASS" : "FAIL"} in ${((Date.now() - started) / 1000).toFixed(1)} s`);
process.exit(ok ? 0 : 1);

/** The area's origin, as the deploy gives it to the API (which has no data folders): EXIT12N_CENTER_LAT and _LON. */
function originOf(key) {
  const o = JSON.parse(readFileSync(join(root, "10-fetch-the-ground/areas", `${key}.json`), "utf8")).origin;
  return { EXIT12N_CENTER_LAT: String(o.lat), EXIT12N_CENTER_LON: String(o.lon) };
}
