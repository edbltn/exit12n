import { describe, expect, it } from "vitest";
import { area, traceOutlines } from "./55-trace-the-outlines";

const frame = { originX: 0, originY: 0, cellM: 2, width: 6, height: 5 };
/** A label grid from rows written north first. */
function grid(rows: string[]): Int32Array {
  const g = new Int32Array(frame.width * frame.height).fill(-1);
  rows.forEach((row, k) => [...row].forEach((ch, c) => { if (ch !== ".") g[(rows.length - 1 - k) * frame.width + c] = Number(ch); }));
  return g;
}

describe("trace outlines", () => {
  it("rings a block of cells half a cell outside its centres, corners cut at 45°", () => {
    const g = grid(["......", ".000..", ".000..", ".000..", "......"]);
    const [rings] = traceOutlines(g, frame, 1);
    expect(rings).toHaveLength(1);
    const ring = rings![0]!;
    expect(ring).toHaveLength(8); // an octagon: four sides and four cut corners
    const xs = ring.map((p) => p[0]), ys = ring.map((p) => p[1]);
    expect(Math.min(...xs)).toBe(2); expect(Math.max(...xs)).toBe(8); // cell centres 3..7, plus half a cell... to the midpoints
    expect(Math.min(...ys)).toBe(2); expect(Math.max(...ys)).toBe(8);
    expect(Math.abs(area(ring))).toBeCloseTo(36 - 4 * 0.5);
  });
  it("traces every cluster in one pass, keeps corner-to-corner cells apart, and closes rings on the grid's edge", () => {
    const g = grid(["1.....", ".1..22", "....22", "0.....", "00...."]);
    const out = traceOutlines(g, frame, 3);
    expect(out[0]).toHaveLength(1);
    expect(out[1]).toHaveLength(2); // diagonal neighbours stay two rings
    expect(out[2]).toHaveLength(1);
    for (const rings of out) for (const r of rings) expect(r.length).toBeGreaterThanOrEqual(3);
  });
});
