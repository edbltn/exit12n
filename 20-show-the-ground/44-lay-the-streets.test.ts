import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { Matrix4, Vector3, type InterleavedBufferAttribute } from "three";
import { LINE_KINDS, decodeTile, octEncode, sinksTheGround, streetGeometry } from "./44-lay-the-streets";
import { palette } from "./38-choose-the-palette";

describe("decodeTile", () => {
  it("undoes 70-lay-the-streets.py's delta coding into the world frame", () => {
    // two triangles over four vertices (x, y, z in cm about the origin, then the class), as the Python writes them
    const abs = [[0, 0, 0, 2], [1000, 0, 50, 2], [1000, 2000, 100, 2], [-32000, 2000, 0, 6]];
    const v = new Int16Array(16);
    abs.forEach((r, i) => r.forEach((c, j) => { v[4 * i + j] = j < 3 && i ? ((c - abs[i - 1]![j]! + 32768) % 65536 + 65536) % 65536 - 32768 : c; }));
    // triangles (0, 1, 2) and (0, 2, 3): first index deltas 0, 0; then offsets from the first
    const idx = new Uint16Array([0, 1, 2, 0, 2, 3]);
    const t = decodeTile({ origin: [100, 200, 5], vertexOffset: 0, vertexCount: 4, indexOffset: 0, indexCount: 6 }, v, idx);
    expect(Array.from(t.position.slice(6, 9))).toEqual([110, 6, -220]);
    expect(t.position[9]).toBeCloseTo(100 - 320, 6);
    expect(Array.from(t.index)).toEqual([0, 1, 2, 0, 2, 3]);
    expect(Array.from(t.code)).toEqual([2, 2, 2, 6]);
  });
});

/** The shader's decoding of an octahedral normal (normalized int16 pair), y up. */
function octDecode(ex: number, ez: number): [number, number, number] {
  let x = ex, z = ez; const y = 1 - Math.abs(x) - Math.abs(z);
  if (y < 0) { const ox = x; x = (1 - Math.abs(z)) * Math.sign(ox || 1); z = (1 - Math.abs(ox)) * Math.sign(z || 1); }
  const l = Math.hypot(x, y, z); return [x / l, y / l, z / l];
}

describe("streetGeometry: a tile as the GPU holds it", () => {
  // a 10 m square of sidewalk tilted 5 % up to the east, two triangles, as the Python writes them (centimetres, delta-coded)
  const abs = [[0, 0, 0, 2], [1000, 0, 50, 2], [1000, 1000, 50, 2], [0, 1000, 0, 2]];
  const v = new Int16Array(16);
  abs.forEach((r, i) => r.forEach((c, j) => { v[4 * i + j] = j < 3 && i ? c - abs[i - 1]![j]! : c; }));
  const idx = new Uint16Array([0, 1, 2, 0, 2, 3]);
  const tile = { origin: [100, 200, 5] as [number, number, number], vertexOffset: 0, vertexCount: 4, indexOffset: 0, indexCount: 6 };
  const worldOf = (g: ReturnType<typeof streetGeometry>, i: number) => new Vector3().fromBufferAttribute(g.geometry.getAttribute("position"), i).applyMatrix4(new Matrix4().fromArray(g.matrix));

  it("keeps the file's 16 bits: 12 bytes a surface vertex (place, class, the normal in two numbers), where floats took 28", () => {
    const g = streetGeometry(tile, v, idx, false);
    const position = g.geometry.getAttribute("position") as InterleavedBufferAttribute;
    expect(position.data.array).toBeInstanceOf(Int16Array);
    expect(position.data.stride).toBe(6);
    expect(position.data.array.byteLength / 4).toBe(12);
    expect(g.geometry.getAttribute("normal")).toBeUndefined();
    expect(g.geometry.getAttribute("aNormalXZ").normalized).toBe(true);
    expect(Array.from({ length: 4 }, (_, i) => g.geometry.getAttribute("aCode").getX(i))).toEqual([2, 2, 2, 2]);
  });
  it("puts every vertex where the floats put it, by the tile's own matrix (centimetres about its origin)", () => {
    const g = streetGeometry(tile, v, idx, false), t = decodeTile(tile, v, idx);
    for (let i = 0; i < 4; i++) {
      const w = worldOf(g, i);
      expect(w.x).toBeCloseTo(t.position[3 * i]!, 4); expect(w.y).toBeCloseTo(t.position[3 * i + 1]!, 4); expect(w.z).toBeCloseTo(t.position[3 * i + 2]!, 4);
    }
  });
  it("carries the lit surfaces' normals in two numbers, octahedrally: up and a little west on a slope rising east", () => {
    const n = streetGeometry(tile, v, idx, false).geometry.getAttribute("aNormalXZ");
    const slope = 0.05, len = Math.hypot(slope, 1), back = octDecode(n.getX(0), n.getY(0));
    expect(back[0]).toBeCloseTo(-slope / len, 3); expect(back[1]).toBeCloseTo(1 / len, 3); expect(back[2]).toBeCloseTo(0, 3);
  });
  it("keeps a normal that faces down facing down (a face wound the other way stays dark, as it was)", () => {
    for (const n of [[0, -1, 0], [0.6, -0.8, 0], [-0.3, -0.5, 0.8124], [0.2, 0.9, -0.3873]] as const) {
      const [x, y] = octEncode(n[0], n[1], n[2]), back = octDecode(x, y);
      for (let k = 0; k < 3; k++) expect(back[k]).toBeCloseTo(n[k]! / Math.hypot(...n), 3);
    }
  });
  it("gives the unlit markings 8 bytes a vertex and no normal", () => {
    const g = streetGeometry(tile, v, idx, true);
    const position = g.geometry.getAttribute("position") as InterleavedBufferAttribute;
    expect(position.data.stride).toBe(4);
    expect(g.geometry.getAttribute("aNormalXZ")).toBeUndefined();
    expect(g.geometry.boundingSphere).not.toBeNull();
  });
  it("hands back the world positions the ground is sunk under, and keeps none of them in the geometry", () => {
    const g = streetGeometry(tile, v, idx, false);
    expect(Array.from(g.world.position.slice(3, 6))).toEqual([110, 5.5, -200]);
    expect(Array.from(g.world.code)).toEqual([2, 2, 2, 2]);
  });
});

