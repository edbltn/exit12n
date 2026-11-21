import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LocalMetres } from "./10-measure-in-metres";
import { Region, type Bounds, type XY } from "./25-mark-the-region";
import { nearbyEdgeField } from "./26-measure-nearby-edges";

const reference = new Region([], [], []);
const box: XY[] = [[0, 0], [10, 0], [10, 10], [0, 10]];

describe("measuring only nearby edges", () => {
  it("preserves every float for holes, overlaps, repeated points and clamp boundaries", () => {
    const rings: XY[][] = [box, [[2, 2], [2, 8], [8, 8], [8, 2]], [[9, -2], [14, -2], [14, 7], [9, 7], [9, 7]]];
    for (const size of [1, 7, 64]) for (const clamp of [0, 1, 4, 400]) {
      expect(nearbyEdgeField(rings, [-5, -5, 18, 18], size, clamp)).toEqual(reference.signedField(rings, [-5, -5, 18, 18], size, clamp));
    }
    expect(nearbyEdgeField([], [-5, -5, 18, 18], 7)).toEqual(reference.signedField([], [-5, -5, 18, 18], 7));
  });

  it("preserves the full 1024-square Exit 12N distance texture bit for bit", () => {
    const data = JSON.parse(readFileSync(new URL("../10-fetch-the-ground/data/region.json", import.meta.url), "utf8"));
    const grid = JSON.parse(readFileSync(new URL("../10-fetch-the-ground/data/heights.json", import.meta.url), "utf8"));
    const region = Region.fromFile(data);
    // The real viewer's field extent: board+40 m union inner grid, then 60 m.
    const [west, south, east, north] = grid.bbox;
    const [w, s, e, n] = region.bounds();
    const local = new LocalMetres(grid.origin);
    const sw = local.toLocal(south, west), ne = local.toLocal(north, east);
    const bounds: Bounds = [Math.min(w - 40, sw[0]!) - 60, Math.min(s - 40, sw[1]!) - 60, Math.max(e + 40, ne[0]!) + 60, Math.max(n + 40, ne[1]!) + 60];
    for (const rings of [region.easement, region.outlines]) {
      const expected = reference.signedField(rings, bounds, 1024);
      const actual = nearbyEdgeField(rings, bounds, 1024);
      expect(Buffer.from(actual.buffer).equals(Buffer.from(expected.buffer))).toBe(true);
    }
  });
});
