import { describe, expect, it } from "vitest";
import type { Boot } from "../03-load-the-build";
import { bootstrapFor, integrityFor } from "./14-start-a-worker";

const boot = (root: string) => ({ source: "service", root, info: { build: "b", entry: "assets/index-a.js", css: [], integrity: { "assets/index-a.js": "sha384-ENTRY", "assets/a-worker-b.js": "sha384-WORKER" } },
  pointer: null, config: {}, notes: [] }) as unknown as Boot;

describe("a worker's integrity", () => {
  it("is the one the loader was given for that file of this build", () => {
    const root = "https://builds.example/riverside/20261116T143210Z-abc1234/";
    expect(integrityFor(`${root}assets/a-worker-b.js`, boot(root), root)).toBe("sha384-WORKER");
    expect(integrityFor(`${root}assets/unknown.js`, boot(root), root)).toBeUndefined();
    expect(integrityFor("https://evil.example/assets/a-worker-b.js", boot(root), root)).toBeUndefined(); // a file from anywhere else has none
    expect(integrityFor(`${root}assets/a-worker-b.js`, undefined, root)).toBeUndefined(); // run from source: no loader
  });
});

describe("the script a published page starts a worker from", () => {
  it("fetches the worker's file with its integrity, runs it, and hands on what was posted meanwhile", () => {
    const js = bootstrapFor("https://builds.example/riverside/b/assets/a-worker-b.js", "sha384-WORKER");
    expect(js).toContain('fetch("https://builds.example/riverside/b/assets/a-worker-b.js", { integrity: "sha384-WORKER", mode: "cors", credentials: "omit" })');
    expect(js).toContain("self.dispatchEvent(new MessageEvent(\"message\", { data: e.data }))");
    expect(() => new Function(js.replace(/import\(/g, "imported("))).not.toThrow(); // it parses
  });
  it("cannot be broken out of by an address", () => {
    const js = bootstrapFor('https://x/"});alert(1);({"', "sha384-W");
    expect(js).toContain('fetch("https://x/\\"});alert(1);({\\""');
  });
});
