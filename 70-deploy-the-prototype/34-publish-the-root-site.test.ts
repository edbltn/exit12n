// 34-publish-the-root-site.sh against a local repository standing in for edbltn/exit12n-site: the front page replaces the app at
// the root, the app is published under map/, the app's old root files stay until a later publish retires them, and results/, final/, CNAME, .nojekyll and
// README.md are never touched.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync, copyFileSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), "34-publish-the-root-site.sh");
const tmp = mkdtempSync(join(tmpdir(), "root-site-test-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const sh = (cwd: string, ...args: string[]) => spawnSync("git", args, { cwd, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
const put = (root: string, files: Record<string, string>) => { for (const [p, c] of Object.entries(files)) { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), c); } };

const PROTECTED = { "proposals/index.html": "proposal list", "proposals/list.csv": "proposal data", "results/index.html": "results r6d", "results/fonts/a.woff2": "font", "final/index.html": "final map", "final/assets/x.js": "x", "tactical/index.html": "tactical map", "tactical/assets/t.js": "t", "CNAME": "exit12n.org\n", ".nojekyll": "", "README.md": "site readme", "404.html": "not found" };
const OLD_APP = { "index.html": "old app page #handoff=", "404.html": "old app 404", "build.json": '{"build":"OLD"}', "assets/old.js": "old", "draco/d.js": "d", "10-fetch-the-ground/a.json": "1", "15-scan-the-structures/s.json": "1", "data-manifest.json": "{}" };

let n = 0;
/** A site (bare repository with `site` files committed) and a build folder; returns where they are. */
function setup(site: Record<string, string>, build: Record<string, string>, front: Record<string, string> = FRONT) {
  const dir = join(tmp, `case-${++n}`);
  const bare = join(dir, "site.git"), seed = join(dir, "seed"), buildDir = join(dir, "build");
  mkdirSync(seed, { recursive: true });
  const source = join(dir, "source"), script = join(source, "70-deploy-the-prototype/34-publish-the-root-site.sh");
  mkdirSync(dirname(script), { recursive: true }); copyFileSync(SCRIPT, script);
  put(source, { "70-deploy-the-prototype/50-shield-the-api/production-endpoint.json": readFileSync(join(dirname(SCRIPT), "50-shield-the-api/production-endpoint.json"), "utf8") });
  sh(source, "init", "-q", "-b", "main"); sh(source, "add", "-A"); sh(source, "commit", "-q", "-m", "source baseline");
  const baseline = sh(source, "rev-parse", "HEAD").stdout.trim();
  sh(seed, "init", "-q", "-b", "main"); put(seed, site); sh(seed, "add", "-A"); sh(seed, "commit", "-q", "-m", `site\n\nBuilt from edbltn/exit12n ${baseline} by 70-deploy-the-prototype/34-publish-the-root-site.sh.`);
  sh(dir, "clone", "-q", "--bare", seed, bare);
  put(buildDir, build);
  const frontDir = join(dir, "front"); put(frontDir, front);
  return { dir, bare, buildDir, frontDir, source, script, head: () => sh(bare, "rev-parse", "main").stdout.trim() };
}
const NEW_APP = { "index.html": '<link rel="canonical" href="https://exit12n.org/map/"> new app page #handoff=', "build.json": '{"build":"NEW-1"}', "assets/new.js": "new", "draco/d.js": "d", "10-fetch-the-ground/a.json": "2", "data-manifest.json": "{}" };
const FRONT = { "index.html": "front page #handoff= location.replace(go) /map/", "404.html": "not found #handoff= location.replace(go) /map/", "logo.png": "png", "style/site.css": "css", "data/index.html": "data" };
function run(s: ReturnType<typeof setup>, ...args: string[]) {
  return runWithEnv(s, {}, ...args);
}
function runWithEnv(s: ReturnType<typeof setup>, extra: Record<string, string>, ...args: string[]) {
  return spawnSync("bash", [s.script, ...args], { encoding: "utf8", timeout: 120_000,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, EXIT12N_ROOT_SITE_URL: `file://${s.bare}`, EXIT12N_ROOT_BUILD: s.buildDir, EXIT12N_ROOT_FRONT: s.frontDir, EXIT12N_ROOT_WORK: join(s.dir, "work"), GIT_CONFIG_GLOBAL: "/dev/null", ...extra } });
}
const checkout = (s: ReturnType<typeof setup>) => { const d = join(s.dir, "check"); sh(s.dir, "clone", "-q", s.bare, d); return d; };


