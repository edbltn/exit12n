import { describe, expect, it } from "vitest";
import { decodeTile } from "./44-lay-the-streets";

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
