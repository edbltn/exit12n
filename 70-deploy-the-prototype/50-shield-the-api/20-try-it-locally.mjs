#!/usr/bin/env node
// Try the shield on this machine: the votes API with its origin lock on, the Worker in front of it under
// `wrangler dev` (workerd, Cloudflare's runtime, with its rate-limiting bindings simulated), and today's API
// (no secret, no limits) beside them for comparison. Then check what the shield promises and measure one burst:
//   1. a direct call is refused (403) and /api/health still answers; through the Worker the same call is let in
//   2. the API's CORS headers come back through the Worker unchanged, for a read and for a preflight
//   3. a live socket opens through the Worker and carries the API's announcements; a direct socket is refused
//   4. one address's burst: how much the Worker sheds (429) and how fast, against what the same burst does to
//      today's API (rows written, all of them answered) and to the API's own limits with no Worker in front
// Every server it starts is stopped when it ends. Node 22 or later (wrangler's own need, and the global WebSocket).
//
// Run:  node 70-deploy-the-prototype/50-shield-the-api/20-try-it-locally.mjs [--wrangler PATH] [--burst 1200]
//         [--concurrency 40] [--api-port 8321] [--worker-port 8322] [--plain-port 8323] [--limited-port 8324] [--out DIR]
// --wrangler is a wrangler binary (default `npx --yes wrangler@4.153.0`); nothing is deployed and no login is used.

import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const API_PORT = Number(arg("api-port", 8321));
const WORKER_PORT = Number(arg("worker-port", 8322));
const PLAIN_PORT = Number(arg("plain-port", 8323));
const LIMITED_PORT = Number(arg("limited-port", 8324));
const BURST = Number(arg("burst", 1200));
const CONCURRENCY = Number(arg("concurrency", 40));
const OUT = arg("out", mkdtempSync(join(tmpdir(), "exit12n-shield-")));
const RUN = mkdtempSync(join(OUT, "run-")); // this run's databases and Worker state: a fresh board every time
const TAG = RUN.slice(-6).toLowerCase().replace(/[^a-z0-9]/g, "x");
const SECRET = `local-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
const PAGE = "https://sphericalharmonics.org";
const WRANGLER = arg("wrangler", null);

if (typeof WebSocket === "undefined") {
  console.error("Node 22 or later is needed (the global WebSocket, and wrangler's own need)");
  process.exit(2);
}

const children = [];
function start(name, cmd, args, env, cwd) {
  const child = spawn(cmd, args, { cwd, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], detached: true });
  let log = "";
  child.stdout.on("data", (d) => (log += d));
  child.stderr.on("data", (d) => (log += d));
  children.push({ name, child, log: () => log });
  return child;
}
function stopAll() {
  for (const { child } of children) {
    try { process.kill(-child.pid, "SIGTERM"); } catch { /* already gone */ }
  }
}
/** Stop every server and wait (at most 10 s) until each has exited, so no port is left listening. */
async function stopAndWait() {
  const gone = children.map(({ child }) => (child.exitCode !== null || child.signalCode !== null ? null : new Promise((r) => child.once("exit", r))));
  stopAll();
  await Promise.race([Promise.all(gone), new Promise((r) => setTimeout(r, 10_000))]);
}
process.on("exit", stopAll);
process.on("SIGINT", () => process.exit(130));

async function waitFor(url, ms, init) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      const r = await fetch(url, init);
      if (r.status < 500) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  const logs = children.map((c) => `--- ${c.name}\n${c.log().slice(-2000)}`).join("\n");
  throw new Error(`${url} did not answer in ${ms} ms\n${logs}`);
}

const python = join(ROOT, ".venv/bin/python");
const serve = (port, env) => start(`api:${port}`, python, ["-c",
  `import runpy, uvicorn; runpy.run_path(${JSON.stringify(join(ROOT, "00-set-up/05-find-numbered-modules.py"))}); ` +
  `uvicorn.run("serve_the_votes:app", host="127.0.0.1", port=${port}, log_level="warning", ws="websockets-sansio")`], {
  PYTHONPATH: [join(ROOT, "40-vote-on-proposals"), join(ROOT, "60-describe-hotspots")].join(":"),
  EXIT12N_DB_PATH: join(RUN, `votes-${port}.sqlite`),
  EXIT12N_ALLOWED_ORIGINS: `${PAGE},http://localhost:5321`,
  EXIT12N_RATE_LIMITS: "off", // the API's own limits exempt this machine anyway; off so the Worker's are what is measured
  ...env,
}, ROOT);

const results = [];
const check = (ok, line) => {
  results.push({ ok, line });
  console.log(`${ok ? "PASS" : "FAIL"} ${line}`);
};

