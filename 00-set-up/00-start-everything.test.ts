// The start script refuses to report an API it did not start: a port someone else holds stops it with a message.
// Locally it also starts a few simulated neighbours (EXIT12N_NEIGHBOURS, 0 turns them off), and a SIGTERM to the
// script alone stops every child it started.
import { describe, expect, it } from "vitest";
import { execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createServer, type AddressInfo, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./00-start-everything.sh", import.meta.url));
const ROOT = fileURLToPath(new URL("../", import.meta.url));
const READY = existsSync(`${ROOT}.venv/bin/python`) && existsSync(`${ROOT}node_modules`) && existsSync(`${ROOT}10-fetch-the-ground/data/site.json`);

const listen = (host: string) => new Promise<Server>((ok) => { const s = createServer(); s.listen(0, host, () => ok(s)); });
const portOf = (s: Server) => (s.address() as AddressInfo).port;

/** Run the start script with these ports; give up (and kill its whole group) after `ms`. */
function start(env: Record<string, string>, ms: number): Promise<{ code: number | null; out: string }> {
  return new Promise((ok) => {
    const child = spawn("bash", [SCRIPT], { cwd: ROOT, detached: true, env: { ...process.env, ...env } });
    let out = "";
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { out += d; });
    const timer = setTimeout(() => { try { process.kill(-child.pid!, "SIGTERM"); } catch { /* gone */ } }, ms);
    child.on("exit", (code) => { clearTimeout(timer); ok({ code, out }); });
  });
}

/** The commands still running in this process group. */
function groupCommands(pgid: number): string[] {
  const out = execFileSync("ps", ["-A", "-o", "pgid=,command="], { encoding: "utf8" });
  return out.split("\n").map((l) => l.trim()).filter((l) => l.split(/\s+/)[0] === String(pgid)).map((l) => l.replace(/^\d+\s+/, ""));
}
const pythons = (cmds: string[]) => cmds.filter((c) => /\.venv\/bin\/python|python3?\.\d+|\/python /.test(c) || /^\S*python\S*\s/.test(c));

/** Start the script on free ports, wait for the dev server's URL, note the python children, then SIGTERM the
 *  script alone (not its group) and see what is left of the group after a few seconds. */
async function startAndStop(neighbours: string): Promise<{ out: string; pythonsUp: string[]; leftAfter: string[] }> {
  const [api, web] = [await listen("127.0.0.1"), await listen("127.0.0.1")];
  const ports = [portOf(api), portOf(web)].map(String);
  await Promise.all([api, web].map((s) => new Promise((r) => s.close(r))));
  const child = spawn("bash", [SCRIPT], { cwd: ROOT, detached: true, env: { ...process.env, EXIT12N_API_PORT: ports[0], EXIT12N_WEB_PORT: ports[1],
    TALES_BASE_URL: "http://127.0.0.1:9", EXIT12N_DB_PATH: join(tmpdir(), `exit12n-start-test-${process.pid}-${neighbours}.sqlite`), EXIT12N_NEIGHBOURS: neighbours } });
  let out = "";
  child.stdout.on("data", (d) => { out += d; });
  child.stderr.on("data", (d) => { out += d; });
  const pgid = child.pid!;
  try {
    const t0 = Date.now();
    while (!/Local:.*http/.test(out) && Date.now() - t0 < 30_000 && child.exitCode === null) await new Promise((r) => setTimeout(r, 200));
    await new Promise((r) => setTimeout(r, 1500)); // the neighbours start before Vite; give their interpreter a moment
    const pythonsUp = pythons(groupCommands(pgid));
    process.kill(pgid, "SIGTERM");
    await new Promise((r) => setTimeout(r, 4000));
    return { out, pythonsUp, leftAfter: groupCommands(pgid) };
  } finally {
    try { process.kill(-pgid, "SIGKILL"); } catch { /* gone */ }
  }
}

describe.skipIf(!READY)("00-start-everything.sh", () => {
  it("starts EXIT12N_NEIGHBOURS simulated neighbours as one more python child, and a SIGTERM stops them all", async () => {
    const r = await startAndStop("2");
    expect(r.out).toMatch(/== 2 neighbours circling the ramp \(EXIT12N_NEIGHBOURS=0 turns them off\)/);
    expect(r.pythonsUp.filter((c) => c.includes("60-simulate-the-neighbours.py"))).toHaveLength(1);
    expect(r.pythonsUp.find((c) => c.includes("60-simulate-the-neighbours.py"))).toMatch(/--agents 2\b.*|--url ws:\/\/127\.0\.0\.1:\d+\/api\/live/);
    expect(r.pythonsUp).toHaveLength(2); // the API and the neighbours (no fake Tales: a non-default TALES_BASE_URL)
    expect(r.leftAfter).toEqual([]);
  }, 60_000);

  it("starts no neighbours with EXIT12N_NEIGHBOURS=0", async () => {
    const r = await startAndStop("0");
    expect(r.out).toMatch(/== API on/);
    expect(r.out).not.toMatch(/neighbours circling/);
    expect(r.pythonsUp.filter((c) => c.includes("60-simulate-the-neighbours.py"))).toHaveLength(0);
    expect(r.pythonsUp).toHaveLength(1);
    expect(r.leftAfter).toEqual([]);
  }, 60_000);

  it("exits 1 naming the port when another process already holds the API's", async () => {
    const taken = await listen("127.0.0.1");
    const free = await listen("127.0.0.1");
    const webPort = String(portOf(free));
    await new Promise((r) => free.close(r));
    try {
      // a non-default Tales URL so the fake room (shared :5151) is not started, and a database of its own should an API start
      const r = await start({ EXIT12N_API_PORT: String(portOf(taken)), EXIT12N_WEB_PORT: webPort, TALES_BASE_URL: "http://127.0.0.1:9",
        EXIT12N_DB_PATH: join(tmpdir(), `exit12n-start-test-${process.pid}.sqlite`) }, 20_000);
      expect(r.out).toMatch(new RegExp(`${portOf(taken)}.*(in use|answers)`));
      expect(r.out).not.toMatch(/== API on/);
      expect(r.code).toBe(1);
    } finally {
      taken.close();
    }
  }, 30_000);
});
