import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { LINE_KINDS, decodeTile, sinksTheGround } from "./44-lay-the-streets";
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
