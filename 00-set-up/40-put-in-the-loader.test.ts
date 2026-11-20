import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { BuildInfo } from "../03-load-the-build";
import { contentOf, hashTheCode, loaderConfig, withTheLoader } from "./40-put-in-the-loader";

const SRI = "sha384-" + "A".repeat(64);
const baked: BuildInfo = { build: "20261116T143210Z-abc1234", entry: "assets/index-a.js", css: ["assets/index-a.css"], integrity: { "assets/index-a.js": SRI, "assets/index-a.css": SRI } };
const PAGE = `<!doctype html>
<html><head>
    <title>Exit 12N</title>
    <script type="module" crossorigin src="./assets/index-a.js"></script>
    <link rel="stylesheet" crossorigin href="./assets/index-a.css">
  </head><body><div id="scene"></div></body></html>`;
const LANE = { serviceUrl: "https://builds.example", publicKeySpki: "KEY", envs: { riverside: {} } };

describe("the loader in the page", () => {
  it("takes the place of the page's script and stylesheet tags, with its settings", () => {
    const html = withTheLoader(PAGE, "var exit12nLoader={start(){}};", loaderConfig("riverside", baked, LANE));
    expect(html).not.toContain('src="./assets/index-a.js"');
    // the stylesheet tag stays, with its integrity: the bar is styled before the loader has heard from anyone
    expect(html).toContain(`<link rel="stylesheet" data-exit12n-own integrity="${SRI}" crossorigin href="./assets/index-a.css">`);
    expect(html).toContain('<link rel="preconnect" href="https://builds.example" crossorigin />');
    const settings = JSON.parse(/exit12nLoader\.start\((\{.*\})\);<\/script>/.exec(html)![1]!);
    expect(settings).toEqual({ env: "riverside", baked, waitMs: 3000, pointer: { url: "https://builds.example/riverside/current.json", root: "https://builds.example/riverside/", key: "KEY" } });
    expect(html).toContain('<div id="scene"></div>');
  });

  it("says the site's copy may be the later publish where the lane says so (Exit 12N, which the Actions publish too), and nowhere else", () => {
    const lane = { ...LANE, envs: { riverside: {}, staging: { site: "newer" } } };
    expect(loaderConfig("staging", baked, lane).pointer).toEqual({ url: "https://builds.example/staging/current.json", root: "https://builds.example/staging/", key: "KEY", site: "newer" });
    expect(loaderConfig("riverside", baked, lane).pointer).toEqual({ url: "https://builds.example/riverside/current.json", root: "https://builds.example/riverside/", key: "KEY" });
  });

  it("has no fast lane where the environment has none (Exit 12N), and asks nobody else", () => {
    const html = withTheLoader(PAGE, "var exit12nLoader={};", loaderConfig("production", baked, LANE));
    expect(html).toContain('"pointer":null');
    expect(html).not.toContain("builds.example");
    expect(loaderConfig("riverside", baked, null).pointer).toBeNull();
  });

  it("asks for the page's own script at once where there is no fast lane, so the wait for build.json costs no download time", () => {
    // review 2, finding 11: on Exit 12N the script used to be fetched with the page; the loader must not make it wait
    const html = withTheLoader(PAGE, "var exit12nLoader={};", loaderConfig("production", baked, LANE));
    expect(html).toContain(`<link rel="modulepreload" integrity="${SRI}" crossorigin href="./assets/index-a.js">`);
    // where a pointer may name another build, the page's own script is not fetched ahead (it would usually be thrown away)
    expect(withTheLoader(PAGE, "var exit12nLoader={};", loaderConfig("riverside", baked, LANE))).not.toContain("modulepreload");
  });

  it("cannot be closed early by anything in its script or its settings", () => {
    const html = withTheLoader(PAGE, 'var exit12nLoader={s:"</script><script>alert(1)"};$&', loaderConfig("production", { ...baked, build: "</script><img src=x>" }, null));
    expect(html.match(/<\/script>/g)!.length).toBe(1);
    expect(html).toContain("$&"); // nothing in the script is read as a replacement pattern
  });

  it("refuses a page that is not one script, so a change in the bundler shows here", () => {
    expect(() => withTheLoader(PAGE.replace("<title>", '<link rel="modulepreload" crossorigin href="./assets/three-x.js"><title>'), "x", loaderConfig("production", baked, null))).toThrow(/more than one script/);
    expect(() => withTheLoader(PAGE.replace(/<script.*<\/script>/, ""), "x", loaderConfig("production", baked, null))).toThrow(/0 module scripts/);
    expect(() => withTheLoader(PAGE, "x", loaderConfig("production", { ...baked, entry: "assets/other.js" }, null))).toThrow(/not what was hashed/);
  });
});

describe("a build's content", () => {
  // review 2, finding 11: a page must be able to tell that a newer build is the same page, so it does not reload for it
  function dist(files: Record<string, string>) {
    const d = mkdtempSync(join(tmpdir(), "exit12n-dist-"));
    for (const [f, text] of Object.entries(files)) { mkdirSync(join(d, f, ".."), { recursive: true }); writeFileSync(join(d, f), text); }
    return d;
  }
  const page = { "assets/index-a.js": "x", "assets/index-a.css": "y", "10-fetch-the-ground/data/site.json": "{}" };
  it("is one hash over the page's files, the same for another commit's build of the same page", () => {
    const a = contentOf(dist({ ...page, "index.html": "<p>build one</p>", "build.json": '{"build":"one"}', "data-manifest.json": "{}" }));
    const b = contentOf(dist({ ...page, "index.html": "<p>build two</p>", "build.json": '{"build":"two"}' }));
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(b).toBe(a);
  });
  it("changes when the script, the stylesheet or a data file does", () => {
    const a = contentOf(dist(page));
    for (const f of Object.keys(page)) expect(contentOf(dist({ ...page, [f]: "changed" })), f).not.toBe(a);
    expect(contentOf(dist({ ...page, "assets/new.glb": "z" }))).not.toBe(a);
  });
});

describe("the code's integrity", () => {
  function dist(files: Record<string, string>) {
    const d = mkdtempSync(join(tmpdir(), "exit12n-dist-"));
    mkdirSync(join(d, "assets"));
    for (const [f, text] of Object.entries(files)) writeFileSync(join(d, "assets", f), text);
    return d;
  }
  it("covers every script and stylesheet, and nothing else", () => {
    const got = hashTheCode(dist({ "index-a.js": "import{x}from'./y.js';x()", "index-a.css": "body{}", "a-worker-b.js": "self.onmessage=()=>{}", "bench.glb": "glb", "grass.jpg": "jpg" }), "assets/index-a.js");
    expect(Object.keys(got)).toEqual(["assets/a-worker-b.js", "assets/index-a.css", "assets/index-a.js"]);
    expect(got["assets/index-a.css"]).toMatch(/^sha384-[A-Za-z0-9+/]{64}$/);
  });
  it("refuses a worker that imports another file: it could not be started from one integrity", () => {
    expect(() => hashTheCode(dist({ "index-a.js": "x", "a-worker-b.js": 'import{a}from"./chunk-c.js";a()' }), "assets/index-a.js")).toThrow(/a worker must be one file/);
    expect(() => hashTheCode(dist({ "index-a.js": "x", "a-worker-b.js": 'const s="import maps are fine in a string";fetch("./lazy.js")' }), "assets/index-a.js")).not.toThrow();
  });
});
