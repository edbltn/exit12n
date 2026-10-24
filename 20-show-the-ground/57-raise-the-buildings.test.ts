import { describe, expect, it } from "vitest";
import { Lod2Coverage, buildingsGeometry, lod2FromWeb } from "./57-raise-the-buildings";

describe("buildingsGeometry", () => {
  it("turns file xyz (z up) into scene xyz (y up, z = -north) and colours roofs lighter", () => {
    // one building: one roof triangle then one wall triangle
    const xyz = new Float32Array([0, 0, 10, 1, 0, 10, 0, 1, 10, 0, 0, 0, 1, 0, 0, 1, 0, 10]);
    const geo = buildingsGeometry(xyz, [{ offset: 0, count: 6, roofCount: 3 }]);
    const pos = geo.getAttribute("position"), col = geo.getAttribute("color");
    expect([pos.getX(2), pos.getY(2), pos.getZ(2)]).toEqual([0, 10, -1]);
    expect(col.getX(0)).toBeGreaterThan(col.getX(3));
    expect(geo.getAttribute("normal").count).toBe(6);
  });
});

describe("lod2FromWeb", () => {
  it("puts each building's int16 steps back at its origin", () => {
    const index = {
      file: "buildings.i16", vertexCount: 3, fields: ["offset", "count", "roofCount", "originX", "originY", "originZ", "scale"] as ["offset", "count", "roofCount", "originX", "originY", "originZ", "scale"],
      spans: [[0, 2, 2, 100, -50, 20, 0.01], [2, 1, 0, -10, 5, 1, 0.02]] as [number, number, number, number, number, number, number][],
    };
    const { xyz, spans } = lod2FromWeb(index, new Int16Array([0, 0, 0, 150, -250, 1000, 100, 100, 100]));
    expect(Array.from(xyz.slice(3, 6)).map((v) => +v.toFixed(3))).toEqual([101.5, -52.5, 30]);
    expect(Array.from(xyz.slice(6, 9)).map((v) => +v.toFixed(3))).toEqual([-8, 7, 3]);
    expect(spans).toEqual([{ offset: 0, count: 2, roofCount: 2 }, { offset: 2, count: 1, roofCount: 0 }]);
  });
});

describe("Lod2Coverage", () => {
  it("finds footprints already modelled by an LOD2 roof", () => {
    // one roof made of two triangles over the square, z 10
    const xyz = new Float32Array([0, 0, 10, 10, 0, 10, 10, 10, 10, 0, 0, 10, 10, 10, 10, 0, 10, 10]);
    const cov = new Lod2Coverage(xyz, [{ offset: 0, count: 6, roofCount: 6 }]);
    expect(cov.covers([[2, 2], [8, 2], [8, 8], [2, 8]])).toBe(true);
    expect(cov.covers([[20, 2], [28, 2], [28, 8], [20, 8]])).toBe(false);
    // today's footprint straddling the modelled one at a party wall: still the same building
    expect(cov.covers([[6, 2], [16, 2], [16, 8], [6, 8]])).toBe(true);
  });
});
