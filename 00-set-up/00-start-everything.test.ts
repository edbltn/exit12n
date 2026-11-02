// The start script refuses to report an API it did not start: a port someone else holds stops it with a message.
import { describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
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

describe.skipIf(!READY)("00-start-everything.sh", () => {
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
