// 36-publish-the-tactical-map.sh against a local repository standing in for edbltn/exit12n-site: Exit 12N Tactical goes into
// tactical/ and nothing else of the site changes; a build that is not Tactical's, or not for /tactical/, is refused.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "36-publish-the-tactical-map.sh");
const tmp = mkdtempSync(join(tmpdir(), "tactical-site-test-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const env = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
const git = (cwd: string, ...args: string[]) => spawnSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, ...env } });
const put = (root: string, files: Record<string, string>) => { for (const [p, c] of Object.entries(files)) { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), c); } };

const SITE = { "index.html": "front page", "map/index.html": "the map", "map/build.json": '{"build":"MAP"}', "results/index.html": "results", "final/index.html": "final", "CNAME": "exit12n.org\n" };
const TACTICAL = { "index.html": '<title>Exit 12N Tactical</title><link rel="canonical" href="https://exit12n.org/tactical/"> #handoff=', "build.json": '{"build":"TAC-1"}', "assets/t.js": "t" };

let n = 0;
function setup(build: Record<string, string>) {
  const dir = join(tmp, `case-${++n}`), seed = join(dir, "seed"), bare = join(dir, "site.git"), buildDir = join(dir, "build");
  mkdirSync(seed, { recursive: true });
  git(seed, "init", "-q", "-b", "main"); put(seed, SITE); git(seed, "add", "-A"); git(seed, "commit", "-q", "-m", "site");
  git(dir, "clone", "-q", "--bare", seed, bare);
  put(buildDir, build);
  return { dir, bare, buildDir, head: () => git(bare, "rev-parse", "main").stdout.trim() };
}
const run = (s: ReturnType<typeof setup>, ...args: string[]) => spawnSync("bash", [SCRIPT, ...args], { encoding: "utf8", timeout: 120_000, cwd: s.dir,
  env: { PATH: process.env.PATH, HOME: process.env.HOME, EXIT12N_TACTICAL_SITE_URL: `file://${s.bare}`, EXIT12N_TACTICAL_BUILD: s.buildDir, EXIT12N_TACTICAL_WORK: join(s.dir, "work"), GIT_CONFIG_GLOBAL: "/dev/null", ...env } });
const files = (s: ReturnType<typeof setup>) => { const d = join(s.dir, `check-${Math.random()}`); git(s.dir, "clone", "-q", s.bare, d); return d; };

describe("publishing Exit 12N Tactical at exit12n.org/tactical/", () => {
  it("a dry run commits tactical/ in its own clone and pushes nothing", () => {
    const s = setup(TACTICAL), before = s.head();
    const r = run(s);
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(r.stdout).toContain("not pushed");
    expect(s.head()).toBe(before);
  });
  it("--push adds one commit that holds tactical/ alone, and the map, the front page, results and final stay byte for byte", () => {
    const s = setup(TACTICAL), before = s.head();
    const r = run(s, "--push");
    expect(r.status, r.stderr + r.stdout).toBe(0);
    const changed = git(s.bare, "diff", "--name-only", before, "main").stdout.trim().split("\n");
    expect(changed.sort()).toEqual(["tactical/assets/t.js", "tactical/build.json", "tactical/index.html"]);
    const d = files(s);
    for (const [p, body] of Object.entries(SITE)) expect(readFileSync(join(d, p), "utf8"), p).toBe(body);
    expect(readFileSync(join(d, "tactical/build.json"), "utf8")).toBe('{"build":"TAC-1"}');
    expect(run(s, "--push").stdout).toContain("nothing to publish");
  });
  it("refuses a build that is not Tactical's: the map's own page, or one built for another path", () => {
    for (const page of ['<title>Exit 12N: edit the street in 3D</title><link rel="canonical" href="https://exit12n.org/tactical/"> #handoff=',
      '<title>Exit 12N Tactical</title><link rel="canonical" href="https://exit12n.org/map/"> #handoff=',
      '<title>Exit 12N Tactical</title><link rel="canonical" href="https://exit12n.org/tactical/">']) {
      const s = setup({ ...TACTICAL, "index.html": page }), before = s.head();
      const r = run(s, "--push");
      expect(r.status, page).not.toBe(0);
      expect(r.stderr).toContain("Refused");
      expect(s.head()).toBe(before);
    }
  });
  it("--final puts the final map in final/ alone and keeps the files the results pages read there", () => {
    const page = '<title>Exit 12N: the final map</title><link rel="canonical" href="https://exit12n.org/final/"> #handoff=';
    const s = setup({ ...TACTICAL, "index.html": page });
    expect(run(s, "--final", "--push").stderr).toContain("which the results pages read");   // a site without them is refused
    const work = files(s), kept = { "final/top-proposals.js": "js", "final/top-proposals.json": "{}", "final/final-ground.json": "{}" };
    put(work, { ...kept, "final/assets/old.js": "old" }); git(work, "add", "-A"); git(work, "commit", "-q", "-m", "kept"); git(work, "push", "-q", "origin", "main");
    const before = s.head(), r = run(s, "--final", "--push");
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(git(s.bare, "diff", "--name-only", "--no-renames", before, "main").stdout.trim().split("\n").sort()).toEqual(["final/assets/old.js", "final/assets/t.js", "final/build.json", "final/index.html"]);
    const d = files(s);
    for (const [p, body] of Object.entries(kept)) expect(readFileSync(join(d, p), "utf8"), p).toBe(body);
    expect(run(setup(TACTICAL), "--final", "--push").stderr).toContain("Refused");
  });
});
