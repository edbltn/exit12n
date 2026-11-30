// The files 58-gather-montreal.py writes for the area named by AREA (default: the data folder with a published provenance.json), parsed with the viewer's own zod schemas. Skipped when the data is not generated.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { buildingsIndexSchema, buildingsWebSchema, decksFileSchema, groundMetaSchema, piersFileSchema, regionFileSchema, scanSummarySchema,
  siteSchema, surfaceMeshSchema, treesTableSchema } from "../20-show-the-ground/15-read-the-data-files";

const key = process.env.AREA ?? readdirSync("10-fetch-the-ground/data").find((d) => existsSync(`10-fetch-the-ground/data/${d}/provenance.json`));
const g = `10-fetch-the-ground/data/${key}`, s = `15-scan-the-structures/data/${key}`;
const json = (f: string) => JSON.parse(readFileSync(f, "utf8"));
const bin = (f: string) => gunzipSync(readFileSync(`${f}.gz`));

describe.skipIf(!key || !existsSync(`${s}/scan.json`))("the clipped ground for " + key, () => {
  it("parses region, site and the grids", () => {
    const region = regionFileSchema.parse(json(`${g}/region.json`));
    expect(region.easement.outlines.length).toBeGreaterThan(0);
    const site = siteSchema.parse(json(`${g}/site.json`));
    expect(site.buildings.length).toBeGreaterThan(100);
    expect(site.trees.length).toBeGreaterThan(500);
    for (const f of ["heights.json", "heights-middle.json"]) {
      const m = groundMetaSchema.parse(json(`${g}/${f}`));
      const raw = new Int16Array(bin(`${g}/${m.int16!.file}`).buffer.slice(0));
      expect(raw.length).toBe(m.width * m.height);
      expect(m.minHeight).toBe(0);
    }
  });
  it("parses the structures and their binaries agree with their indexes", () => {
    const scan = scanSummarySchema.parse(json(`${s}/scan.json`));
    expect(scan.box.north).toBeGreaterThan(scan.box.south);
    const t = treesTableSchema.parse(json(`${s}/trees-web.json`));
    expect(bin(`${s}/${t.file}`).length).toBe(t.count * 7 * 2);
    const bw = buildingsWebSchema.parse(json(`${s}/buildings-web.json`));
    if (existsSync(`${s}/buildings.json`)) buildingsIndexSchema.parse(json(`${s}/buildings.json`));
    expect(bin(`${s}/${bw.file}`).length).toBe(bw.vertexCount * 3 * 2);
    expect(bw.spans.every(([o, c, r]) => c % 3 === 0 && r % 3 === 0 && r <= c)).toBe(true);
    decksFileSchema.parse(json(`${s}/decks.json`));
    piersFileSchema.parse(json(`${s}/piers.json`));
  });
  it("parses the street meshes and their binaries agree", () => {
    for (const name of ["surfaces-ground", "surfaces-lines"]) {
      const m = surfaceMeshSchema.parse(json(`${s}/${name}.json`));
      expect(bin(`${s}/${m.vertexFile}`).length).toBe(m.vertexCount * 4 * 2);
      expect(bin(`${s}/${m.indexFile}`).length).toBe(m.triangleCount * 3 * 2);
    }
  });
});
