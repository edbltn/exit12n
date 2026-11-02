// Routing speed and sanity on the real grid (skipped until 10-fetch-the-ground has run).
import { beforeAll, describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { chord3D, shortestSurfacePath, type HeightField } from "@draw-proposals/10-route-over-the-surface";

const META = new URL("../10-fetch-the-ground/data/heights.json", import.meta.url);
// The float grid the metadata names: a pipeline output, absent from a checkout that carries only the web copies.
const F32 = existsSync(META) ? new URL(JSON.parse(readFileSync(META, "utf8")).heightsFile, META) : null;

describe.skipIf(!F32 || !existsSync(F32))("surface routing on the real Exit 12N grid", () => {
  // A skipped suite's body still runs at collection, so the grid is read in beforeAll, which a skipped suite never runs.
  let f: HeightField;
  beforeAll(() => {
    const meta = JSON.parse(readFileSync(META, "utf8"));
    const buf = readFileSync(F32!);
    f = { width: meta.width, height: meta.height, cellEastM: meta.cellEastM, cellNorthM: meta.cellNorthM,
      heights: new Float32Array(buf.buffer, buf.byteOffset, buf.length / 4) };
  });
  const cases = [
    { name: "200 m across the grid", a: [500, 400], b: [700, 300] },
    { name: "800 m corner to corner", a: [100, 700], b: [900, 100] },
    { name: "ramp up to the Riverside Dr bluff", a: [520, 390], b: [430, 560] },
  ] as const;
  for (const { name, a, b } of cases) {
    it(`${name}: path ≥ chord, under 1.5 s`, () => {
      const t0 = performance.now();
      const p = shortestSurfacePath(f, [a[0], a[1]], [b[0], b[1]]);
      const ms = performance.now() - t0;
      const chord = chord3D(f, [a[0], a[1]], [b[0], b[1]]);
      console.log(`${name}: ${ms.toFixed(0)} ms, path ${p.lengthM.toFixed(1)} m, chord ${chord.toFixed(1)} m, ${p.cells.length} vertices`);
      expect(p.lengthM).toBeGreaterThanOrEqual(chord - 1e-6);
      expect(ms).toBeLessThan(1500);
    });
  }
});
