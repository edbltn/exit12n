import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

// The API deploy, run from its first line to the `gcloud run deploy` it ends in, with a gcloud and a curl of the test's own:
// what it mounts as secrets for each environment. The fake gcloud answers every `secrets describe` the way the Actions'
// deployer does, PERMISSION_DENIED (it can mount a secret it cannot describe), so a mount can never rest on a lookup.
// Nothing here reaches Google.
const SCRIPT = fileURLToPath(new URL("./20-deploy-the-api.sh", import.meta.url));
const roots: string[] = [];
afterAll(() => { for (const r of roots) rmSync(r, { recursive: true, force: true }); });

interface Answer { status: number; stdout: string; stderr: string; secrets: string[]; described: string[] }

function deploy(env: string, vars: Record<string, string> = {}): Answer {
  const root = mkdtempSync(join(tmpdir(), "exit12n-deploy-test-"));
  roots.push(root);
  const bin = join(root, "bin"), calls = join(root, "calls.log"), shipped = join(root, "deploy-args.log");
  mkdirSync(bin);
  const fake = (name: string, body: string) => { writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`); chmodSync(join(bin, name), 0o755); };
  fake("gcloud", `
echo "$*" >> "${calls}"
case "$1 $2" in
  "run deploy") printf '%s\\n' "$@" > "${shipped}" ;;
  "secrets describe") echo "ERROR: (gcloud.secrets.describe) PERMISSION_DENIED: the deployer may not read secrets" >&2; exit 1 ;;
  "run services")
    case "$*" in *"value(status.url)"*) echo https://api.example.test ;; *"services describe"*) exit 1 ;; esac ;;   # no service before this one; its address after
esac
exit 0`);
  fake("curl", `echo '{"ok":true}'`);
  const run = spawnSync("bash", [SCRIPT, "--env", env, "--deploy-only"], {
    env: { PATH: `${bin}:${process.env.PATH}`, HOME: process.env.HOME ?? root, ...vars },
    encoding: "utf8", timeout: 90_000,
  });
  const args = (() => { try { return readFileSync(shipped, "utf8").split("\n"); } catch { return []; } })();
  const at = args.indexOf("--set-secrets");
  const log = (() => { try { return readFileSync(calls, "utf8").split("\n"); } catch { return []; } })();
  return {
    status: run.status ?? -1, stdout: run.stdout, stderr: run.stderr,
    secrets: at >= 0 ? args[at + 1]!.split(",") : [],
    described: log.filter((l) => l.startsWith("secrets describe")).map((l) => l.split(" ")[2]!),
  };
}

const names = (a: Answer) => a.secrets.map((s) => s.split("=")[0]);
const SESSION = "EXIT12N_SESSION_SECRET";

describe("the session secret the API deploy mounts", () => {
  it("is not mounted on staging while accounts are off, and the deploy says so (the deployer cannot describe the secret)", () => {
    const a = deploy("staging");
    expect(a.status, a.stderr).toBe(0);
    expect(a.secrets.length).toBeGreaterThan(0);
    expect(names(a)).not.toContain(SESSION);
    expect(a.described).not.toContain("exit12n-staging-session-secret");
    expect(a.stdout + a.stderr).toMatch(/accounts are off on staging/i);
  });

  it("is not mounted on a half-set Auth0 (a domain without a client, or the client alone)", () => {
    expect(names(deploy("staging", { AUTH0_DOMAIN: "city.example.auth0.com" }))).not.toContain(SESSION);
    expect(names(deploy("staging", { AUTH0_CLIENT_ID: "abc" }))).not.toContain(SESSION);
  });

  it("is mounted on staging once its Auth0 domain and client are both set", () => {
    const a = deploy("staging", { AUTH0_DOMAIN: "city.example.auth0.com", AUTH0_CLIENT_ID: "abc" });
    expect(a.status, a.stderr).toBe(0);
    expect(a.secrets).toContain(`${SESSION}=exit12n-staging-session-secret:latest`);
  });

  it("is mounted wherever a secret is named, and staging's own name gives way to it", () => {
    expect(deploy("production", { EXIT12N_ACCOUNTS_SESSION_SECRET: "prod-key" }).secrets).toContain(`${SESSION}=prod-key:latest`);
    expect(deploy("staging", { EXIT12N_ACCOUNTS_SESSION_SECRET: "chosen" }).secrets).toContain(`${SESSION}=chosen:latest`);
  });

  it("leaves production's and Riverside's mounts as they were: the database, the salt, the model's token and the voice log's key", () => {
    const prod = deploy("production");
    expect(prod.status, prod.stderr).toBe(0);
    expect(prod.secrets).toEqual([
      "EXIT12N_DATABASE_URL=exit12n-database-url:latest", "VOTE_IDENTITY_SALT=exit12n-identity-salt:latest",
      "CLOUDFLARE_API_TOKEN=cloudflare-ai-token-prod:latest", "VOICE_LOG_READ_KEY=exit12n-voice-log-key:latest",
    ]);
    // with Auth0 set, production and Riverside still mount none: an opt-in needs the secret named
    const auth = { AUTH0_DOMAIN: "city.example.auth0.com", AUTH0_CLIENT_ID: "abc" };
    expect(deploy("production", auth).secrets).toEqual(prod.secrets);
    expect(names(deploy("riverside", auth))).not.toContain(SESSION);
  });
});
