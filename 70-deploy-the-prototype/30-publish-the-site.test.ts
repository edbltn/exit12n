import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Who may publish an environment's folder on the site. Riverside is the fast lane's alone: its phones load the build
// the pointer names, so a publish by hand would change nothing they see, and is refused. Exit 12N's staging and
// production are on the fast lane and are deployed by the Actions as well (.github/workflows/deploy.yml, unchanged):
// their loader takes the site's copy when it is the later publish, so the ordinary publish must go on working there.
// Both runs here stop before anything is copied, committed or pushed: the first at the refusal, the second at a dist/
// that is not there.
const HERE = fileURLToPath(new URL("./", import.meta.url));
const lane = JSON.parse(readFileSync(join(HERE, "fast-lane.json"), "utf8")) as { envs: Record<string, { folder: string; apiService: string; voiceLog?: boolean; branch?: string; gate?: string; confirm?: boolean; site?: string }> };
const publish = (env: string) => {
  const empty = mkdtempSync(join(tmpdir(), "exit12n-publish-test-"));
  const ran = spawnSync("bash", [join(HERE, "30-publish-the-site.sh"), "--env", env], { encoding: "utf8", env: { ...process.env, EXIT12N_DIST: empty, EXIT12N_SITE_COPY: "", EXIT12N_SITE_REPO: empty } });
  rmSync(empty, { recursive: true, force: true });
  return ran.stdout + ran.stderr;
};

describe("the fast lane's environments", () => {
  it("are Riverside as it was, Exit 12N's staging (its branch, the light gate) and Exit 12N itself (main, only on a go)", () => {
    expect(lane.envs.riverside).toEqual({ folder: "riverside", area: "riverside-85-120", apiService: "exit12n-api-riverside", voiceLog: true });
    expect(lane.envs.staging).toEqual({ folder: "exit12n-staging", area: "", apiService: "exit12n-api-staging", voiceLog: true, branch: "staging", gate: "light", site: "newer" });
    expect(lane.envs.production).toEqual({ folder: "exit12n", area: "", apiService: "exit12n-api", voiceLog: false, branch: "main", confirm: true, site: "newer" });
  });
  it("leave production guarded: no entry that serves /exit12n/ or exit12n-api ships without a go", () => {
    for (const [env, e] of Object.entries(lane.envs)) if (e.folder === "exit12n" || e.apiService === "exit12n-api") expect(e.confirm, env).toBe(true);
  });
});

describe("publishing the site by hand", () => {
  it("is refused for Riverside, which only the fast lane publishes", () => {
    expect(publish("riverside")).toContain("riverside is published through the fast lane");
  });
  it("goes on for Exit 12N's staging and production, which the Actions publish too", () => {
    for (const env of ["staging", "production"]) {
      const said = publish(env);
      expect(said, env).not.toContain("published through the fast lane");
      expect(said, env).toContain("No dist/");
    }
  });
});
