import { describe, expect, it } from "vitest";
import { Region, insideRings, type XY } from "./25-mark-the-region";

// A ramp along y = 0 from x = 0 to 100, a 10 m easement, and an L-shaped neighbourhood around it.
const ramp: XY[][] = [[[0, 0], [100, 0]]];
const hood: XY[] = [[-50, -50], [200, -50], [200, 50], [50, 50], [50, 300], [-50, 300]];
const region = new Region(ramp, 10, [hood]);

describe("Region.tierAt", () => {
  it("is 0 within the buffer of the ramp, even where the outline would not hold it", () => {
    expect(region.tierAt(50, 0)).toBe(0);
    expect(region.tierAt(105, 8)).toBe(0);
    expect(new Region(ramp, 10, []).tierAt(50, 5)).toBe(0);
  });
  it("is 1 inside the neighbourhood beyond the buffer, including the L's arm", () => {
    expect(region.tierAt(50, 20)).toBe(1);
    expect(region.tierAt(0, 250)).toBe(1);
  });
  it("is 2 outside, and contains() follows tier < 2", () => {
    expect(region.tierAt(150, 150)).toBe(2); // the L's notch
    expect(region.tierAt(-80, 0)).toBe(2);
    expect(region.contains(150, 150)).toBe(false);
    expect(region.contains(0, 250)).toBe(true);
  });
});

describe("the distance fields", () => {
  it("insideRings is even-odd", () => {
    expect(insideRings(0, 0, [hood])).toBe(true);
    expect(insideRings(0, 0, [hood, [[-10, -10], [10, -10], [10, 10], [-10, 10]]])).toBe(false); // a hole
  });
  it("the neighbourhood field is negative inside, positive outside, and metres to the outline", () => {
    const size = 64, b: [number, number, number, number] = [-100, -100, 300, 350];
    const f = region.neighbourhoodField(b, size);
    const at = (x: number, y: number) => {
      const i = Math.floor(((x - b[0]) / (b[2] - b[0])) * size), j = Math.floor(((y - b[1]) / (b[3] - b[1])) * size);
      const cx = b[0] + ((i + 0.5) / size) * (b[2] - b[0]), cy = b[1] + ((j + 0.5) / size) * (b[3] - b[1]);
      return { v: f[j * size + i], cx, cy };
    };
    const inside = at(0, 100), outside = at(150, 150);
    expect(inside.v).toBeLessThan(0);
    expect(-inside.v!).toBeCloseTo(Math.min(inside.cx + 50, 50 - inside.cx), 6);
    expect(outside.v).toBeGreaterThan(0);
    expect(outside.v).toBeCloseTo(Math.min(outside.cx - 50, outside.cy - 50), 6);
  });
});
