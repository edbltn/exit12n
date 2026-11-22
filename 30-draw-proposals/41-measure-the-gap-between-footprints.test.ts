import { describe, expect, it } from "vitest";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";
import { distanceTo } from "./40-keep-the-drawing-state";
import { footprintGap, type Footprint } from "./41-measure-the-gap-between-footprints";

const circle = (x: number, y: number, widthM: number): Footprint => ({ coords: [[x, y, 0]], shape: "circle", widthM });
const rect = (x: number, y: number, widthM: number, lengthM: number, rotationDeg = 0): Footprint => ({ coords: [[x, y, 0]], shape: "square", widthM, lengthM, rotationDeg });

describe("the gap between two footprints (metres of ground between their edges; 0 when they touch or overlap)", () => {
  it("between two circles is the centres' distance less both radii", () => {
    expect(footprintGap(circle(0, 0, 10), circle(12, 0, 10))).toBeCloseTo(2);
    expect(footprintGap(circle(0, 0, 10), circle(10, 0, 10))).toBe(0);
    expect(footprintGap(circle(0, 0, 10), circle(3, 0, 4))).toBe(0);   // one inside the other
  });
  it("between a circle and a rectangle is measured to the rectangle's edge, whichever way it is turned", () => {
    expect(footprintGap(circle(12, 0, 10), rect(0, 0, 4, 30))).toBeCloseTo(5);          // across the rectangle: 12 − 2 − 5
    expect(footprintGap(circle(0, 30, 10), rect(0, 0, 4, 30))).toBeCloseTo(10);         // past its end: 30 − 15 − 5
    expect(footprintGap(circle(0, 30, 10), rect(0, 0, 4, 30, 90))).toBeCloseTo(23);     // turned a quarter: its length lies east and west, its width 4 across: 30 − 2 − 5
    expect(footprintGap(rect(0, 0, 4, 30), circle(12, 0, 10))).toBeCloseTo(5);          // and the other way round
  });
  it("between two rectangles is the least distance between their edges, with their turns", () => {
    expect(footprintGap(rect(0, 0, 4, 30), rect(10, 0, 4, 30))).toBeCloseTo(6);         // side by side
    expect(footprintGap(rect(0, 0, 4, 30), rect(0, 25, 4, 30, 90))).toBeCloseTo(8);     // end to side: 25 − 2 − 15
    expect(footprintGap(rect(0, 0, 4, 30), rect(0, 40, 4, 30))).toBeCloseTo(10);        // end to end
    expect(footprintGap(rect(0, 0, 4, 30), rect(30, 0, 4, 30, 45))).toBeGreaterThan(6);
  });
  it("is 0 for rectangles that cross (no corner of either inside the other) and for one inside the other", () => {
    expect(footprintGap(rect(0, 0, 4, 30), rect(0, 0, 4, 30, 90))).toBe(0);
    expect(footprintGap(rect(0, 0, 10, 40), rect(1, 1, 2, 3))).toBe(0);
  });
  it("is the same from either side", () => {
    const a = rect(0, 0, 6, 20, 30), b = rect(18, 9, 5, 12, 100), c = circle(-14, 3, 7);
    expect(footprintGap(a, b)).toBeCloseTo(footprintGap(b, a));
    expect(footprintGap(a, c)).toBeCloseTo(footprintGap(c, a));
  });
  it("turns a rectangle the way 40's distanceTo does (a circle's gap is that distance less its radius)", () => {
    const box = rect(3, -2, 6, 22, 37);
    for (const [x, y] of [[20, 5], [-12, 9], [4, 25], [0, -30], [30, -30]] as const) {
      expect(footprintGap(circle(x, y, 8), box)).toBeCloseTo(Math.max(0, distanceTo(box as Submission, x, y) - 4));
    }
  });
});