function changeSource(s: ReturnType<typeof setup>, path: string) {
  put(s.source, { [path]: "changed" });
  sh(s.source, "add", "-A"); sh(s.source, "commit", "-q", "-m", "change source");
}
function comparison(s: ReturnType<typeof setup>, name = "compare-poster-vs-local.png", fresh = true) {
  const path = join(s.dir, name);
  writeFileSync(path, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4//8/AAX+Av4N70a4AAAAAElFTkSuQmCC", "base64"));
  const time = fresh ? Date.now() / 1000 + 5 : 1; utimesSync(path, time, time);
  return path;
}
describe("visual comparison guard", () => {
  it("refuses a visual change without a comparison before cloning the site", () => {
    const s = setup({ ...OLD_APP, ...PROTECTED }, NEW_APP); changeSource(s, "80-introduce-the-site/style/site.css");
    const before = s.head(), r = run(s, "--push");
    expect(r.status).not.toBe(0); expect(r.stderr).toMatch(/PUBLISH_COMPARE_IMAGE/);
    expect(s.head()).toBe(before); expect(existsSync(join(s.dir, "work/site"))).toBe(false);
  });
  it("refuses an old image, a wrong name, and non-PNG content", () => {
    for (const kind of ["old", "name", "content"]) {
      const s = setup({ ...OLD_APP, ...PROTECTED }, NEW_APP); changeSource(s, "80-introduce-the-site/20-front-page.html");
      const image = comparison(s, kind === "name" ? "wrong.png" : undefined, kind !== "old");
      if (kind === "content") writeFileSync(image, "not a PNG");
      const r = runWithEnv(s, { PUBLISH_COMPARE_IMAGE: image }, "--push");
      expect(r.status, kind).not.toBe(0); expect(r.stderr).toMatch(/PUBLISH_COMPARE_IMAGE/);
      expect(existsSync(join(s.dir, "work/site"))).toBe(false);
    }
  });
  it("accepts and records a fresh comparison", () => {
    const s = setup({ ...OLD_APP, ...PROTECTED }, NEW_APP); changeSource(s, "80-introduce-the-site/logo.png");
    const image = comparison(s), r = runWithEnv(s, { PUBLISH_COMPARE_IMAGE: image }, "--push");
    expect(r.status, r.stderr).toBe(0); expect(r.stdout).toContain(image);
    expect(sh(s.bare, "log", "-1", "--format=%B").stdout).toContain(image);
  });
  it("passes a non-visual source change without a comparison", () => {
    const s = setup({ ...OLD_APP, ...PROTECTED }, NEW_APP); changeSource(s, "README.md");
    const r = run(s, "--push"); expect(r.status, r.stderr).toBe(0);
  });
  it("records a one-line no-reference reason and rejects a multiline reason", () => {
    const s = setup({ ...OLD_APP, ...PROTECTED }, NEW_APP); changeSource(s, "80-introduce-the-site/20-front-page.html");
    expect(runWithEnv(s, { PUBLISH_NO_REFERENCE: "first line\nsecond line" }).status).not.toBe(0);
    const r = runWithEnv(s, { PUBLISH_NO_REFERENCE: "Original design" }, "--push");
    expect(r.status, r.stderr).toBe(0); expect(r.stdout).toContain("Original design");
    expect(sh(s.bare, "log", "-1", "--format=%B").stdout).toContain("Original design");
  });
});

describe("the root publish of exit12n.org", () => {
  it("a dry run says what it would replace, add and delete, and pushes nothing", () => {
    const s = setup({ ...OLD_APP, ...PROTECTED }, NEW_APP);
    const before = s.head();
    const r = run(s);
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(r.stdout).toMatch(/\d+ replaced, \d+ added, \d+ deleted/);
    expect(r.stdout).not.toMatch(/- assets\/old\.js/);
    expect(r.stdout).toMatch(/left in place/);
    expect(r.stdout).toMatch(/\+ map\/assets\/new\.js/);
    expect(r.stdout).toMatch(/~ index\.html/);
    expect(r.stdout).toContain("not pushed");
    expect(s.head()).toBe(before);
  });

  it("--push adds one commit: the front page at the root, the app under map/, the app's old root files still there, the protected paths byte for byte the same", () => {
    const s = setup({ ...OLD_APP, ...PROTECTED }, NEW_APP);
    const before = s.head();
    const r = run(s, "--push");
    expect(r.status, r.stderr + r.stdout).toBe(0);
    expect(s.head()).not.toBe(before);
    expect(sh(s.bare, "rev-list", "--count", `${before}..main`).stdout.trim()).toBe("1");
    const c = checkout(s);
    for (const [p, body] of Object.entries(PROTECTED)) if (p !== "404.html") expect(readFileSync(join(c, p), "utf8"), p).toBe(body);
    for (const [p, body] of Object.entries(FRONT)) expect(readFileSync(join(c, p), "utf8"), p).toBe(body);
    expect(readFileSync(join(c, "map/assets/new.js"), "utf8")).toBe("new");
    expect(readFileSync(join(c, "map/build.json"), "utf8")).toContain("NEW-1");
    for (const stays of ["assets/old.js", "build.json", "data-manifest.json", "draco/d.js", "10-fetch-the-ground/a.json", "15-scan-the-structures/s.json"]) expect(existsSync(join(c, stays)), stays).toBe(true);
    const touched = sh(s.bare, "diff", "--name-only", before, "main").stdout.split("\n").filter(Boolean);
    expect(touched.length).toBeGreaterThan(0);
    expect(touched.filter((p) => /^(results|final|tactical)\//.test(p) || ["CNAME", ".nojekyll", "README.md"].includes(p))).toEqual([]);
  });

  it("can retain existing files while replacing the current map and front page", () => {
    const s = setup({ ...OLD_APP, ...PROTECTED, "map/assets/previous.js": "previous map", "style/previous.css": "previous style", "data/previous.html": "previous data" }, NEW_APP);
    const before = s.head();
    const r = runWithEnv(s, { EXIT12N_RETAIN_EXISTING_FILES: "1" }, "--push");
    expect(r.status, r.stderr + r.stdout).toBe(0);
    const c = checkout(s);
    for (const p of ["map/assets/previous.js", "style/previous.css", "data/previous.html"]) expect(existsSync(join(c, p)), p).toBe(true);
    expect(readFileSync(join(c, "map/assets/new.js"), "utf8")).toBe("new");
    expect(sh(s.bare, "diff", "--diff-filter=D", "--name-only", before, "main").stdout.trim()).toBe("");
  });

  it("--retire-the-old-root, a later publish, deletes the old root files and nothing else", () => {
    const s = setup({ ...OLD_APP, ...PROTECTED }, NEW_APP);
    expect(run(s, "--push").status).toBe(0);
    const before = s.head();
    const r = run(s, "--push", "--retire-the-old-root");
    expect(r.status, r.stderr + r.stdout).toBe(0);
    const c = checkout(s);
    for (const gone of ["assets", "build.json", "data-manifest.json", "draco", "10-fetch-the-ground", "15-scan-the-structures"]) expect(existsSync(join(c, gone)), gone).toBe(false);
    for (const [p, body] of Object.entries(FRONT)) expect(readFileSync(join(c, p), "utf8"), p).toBe(body);
    expect(readFileSync(join(c, "map/assets/new.js"), "utf8")).toBe("new");
    const touched = sh(s.bare, "diff", "--name-only", before, "main").stdout.split("\n").filter(Boolean);
    expect(touched.filter((p) => /^(map|results|final)\//.test(p) || ["index.html", "404.html", "CNAME", ".nojekyll", "README.md"].includes(p))).toEqual([]);
  });

  it("a second publish of the same builds changes nothing", () => {
    const s = setup({ ...OLD_APP, ...PROTECTED }, NEW_APP);
    expect(run(s, "--push").status).toBe(0);
    const after = s.head();
    const again = run(s, "--push");
    expect(again.status, again.stderr).toBe(0);
    expect(again.stdout).toMatch(/nothing to publish/);
    expect(s.head()).toBe(after);
  });

  it("refuses a site whose root holds something that is not protected, owned or legacy", () => {
    const s = setup({ ...OLD_APP, ...PROTECTED, "workshop/index.html": "someone else's page" }, NEW_APP);
    const before = s.head();
    const r = run(s, "--push");
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/workshop.*not protected, owned or legacy/);
    expect(s.head()).toBe(before);
  });

  it("refuses an app build that carries a protected path of its own", () => {
    for (const p of ["final/index.html", "results/index.html", "CNAME"]) {
      const s = setup({ ...OLD_APP, ...PROTECTED }, { ...NEW_APP, [p]: "from the build" });
      const r = run(s, "--push");
      expect(r.status, p).toBe(1);
      expect(r.stderr).toMatch(/never replaces/);
    }
  });

  it("refuses an app build that is not the domain export (no receiver for the old origin's handoff)", () => {
    const s = setup({ ...OLD_APP, ...PROTECTED }, { ...NEW_APP, "index.html": '<link rel="canonical" href="https://exit12n.org/map/"> a plain page' });
    const r = run(s, "--push");
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/not the domain export/);
  });

  it("refuses an app build made for the root (its files would not load under /map/)", () => {
    const s = setup({ ...OLD_APP, ...PROTECTED }, { ...NEW_APP, "index.html": '<link rel="canonical" href="https://exit12n.org/"> page #handoff=' });
    const r = run(s, "--push");
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/not for \/map\//);
  });

  it("refuses a front page without the receiver, or without the dispatcher", () => {
    for (const bad of [{ ...FRONT, "index.html": "front /map/ location.replace" }, { ...FRONT, "index.html": "front #handoff= /map/" }]) {
      const s = setup({ ...OLD_APP, ...PROTECTED }, NEW_APP, bad);
      const r = run(s, "--push");
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/front page has no/);
    }
  });

  it("looks past a later publish of the final map for the last root publish", () => {
    const s = setup({ ...OLD_APP, ...PROTECTED }, NEW_APP);
    const site = checkout(s), before = s.head();
    put(site, { "final/later.txt": "x" }); sh(site, "add", "-A"); sh(site, "commit", "-q", "-m", `final\n\nBuilt from edbltn/exit12n ${"a".repeat(40)}.\nOnly final/ changes.`); sh(site, "push", "-q", "origin", "HEAD:main");
    expect(s.head()).not.toBe(before);
    const r = run(s, "--push");
    expect(r.status, r.stderr).toBe(0);
  });

  it("says nothing to publish, and pushes nothing, when the site already has the builds", () => {
    const s = setup({ ...PROTECTED, "map/index.html": NEW_APP["index.html"], "map/build.json": NEW_APP["build.json"], "map/assets/new.js": "new", "map/draco/d.js": "d", "map/10-fetch-the-ground/a.json": "2", "map/data-manifest.json": "{}", ...FRONT }, NEW_APP);
    const before = s.head();
    const r = run(s, "--push");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/nothing to publish/);
    expect(s.head()).toBe(before);
  });
});

describe("the Actions' deploy leaves the old path alone", () => {
  const workflow = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../.github/workflows/deploy.yml"), "utf8");
  const step = (name: string) => workflow.split("\n      - ").find((s) => s.startsWith(`name: ${name}`)) ?? "";
  it("publishes and smokes staging only: a push to main (production) writes no site, and the redirect at the old path stays", () => {
    for (const name of ["Publish on the site", "Smoke the live page"]) {
      expect(step(name), name).not.toBe("");
      expect(step(name), name).toMatch(/if: \$\{\{ env\.ENVIRONMENT != 'production' \}\}/);
    }
  });
  it("still deploys production's API on a push to main", () => {
    expect(workflow).toMatch(/push:\n    branches: \[main\]/);
    expect(step("Deploy the API")).not.toMatch(/\bif:/);
  });
});
