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

interface Answer { status: number; stdout: string; stderr: string; secrets: string[]; described: string[]; calls: string[]; env: Record<string, string>; deployed: boolean }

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
  fake("curl", `echo "curl $*" >> "${calls}"; echo '{"ok":true,"proxied":true}'`);
  const run = spawnSync("bash", [SCRIPT, "--env", env, "--deploy-only"], {
    env: { PATH: `${bin}:${process.env.PATH}`, HOME: process.env.HOME ?? root, ...vars },
    encoding: "utf8", timeout: 90_000,
  });
  const args = (() => { try { return readFileSync(shipped, "utf8").split("\n"); } catch { return []; } })();
  const at = args.indexOf("--set-secrets"), envAt = args.indexOf("--set-env-vars");
  const log = (() => { try { return readFileSync(calls, "utf8").split("\n"); } catch { return []; } })();
  return {
    status: run.status ?? -1, stdout: run.stdout, stderr: run.stderr,
    secrets: at >= 0 ? args[at + 1]!.split(",") : [],
    described: log.filter((l) => l.startsWith("secrets describe")).map((l) => l.split(" ")[2]!), calls: log.filter(Boolean),
    env: Object.fromEntries(envAt >= 0 ? args[envAt + 1]!.replace(/^\^\|\^/, "").split("|").map((pair) => { const i = pair.indexOf("="); return [pair.slice(0, i), pair.slice(i + 1)]; }) : []),
    deployed: log.some((l) => l.startsWith("run deploy")),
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
    const a = deploy("staging", { AUTH0_DOMAIN: "city.example.auth0.com", AUTH0_CLIENT_ID: "abc", AUTH0_CLIENT_SECRET_NAME: "the-client-secret" });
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
      "EXIT12N_ORIGIN_SECRET=exit12n-origin-secret:latest",
    ]);
    // with Auth0 set, production and Riverside still mount none: an opt-in needs the secret named
    const auth = { AUTH0_DOMAIN: "city.example.auth0.com", AUTH0_CLIENT_ID: "abc" };
    expect(deploy("production", auth).secrets).toEqual(prod.secrets);
    expect(names(deploy("riverside", auth))).not.toContain(SESSION);
  });
});