async function burst(base, label, path, init) {
  const codes = new Map();
  let next = 0;
  const t0 = performance.now();
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (next < BURST) {
      const i = next++;
      let code;
      try {
        const r = await fetch(`${base}${path(i)}`, init(i));
        code = r.status;
        await r.arrayBuffer();
      } catch {
        code = "error";
      }
      codes.set(code, (codes.get(code) ?? 0) + 1);
    }
  }));
  const s = (performance.now() - t0) / 1000;
  const shed = codes.get(429) ?? 0;
  const row = { label, requests: BURST, seconds: +s.toFixed(2), perSecond: Math.round(BURST / s), shedPerSecond: Math.round(shed / s), codes: Object.fromEntries(codes) };
  console.log(`     ${label}: ${BURST} in ${row.seconds} s (${row.perSecond}/s), answers ${JSON.stringify(row.codes)}${shed ? `, shed ${row.shedPerSecond}/s` : ""}`);
  return row;
}

const drawing = (i, tag) => JSON.stringify({ id: `flood-${TAG}-${tag}-${String(i).padStart(6, "0")}`, kind: "point", typeId: "add-tree", widthM: 1.5, shape: "circle", color: "#6f9b2c", coords: [[1 + (i % 50), 2, 3.5]] });
const asPage = (extra = {}) => ({ Origin: PAGE, "X-Voter-Id": "voter-flood-0001", "Content-Type": "application/json", ...extra });
const count = async (base, headers) => (await (await fetch(`${base}/api/submissions`, { headers })).json()).length;

