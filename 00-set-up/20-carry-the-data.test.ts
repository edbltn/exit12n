// The production build carries the data the viewer fetches, wherever --outDir points, and refuses to build without it.
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { missingRequiredFiles, webDataFiles } from "./20-carry-the-data";
import { streetWireName } from "../20-show-the-ground/22-restore-street-buffers";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
// The build refuses to run without the required data (that refusal is tested through missingRequiredFiles below).
const HAS_DATA = missingRequiredFiles().length === 0;

describe("missingRequiredFiles", () => {
  it("names every required file that is absent, and only those", () => {
    const missing = missingRequiredFiles((f) => !f.endsWith("trees-web.json") && !f.endsWith("street-names.json"));
    expect(missing).toEqual(["15-scan-the-structures/data/trees-web.json", "15-scan-the-structures/data/street-names.json"]);
  });
  it("does not require the site's digitisation (the build writes an empty one)", () => {
    expect(missingRequiredFiles((f) => !f.endsWith("site-features.geojson"))).toEqual([]);
  });
  it("requires the grids even when their metadata is missing", () => {
    expect(missingRequiredFiles(() => false)).toContain("10-fetch-the-ground/data/heights.json");
  });
  it("carries only grids reachable from the inner grid's coarserFiles", () => {
    expect(webDataFiles()).toContain("10-fetch-the-ground/data/heights.json");
    expect(webDataFiles()).not.toContain("10-fetch-the-ground/data/heights-middle.json");
    expect(webDataFiles()).not.toContain("10-fetch-the-ground/data/heights-middle.i16.gz");
  });
});

describe("an area's build", () => {
  it("wants the area's own folders and nothing of Exit 12N's", () => {
    const missing = missingRequiredFiles(() => false, "riverside-85-120");
    expect(missing).toContain("10-fetch-the-ground/data/riverside-85-120/heights.json");
    expect(missing).toContain("15-scan-the-structures/data/riverside-85-120/scan.json");
    expect(missing).toContain("10-fetch-the-ground/data/riverside-85-120/in-the-park.json");
    expect(missing).not.toContain("10-fetch-the-ground/data/riverside-85-120/site-features.geojson");
    expect(missing.filter((f) => !f.includes("/riverside-85-120/"))).toEqual([]);
  });
  it("leaves Exit 12N's list as it was when no area is named", () => {
    const missing = missingRequiredFiles(() => false, "");
    expect(missing).toContain("10-fetch-the-ground/data/heights.json");
  });
});

describe.skipIf(!HAS_DATA)("a build into an absolute --outDir", () => {
  it("puts the data and Draco under that folder, and nothing in the project", async () => {
    const { build } = await import("vite");
    const out = mkdtempSync(join(tmpdir(), "exit12n-build-"));
    const before = new Set(readdirSync(ROOT));
    try {
      await build({ configFile: join(ROOT, "vite.config.ts"), root: ROOT, logLevel: "silent", build: { outDir: out, emptyOutDir: true } });
      const ground = "10-fetch-the-ground/data/";
      for (const f of webDataFiles()) {
        // Production metadata and prefetch name the losslessly packed wire copies.
        const packedHeight = f.startsWith(ground) && /heights.*\.i16\.gz$/.test(f);
        const wire = packedHeight ? f.replace(".i16.gz", ".delta.i16.gz") : f.replace(/[^/]+$/, streetWireName(f.split("/").at(-1)!));
        expect(existsSync(join(out, wire)), f).toBe(true);
        if (f.endsWith(".json")) expect(existsSync(join(out, f + ".gz")), f + ".gz").toBe(true);
      }
      const meta = JSON.parse(readFileSync(join(out, ground, "heights.json"), "utf8"));
      expect(existsSync(join(out, ground, meta.int16.file + ".gz"))).toBe(true);
      expect(existsSync(join(out, "10-fetch-the-ground/data/site-features.geojson"))).toBe(true);
      expect(existsSync(join(out, "draco/draco_decoder.wasm"))).toBe(true);
      expect(readdirSync(ROOT).filter((n) => !before.has(n))).toEqual([]);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 120_000);
});
