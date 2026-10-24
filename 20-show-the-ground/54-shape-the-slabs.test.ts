import { describe, expect, it } from "vitest";
import { insideRing, openRing, slabGeometry, type XY } from "./54-shape-the-slabs";

const square: XY[] = [[0, 0], [10, 0], [10, 10], [0, 10]];

describe("slabGeometry", () => {
  it("closes a ring into caps and sides between per-vertex bottoms and tops", () => {
    const ring: XY[] = [...square, [0, 0]]; // a closing duplicate is dropped
    const geo = slabGeometry(ring, [5, 6, 7, 8, 5], [4, 5, 6, 7, 4]);
    const pos = geo.getAttribute("position");
    expect(pos.count / 3).toBe(2 * 2 + 4 * 2); // two caps of 2 triangles, 4 sides of 2
    let maxY = -Infinity, minY = Infinity;
    for (let i = 0; i < pos.count; i++) { maxY = Math.max(maxY, pos.getY(i)); minY = Math.min(minY, pos.getY(i)); }
    expect(maxY).toBe(8);
    expect(minY).toBe(4);
    // north is -z in the scene
    let minZ = Infinity;
    for (let i = 0; i < pos.count; i++) minZ = Math.min(minZ, pos.getZ(i));
    expect(minZ).toBe(-10);
  });
});

describe("rings", () => {
  it("drops the closing duplicate with its value", () => {
    expect(openRing([...square, [0, 0]], [1, 2, 3, 4, 1])).toEqual({ ring: square, values: [1, 2, 3, 4] });
    expect(openRing(square).ring).toBe(square);
  });
  it("tests points in rings", () => {
    expect(insideRing(5, 5, square)).toBe(true);
    expect(insideRing(15, 5, square)).toBe(false);
  });
});