describe("LINE_KINDS", () => {
  it("names the markings' classes in the order 70-lay-the-streets.py writes them", () => {
    const meta = JSON.parse(readFileSync(new URL("../15-scan-the-structures/data/surfaces-lines.json", import.meta.url), "utf8")) as { classes: string[] };
    expect(LINE_KINDS.map((k) => k.name)).toEqual(meta.classes);
  });
  it("draws the rails in the palette's colours, and never the tunnel's course (opacity 0)", () => {
    const kind = (name: string) => LINE_KINDS.find((k) => k.name === name)!;
    expect(kind("ballast").colour).toBe(palette.rail.ballast);
    expect(kind("steel").colour).toBe(palette.rail.steel);
    expect(kind("tie").colour).toBe(palette.rail.tie);
    expect(kind("tunnel")).toMatchObject({ colour: palette.railTunnel.colour, alpha: 0 });
    // under the steel and the ties: the ballast comes first, so its triangles draw first in each tile
    expect(LINE_KINDS.findIndex((k) => k.name === "ballast")).toBeLessThan(LINE_KINDS.findIndex((k) => k.name === "steel"));
    expect(LINE_KINDS.findIndex((k) => k.name === "steel")).toBeLessThan(LINE_KINDS.findIndex((k) => k.name === "tie"));
  });
});

describe("sinksTheGround", () => {
  it("lowers the terrain under every surface class but the river and the curbs' faces", () => {
    // 70-lay-the-streets.py's CLASSES: 0 roadbed, 1 median, 2 sidewalk, 3 footway, 4 lawn, 5 water, 6 curb, 7 to 11 the play areas and plazas
    expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].filter(sinksTheGround)).toEqual([0, 1, 2, 3, 4, 7, 8, 9, 10, 11]);
  });
});

describe("the streets' polygon budget (Eric, 2026-11-21: \"more memory optimized by reducing polygon counts\")", () => {
  it("ships Exit 12N's streets thinned: at most 470,000 surface and 90,000 marking triangles (445,986 and 84,760 on 2026-11-21)", () => {
    const meta = (stem: string) => JSON.parse(readFileSync(new URL(`../15-scan-the-structures/data/${stem}.json`, import.meta.url), "utf8")) as { triangleCount: number; vertexCount: number };
    expect(meta("surfaces-ground").triangleCount).toBeLessThanOrEqual(470_000);
    expect(meta("surfaces-lines").triangleCount).toBeLessThanOrEqual(90_000);
    expect(meta("surfaces-ground").vertexCount).toBeLessThanOrEqual(380_000);
  });
});