try {
  serve(API_PORT, { EXIT12N_ORIGIN_SECRET: SECRET });
  serve(PLAIN_PORT, {});
  serve(LIMITED_PORT, { EXIT12N_RATE_LIMITS: "everyone" }); // its own limits, this machine included
  const [cmd, ...pre] = WRANGLER ? [WRANGLER] : ["npx", "--yes", "wrangler@4.153.0"];
  start("worker", cmd, [...pre, "dev", "--port", String(WORKER_PORT), "--ip", "127.0.0.1", "--var", `ORIGIN:http://127.0.0.1:${API_PORT}`,
    "--var", `ORIGIN_SECRET:${SECRET}`, "--persist-to", join(RUN, "wrangler-state"), "--log-level", "warn"],
    { WRANGLER_SEND_METRICS: "false", CI: "1" }, HERE);
  const api = `http://127.0.0.1:${API_PORT}`, worker = `http://127.0.0.1:${WORKER_PORT}`, plain = `http://127.0.0.1:${PLAIN_PORT}`;
  const limited = `http://127.0.0.1:${LIMITED_PORT}`;
  await waitFor(`${api}/api/health`, 20_000);
  await waitFor(`${plain}/api/health`, 20_000);
  await waitFor(`${limited}/api/health`, 20_000);
  await waitFor(`${worker}/api/health`, 60_000);

  // 1. the lock
  const direct = await fetch(`${api}/api/me`, { headers: asPage() });
  check(direct.status === 403, `a direct call to the locked API is refused: ${direct.status}`);
  const health = await fetch(`${api}/api/health`);
  check(health.status === 200, `/api/health answers directly: ${health.status}`);
  const via = await fetch(`${worker}/api/me`, { headers: asPage() });
  check(via.status === 200, `through the Worker (which adds the secret) the same call is let in: ${via.status}`);
  const said = await (await fetch(`${worker}/api/health`)).json();
  check(said.proxied === true, `/api/health through the Worker says proxied (what the deploy asks before locking): ${JSON.stringify(said)}`);
  const spoof = await fetch(`${api}/api/me`, { headers: asPage({ "X-Exit12n-Origin": "guess" }) });
  check(spoof.status === 403, `a guessed secret is refused: ${spoof.status}`);

  // 2. CORS unchanged: the locked API asked with the secret by hand, against the same request through the Worker
  const cors = (r) => Object.fromEntries([...r.headers].filter(([k]) => k.startsWith("access-control-") || k === "vary").sort());
  for (const [what, init] of [["a read", { headers: { Origin: PAGE } }],
    ["a preflight", { method: "OPTIONS", headers: { Origin: PAGE, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type,x-voter-id" } }]]) {
    const a = cors(await fetch(`${api}/api/submissions`, { ...init, headers: { ...init.headers, "X-Exit12n-Origin": SECRET } }));
    const b = cors(await fetch(`${worker}/api/submissions`, init));
    check(JSON.stringify(a) === JSON.stringify(b) && a["access-control-allow-origin"] === PAGE, `CORS headers unchanged through the Worker for ${what}: ${JSON.stringify(b)}`);
  }

  // 3. the live socket
  const heard = await new Promise((done) => {
    const ws = new WebSocket(`ws://127.0.0.1:${WORKER_PORT}/api/live?name=Shield`);
    const got = [];
    const timer = setTimeout(() => { ws.close(); done(got); }, 8000);
    ws.onmessage = async (e) => {
      const m = JSON.parse(String(e.data));
      got.push(m.t);
      if (m.t === "hello") {
        ws.send(JSON.stringify({ t: "view", minX: -600, minY: -600, maxX: 600, maxY: 600 }));
        await fetch(`${worker}/api/submissions`, { method: "POST", headers: asPage(), body: drawing(0, "socket") });
      }
      if (m.t === "placed") { clearTimeout(timer); ws.close(); done(got); }
    };
    ws.onerror = () => { clearTimeout(timer); done(got); };
  });
  check(heard.includes("hello") && heard.includes("placed"), `a live socket through the Worker opens and hears a drawing placed: ${heard.join(", ")}`);
  const refused = await new Promise((done) => {
    const ws = new WebSocket(`ws://127.0.0.1:${API_PORT}/api/live`);
    ws.onopen = () => { ws.close(); done(false); };
    ws.onerror = () => done(true);
    setTimeout(() => done(false), 5000);
  });
  check(refused, "a direct socket to the locked API is refused");

  // 4. one address's burst of new drawings, through the Worker and at today's API
  console.log(`     a burst of ${BURST} new drawings from one address, ${CONCURRENCY} at a time:`);
  await new Promise((r) => setTimeout(r, 10_500)); // a fresh rate-limit period
  const before = await count(worker, asPage());
  const shielded = await burst(worker, "through the Worker", () => "/api/submissions", (i) => ({ method: "POST", headers: asPage(), body: drawing(i, "w") }));
  const shieldedRows = (await count(api, { "X-Exit12n-Origin": SECRET })) - before;
  const plainBefore = await count(plain, {});
  const unprotected = await burst(plain, "today's API, no shield", () => "/api/submissions", (i) => ({ method: "POST", headers: asPage(), body: drawing(i, "p") }));
  const plainRows = (await count(plain, {})) - plainBefore;
  const own = await burst(limited, "the API's own limits, no Worker", () => "/api/submissions", (i) => ({ method: "POST", headers: asPage(), body: drawing(i, "l") }));
  const ownRows = await count(limited, {});
  const lockedDirect = await burst(api, "the locked API, called directly", () => "/api/submissions", (i) => ({ method: "POST", headers: asPage(), body: drawing(i, "d") }));
  console.log(`     rows the burst left: ${shieldedRows} through the Worker, ${ownRows} under the API's own limits, ${plainRows} on today's API`);
  check((shielded.codes[429] ?? 0) > 0 && shieldedRows <= 120 * 2, `the Worker limits the burst: ${shielded.codes[201] ?? 0} let in, ${shielded.codes[429] ?? 0} shed (${shielded.shedPerSecond}/s), ${shieldedRows} rows`);
  check((own.codes[429] ?? 0) > 0 && ownRows <= 300, `the API's own limits hold one address to its new-drawing rule: ${ownRows} rows, ${own.codes[429] ?? 0} shed (${own.shedPerSecond}/s)`);
  check((lockedDirect.codes[403] ?? 0) === BURST, `the locked API refuses every direct call in the burst: ${JSON.stringify(lockedDirect.codes)}`);
  check(plainRows === BURST, `for comparison, today's API writes every one: ${plainRows} rows`);

  await new Promise((r) => setTimeout(r, 10_500)); // a fresh period: the writes above counted towards every request too
  const reads = await burst(worker, "reads through the Worker, a fresh period", () => "/api/submissions", () => ({ headers: { Origin: PAGE } }));
  check((reads.codes[429] ?? 0) > 0 && (reads.codes[200] ?? 0) > 0, `a read burst is limited too: ${JSON.stringify(reads.codes)}`);

  writeFileSync(join(OUT, "shield-local.json"), JSON.stringify({ at: new Date().toISOString(), burst: BURST, concurrency: CONCURRENCY, shielded, shieldedRows, unprotected, plainRows, own, ownRows, lockedDirect, reads, results }, null, 2));
  console.log(`wrote ${join(OUT, "shield-local.json")}`);
} catch (e) {
  check(false, String(e?.stack ?? e));
} finally {
  await stopAndWait();
}
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `${failed} FAILED` : "all passed");
process.exit(failed ? 1 : 0);
