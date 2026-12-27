import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
  it("are Riverside (the light gate since 11/24), Exit 12N's staging (its branch, the light gate) and Exit 12N itself (main, only on a go)", () => {
    expect(lane.envs.riverside).toEqual({ folder: "riverside", area: "riverside-85-120", apiService: "exit12n-api-riverside", gate: "light", voiceLog: true });
    expect(lane.envs.staging).toEqual({ folder: "exit12n-staging", area: "", apiService: "exit12n-api-staging", voiceLog: true, branch: "staging", gate: "light", site: "newer" });
    expect(lane.envs.production).toEqual({ folder: "exit12n", area: "", apiService: "exit12n-api", voiceLog: true, branch: "main", confirm: true, site: "newer" });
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

describe("an ordinary publish", () => {
  // The script run for real against a site repository of the test's own (a bare origin and a checkout of it in a
  // temporary folder), as the Actions run it: nothing here reaches GitHub, Google or the site.
  const git = (cwd: string, ...args: string[]) => {
    const r = spawnSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" } });
    if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
    return r.stdout;
  };
  function world() {
    const root = mkdtempSync(join(tmpdir(), "exit12n-publish-test-"));
    const origin = join(root, "origin.git"), site = join(root, "site"), dist = join(root, "dist");
    git(root, "init", "-q", "--bare", "-b", "main", origin);
    git(root, "clone", "-q", origin, site);
    writeFileSync(join(site, "README.md"), "the site\n");
    git(site, "add", "README.md"); git(site, "commit", "-q", "-m", "the site"); git(site, "push", "-q", "origin", "HEAD:main"); git(site, "branch", "-q", "-u", "origin/main");
    mkdirSync(join(dist, "assets"), { recursive: true });
    writeFileSync(join(dist, "index.html"), "<!doctype html><title>Exit 12N</title>");
    writeFileSync(join(dist, "assets", "index-a.js"), "export {};");
    writeFileSync(join(dist, "build.json"), JSON.stringify({ build: "20261120T000000Z-abc1234", entry: "assets/index-a.js", css: [], integrity: {}, env: "staging", commit: "abc1234".padEnd(40, "0"), area: "" }, null, 1));
    const publish = (env: Record<string, string>) => spawnSync("bash", [join(HERE, "30-publish-the-site.sh"), "--env", "staging"], { encoding: "utf8",
      env: { ...process.env, EXIT12N_DIST: dist, EXIT12N_SITE_REPO: site, GITHUB_ACTIONS: "true", EXIT12N_SITE_COPY: "", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com", ...env } });
    const published = () => JSON.parse(git(origin, "show", "main:exit12n-staging/build.json")) as { build: string; publishedAt?: string };
    return { root, publish, published, dist };
  }

  it("says when it was made, in the site's build.json and nowhere in dist/: that time is how a deploy by the Actions shows over an older pointer", () => {
    const w = world();
    try {
      const before = Date.now();
      const ran = w.publish({});
      expect(ran.status, ran.stdout + ran.stderr).toBe(0);
      const said = w.published();
      expect(said.build).toBe("20261120T000000Z-abc1234");
      expect(said.publishedAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
      expect(Date.parse(said.publishedAt!)).toBeGreaterThanOrEqual(before - 1000);
      expect(Date.parse(said.publishedAt!)).toBeLessThanOrEqual(Date.now() + 1000);
      expect(readFileSync(join(w.dist, "build.json"), "utf8")).not.toContain("publishedAt"); // what was built is not touched
    } finally { rmSync(w.root, { recursive: true, force: true }); }
  }, 30_000);

  it("says no time when it is the fast lane's own site copy (a ship's, or a rollback's): the pointer that names that build stays the later word", () => {
    const w = world();
    try {
      expect(w.publish({}).status).toBe(0);
      expect(w.published().publishedAt).toBeTruthy();
      const ran = w.publish({ EXIT12N_SITE_COPY: "1" }); // over a deploy by the Actions: its time goes with it
      expect(ran.status, ran.stdout + ran.stderr).toBe(0);
      expect(w.published().publishedAt).toBeUndefined();
    } finally { rmSync(w.root, { recursive: true, force: true }); }
  }, 30_000);

  // dist/ is whatever was built last: on 12/26 a publish of Pere Marquette sent out the morning's build again, because the
  // evening's had not been built. The script is run here from a checkout of its own, so its dist/ and its HEAD are the test's.
  function checkout() {
    const w = world(), repo = join(w.root, "exit12n"), steps = join(repo, "70-deploy-the-prototype");
    mkdirSync(steps, { recursive: true });
    for (const f of ["30-publish-the-site.sh", "fast-lane.json"]) copyFileSync(join(HERE, f), join(steps, f));
    git(repo, "init", "-q", "-b", "main"); git(repo, "add", "."); git(repo, "commit", "-q", "-m", "the code");
    const head = git(repo, "rev-parse", "HEAD").trim(), other = "abc1234".padEnd(40, "0");
    const build = (commit: string | undefined) => {
      const dist = join(repo, "dist");
      mkdirSync(join(dist, "assets"), { recursive: true });
      writeFileSync(join(dist, "index.html"), "<!doctype html><title>Exit 12N</title>");
      writeFileSync(join(dist, "assets", "index-a.js"), "export {};");
      writeFileSync(join(dist, "build.json"), JSON.stringify({ build: "20261120T000000Z-a", entry: "assets/index-a.js", css: [], integrity: {}, env: "staging", commit, area: "" }));
      return dist;
    };
    const site = join(w.root, "site"), was = git(site, "rev-parse", "HEAD");
    const publish = (env: Record<string, string> = {}) => {
      const ran = spawnSync("bash", [join(steps, "30-publish-the-site.sh"), "--env", "staging"], { encoding: "utf8",
        env: { ...process.env, EXIT12N_DIST: "", EXIT12N_SITE_REPO: site, GITHUB_ACTIONS: "true", EXIT12N_SITE_COPY: "", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com", ...env } });
      return { status: ran.status, said: ran.stdout + ran.stderr };
    };
    const untouched = () => git(site, "rev-parse", "HEAD") === was && git(site, "status", "--porcelain") === "" && git(join(w.root, "origin.git"), "rev-parse", "main") === was;
    return { ...w, head, other, build, publish, untouched, site };
  }

  it("refuses a dist/ built from another commit, or that names none, before it touches anything, and says what to run", () => {
    const c = checkout();
    try {
      for (const [commit, named] of [[c.other, "abc1234"], [undefined, "no commit"]] as const) for (const EXIT12N_SITE_COPY of ["", "1"]) {
        c.build(commit);
        const { status, said } = c.publish({ EXIT12N_SITE_COPY, GITHUB_ACTIONS: "" });   // as on a laptop: the refusal comes before the Map Tiles key
        expect(status, said).toBe(1);
        expect(said).toContain(named); expect(said).toContain(c.head.slice(0, 7));
        expect(said).toContain("10-build-the-client.sh --env staging");
        expect(said).not.toContain("Map Tiles");
        expect(c.untouched()).toBe(true);
      }
    } finally { rmSync(c.root, { recursive: true, force: true }); }
  }, 30_000);

  it("publishes a dist/ built from the commit checked out, as the Actions and a ship's site copy do", () => {
    const c = checkout();
    try {
      c.build(c.head);
      for (const EXIT12N_SITE_COPY of ["", "1"]) { const { status, said } = c.publish({ EXIT12N_SITE_COPY }); expect(status, said).toBe(0); }
      expect(git(c.site, "log", "--format=%B", "-2")).toContain(`Built from exit12n ${c.head.slice(0, 7)}`);
    } finally { rmSync(c.root, { recursive: true, force: true }); }
  }, 30_000);

  it("publishes a rollback's build (EXIT12N_DIST), whose commit is never the one checked out, and does not name HEAD for one that names none", () => {
    for (const [commit, named] of [["abc1234".padEnd(40, "0"), "abc1234"], [undefined, "unknown"]] as const) {
      const c = checkout();
      try {
        const { status, said } = c.publish({ EXIT12N_DIST: c.build(commit), EXIT12N_SITE_COPY: "1" });
        expect(status, said).toBe(0);
        expect(git(c.site, "log", "--format=%B", "-1")).toContain(`Built from exit12n ${named}`);
      } finally { rmSync(c.root, { recursive: true, force: true }); }
    }
  }, 30_000);
});