// Sign-in on a deployed API (2026-11-20): accounts are on where a session secret is mounted and the tenant is named. Then,
// and only then, the service is told the tenant, the client, where a login comes back to, the client secret (by the
// name of its Secret Manager secret, never its value) and who the admins are.
describe("the sign-in settings the API deploy passes", () => {
  const ON = { AUTH0_DOMAIN: "city.example.auth0.com", AUTH0_CLIENT_ID: "abc", AUTH0_CLIENT_SECRET_NAME: "the-client-secret" };
  const AUTH0 = ["AUTH0_DOMAIN", "AUTH0_CLIENT_ID", "AUTH0_REDIRECT_URI", "EXIT12N_ADMIN_EMAILS"];

  it("staging with accounts on: the tenant, the client, the callback on the service's own address, the client secret mounted by name", () => {
    const a = deploy("staging", ON);
    expect(a.status, a.stderr).toBe(0);
    expect(a.env).toMatchObject({ AUTH0_DOMAIN: "city.example.auth0.com", AUTH0_CLIENT_ID: "abc", AUTH0_REDIRECT_URI: "https://api.example.test/api/auth/callback" });
    expect(a.secrets).toContain("AUTH0_CLIENT_SECRET=the-client-secret:latest");
    expect(a.secrets).toContain(`${SESSION}=exit12n-staging-session-secret:latest`);
    expect(a.env).not.toHaveProperty("EXIT12N_ADMIN_EMAILS");   // no list, no admins
    expect(a.stdout).toMatch(/accounts are on for staging/i);
  });

  it("behind the shield a login comes back through the shield, where its cookie was set; a named callback wins", () => {
    expect(deploy("staging", { ...ON, EXIT12N_SHIELD_URL: "https://shield.example.test" }).env.AUTH0_REDIRECT_URI).toBe("https://shield.example.test/api/auth/callback");
    expect(deploy("staging", { ...ON, AUTH0_REDIRECT_URI: "https://named.example.test/api/auth/callback" }).env.AUTH0_REDIRECT_URI).toBe("https://named.example.test/api/auth/callback");
  });

  it("stops before deploying when accounts are on and no client secret is named", () => {
    const a = deploy("staging", { AUTH0_DOMAIN: ON.AUTH0_DOMAIN, AUTH0_CLIENT_ID: ON.AUTH0_CLIENT_ID });
    expect(a.status).not.toBe(0);
    expect(a.deployed).toBe(false);
    expect(a.stderr).toMatch(/AUTH0_CLIENT_SECRET_NAME/);
  });

  it("never takes the client secret as a value, and never prints it", () => {
    const a = deploy("staging", { ...ON, AUTH0_CLIENT_SECRET: "s3cr3t-value" });
    expect(a.status).not.toBe(0);
    expect(a.deployed).toBe(false);
    expect(a.stdout + a.stderr).not.toContain("s3cr3t-value");
    expect(a.stderr).toMatch(/AUTH0_CLIENT_SECRET_NAME/);
  });

  it("passes the admins once accounts are on: lower-cased, joined by semicolons (a comma would end the variable), never printed", () => {
    const a = deploy("staging", { ...ON, EXIT12N_ADMIN_EMAILS: " Boss@Example.org, second@example.org " });
    expect(a.status, a.stderr).toBe(0);
    expect(a.env.EXIT12N_ADMIN_EMAILS).toBe("boss@example.org;second@example.org");
    expect((a.stdout + a.stderr).toLowerCase()).not.toContain("boss@example.org");
    expect(a.stdout).toMatch(/2 explicitly listed admins/);
    const bad = deploy("staging", { ...ON, EXIT12N_ADMIN_EMAILS: "not-an-address" });
    expect(bad.status).not.toBe(0);
    expect(bad.deployed).toBe(false);
  });

  it("never deploys legacy domain-wide grants, even when an old setting is present", () => {
    const a = deploy("production", { ...ON, EXIT12N_ACCOUNTS_SESSION_SECRET: "exit12n-session-secret", EXIT12N_ADMIN_DOMAINS: " SphericalHarmonics.org " });
    expect(a.status, a.stderr).toBe(0);
    expect(a.env).not.toHaveProperty("EXIT12N_ADMIN_DOMAINS");
    expect(a.stdout).not.toMatch(/admin domain/);
    for (const bad of ["*.sphericalharmonics.org", "sphericalharmonics.org.", "eric@sphericalharmonics.org", "spherical harmonics=org"]) {
      const b = deploy("production", { ...ON, EXIT12N_ACCOUNTS_SESSION_SECRET: "exit12n-session-secret", EXIT12N_ADMIN_DOMAINS: bad });
      expect(b.status, b.stderr).toBe(0);
      expect(b.deployed).toBe(true);
      expect(b.env).not.toHaveProperty("EXIT12N_ADMIN_DOMAINS");
    }
    expect(deploy("staging", ON).env).not.toHaveProperty("EXIT12N_ADMIN_DOMAINS");   // unset, no domain makes an admin
  });

  it("passes none of it while accounts are off: production and Riverside with the tenant set, staging with half of it", () => {
    for (const a of [deploy("production", { ...ON, EXIT12N_ADMIN_EMAILS: "boss@example.org", EXIT12N_ADMIN_DOMAINS: "sphericalharmonics.org" }), deploy("riverside", ON), deploy("staging", { AUTH0_DOMAIN: ON.AUTH0_DOMAIN, EXIT12N_ADMIN_EMAILS: "boss@example.org" })]) {
      expect(a.status, a.stderr).toBe(0);
      for (const name of [...AUTH0, "EXIT12N_ADMIN_DOMAINS"]) expect(a.env).not.toHaveProperty(name);
      expect(names(a)).not.toContain("AUTH0_CLIENT_SECRET");
    }
  });

  it("production turns on by its own opt-in: its session secret named, with the tenant", () => {
    const a = deploy("production", { ...ON, EXIT12N_ACCOUNTS_SESSION_SECRET: "exit12n-session-secret", EXIT12N_ADMIN_EMAILS: "boss@example.org" });
    expect(a.status, a.stderr).toBe(0);
    expect(a.env).toMatchObject({ AUTH0_DOMAIN: ON.AUTH0_DOMAIN, AUTH0_CLIENT_ID: "abc", AUTH0_REDIRECT_URI: "https://api.example.test/api/auth/callback", EXIT12N_ADMIN_EMAILS: "boss@example.org" });
    expect(a.secrets).toEqual(expect.arrayContaining([`${SESSION}=exit12n-session-secret:latest`, "AUTH0_CLIENT_SECRET=the-client-secret:latest"]));
  });
});

describe("the origins the API deploy allows (exit12n.org is production's page since the domain handoff)", () => {
  it("production allows both origins, and its env list is delimited by | so the comma between them survives", () => {
    const a = deploy("production");
    expect(a.status, a.stderr).toBe(0);
    expect(a.env.EXIT12N_ALLOWED_ORIGINS).toBe("https://sphericalharmonics.org,https://exit12n.org");
  });
  it("staging and Riverside keep the old origin alone", () => {
    for (const env of ["staging", "riverside"]) {
      const a = deploy(env);
      expect(a.status, a.stderr).toBe(0);
      expect(a.env.EXIT12N_ALLOWED_ORIGINS).toBe("https://sphericalharmonics.org");
    }
  });
});

describe("a held-traffic canary", () => {
  it("keeps production traffic unchanged and checks the tagged revision", () => {
    const a = deploy("production", { EXIT12N_HOLD_TRAFFIC: "1" });
    expect(a.status, a.stderr).toBe(0);
    const deployCall = a.calls.find((call) => call.startsWith("run deploy"))!;
    expect(deployCall).toMatch(/--no-traffic/);
    expect(deployCall).toMatch(/--tag canary-/);
    expect(a.calls.some((call) => call.startsWith("run services update-traffic"))).toBe(false);
    expect(a.calls.some((call) => /https:\/\/canary-[^ ]+\/api\/health$/.test(call))).toBe(true);
  });

  it("keeps the ordinary deploy on latest traffic and its ordinary health address", () => {
    const script = readFileSync(SCRIPT, "utf8");
    expect(script).toMatch(/if \[ "\$HOLD_TRAFFIC" = 0 \]; then\n    gcloud run services update-traffic .*--to-latest/);
    expect(script).toMatch(/local health_url="\$URL"/);
  });
});

it("keeps the production shield and origin lock on when a manual deploy omits overrides", () => {
  const a = deploy("production");
  expect(a.status, a.stderr).toBe(0);
  expect(a.env.EXIT12N_ORIGIN_LOCK).toBe("on");
  expect(a.secrets).toContain("EXIT12N_ORIGIN_SECRET=exit12n-origin-secret:latest");
});
