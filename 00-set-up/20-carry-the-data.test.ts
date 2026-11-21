// The production build carries the data the viewer fetches, wherever --outDir points, and refuses to build without it.
import { describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { missingRequiredFiles, webDataFiles } from "./20-carry-the-data";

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
      for (const f of webDataFiles()) expect(existsSync(join(out, f)), f).toBe(true);
      expect(existsSync(join(out, "10-fetch-the-ground/data/site-features.geojson"))).toBe(true);
      expect(existsSync(join(out, "draco/draco_decoder.wasm"))).toBe(true);
      expect(readdirSync(ROOT).filter((n) => !before.has(n))).toEqual([]);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 120_000);
});

describe("the coarser grids", () => {
  it("carries every grid the inner one names (the rectangle board's context grid, 11/21)", async () => {
    const { readFileSync } = await import("node:fs");
    const named = (JSON.parse(readFileSync("10-fetch-the-ground/data/heights.json", "utf8")) as { coarserFiles?: string[] }).coarserFiles ?? [];
    const files = webDataFiles();
    for (const meta of named) {
      expect(files).toContain(`10-fetch-the-ground/data/${meta}`);
      const m = JSON.parse(readFileSync(`10-fetch-the-ground/data/${meta}`, "utf8")) as { int16?: { file: string }; heightsFile: string };
      expect(files).toContain(`10-fetch-the-ground/data/${m.int16 ? `${m.int16.file}.gz` : m.heightsFile}`);
    }
  });
});
