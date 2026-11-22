import { describe, expect, it } from "vitest";
import { DataUtils, HalfFloatType, LinearFilter, RGFormat } from "three";
import { Region, edgeSegments, halfFloats, insideRings, signedDistanceToRings, type XY } from "./25-mark-the-region";

// A ramp along y = 0 from x = 0 to 100, its footprint a 10 m-wide strip, and an L-shaped neighbourhood around it.
const ramp: XY[][] = [[[0, 0], [100, 0]]];
const easement: XY[][] = [[[0, -5], [100, -5], [100, 5], [0, 5]]];
const hood: XY[] = [[-50, -50], [200, -50], [200, 50], [50, 50], [50, 300], [-50, 300]];
const region = new Region(ramp, easement, [hood]);

describe("Region without an easement", () => {
  it("still frames the board and never says tier 0", () => {
    const bare = new Region(ramp, [], [hood]);
    expect(bare.tierAt(50, 0)).toBe(1);
    expect(bare.easementBounds()).toEqual([0, 0, 100, 0]);
    expect(bare.centre()).toEqual([50, 0]);
  });
});

describe("Region.tierAt", () => {
  it("is 0 inside the easement's own outline, and only there", () => {
    expect(region.tierAt(50, 0)).toBe(0);
    expect(region.tierAt(99, 4)).toBe(0);
    expect(region.tierAt(105, 0)).toBe(1); // past the ramp's end: the neighbourhood
    expect(region.tierAt(50, 8)).toBe(1); // beside it
    expect(new Region(ramp, easement, []).tierAt(50, 4)).toBe(0);
  });
  it("is 1 inside the neighbourhood beyond the easement, including the L's arm", () => {
    expect(region.tierAt(50, 20)).toBe(1);
    expect(region.tierAt(0, 250)).toBe(1);
  });
  it("is 2 outside, and contains() follows tier < 2", () => {
    expect(region.tierAt(150, 150)).toBe(2); // the L's notch
    expect(region.tierAt(-80, 0)).toBe(2);
    expect(region.contains(150, 150)).toBe(false);
    expect(region.contains(0, 250)).toBe(true);
  });
  it("frames the easement and the neighbourhood", () => {
    expect(region.easementBounds()).toEqual([0, -5, 100, 5]);
    expect(region.bounds()).toEqual([-50, -50, 200, 300]);
    expect(region.centre()).toEqual([50, 0]);
  });
});

describe("the distance fields", () => {
  it("insideRings is even-odd", () => {
    expect(insideRings(0, 0, [hood])).toBe(true);
    expect(insideRings(0, 0, [hood, [[-10, -10], [10, -10], [10, 10], [-10, 10]]])).toBe(false); // a hole
  });
  it("the signed distance is negative inside, positive outside, and metres to the nearest edge", () => {
    expect(signedDistanceToRings(50, 0, easement)).toBeCloseTo(-5, 9);
    expect(signedDistanceToRings(50, 8, easement)).toBeCloseTo(3, 9);
    expect(signedDistanceToRings(103, 9, easement)).toBeCloseTo(5, 9);
  });
  it("the neighbourhood field is negative inside, positive outside, and metres to the outline", () => {
    const size = 64, b: [number, number, number, number] = [-100, -100, 300, 350];
    const f = region.signedField([hood], b, size);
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
  it("hands the shader every edge, the neighbourhood's first, then the easement's", () => {
    const e = edgeSegments(region);
    expect(e.hoodCount).toBe(6);
    expect(e.easementStart).toBe(6);
    expect(e.easementCount).toBe(4);
    expect(Array.from(e.data.slice(0, 4))).toEqual([-50, -50, 200, -50]);
    expect(Array.from(e.data.slice(4 * 6, 4 * 6 + 4))).toEqual([0, -5, 100, -5]);
    expect(e.texture.image.width).toBe(256);
  });
});

describe("Region.nearestInside", () => {
  it("leaves a point already on the board where it is, at no distance", () => {
    expect(region.nearestInside(0, 250)).toEqual({ x: 0, y: 250, outsideM: 0 });
  });
  it("brings a point just off the board to its nearest edge, a little inside, and says how far out it was", () => {
    const a = region.nearestInside(-80, 0)!; // 30 m west of the L's west edge (x = -50)
    expect(a.outsideM).toBeCloseTo(30, 1);
    expect(region.contains(a.x, a.y)).toBe(true);
    expect(a.x).toBeGreaterThan(-50); expect(a.x).toBeLessThan(-45); expect(a.y).toBeCloseTo(0, 1);
    const b = region.nearestInside(120, 400)!; // above the arm's top (y = 300) and east of it
    expect(region.contains(b.x, b.y)).toBe(true);
    expect(b.outsideM).toBeGreaterThan(100);
  });
  it("takes the notch's nearest edge, not the far side", () => {
    const n = region.nearestInside(150, 150)!; // in the L's notch: 50 from the arm's east edge (x = 50), 100 from the foot's top (y = 50)
    expect(n.outsideM).toBeCloseTo(100, 0);
    expect(region.contains(n.x, n.y)).toBe(true);
  });
});

describe("Region.distanceTexture: the coarse field the shaders read", () => {
  const b: [number, number, number, number] = [-60, -60, 160, 60], size = 32;
  it("is half floats, two channels: half the bytes of floats, and filtered on every WebGL2 phone without an extension", () => {
    const t = region.distanceTexture(b, size);
    expect(t.type).toBe(HalfFloatType);
    expect(t.format).toBe(RGFormat);
    expect(t.image.data).toBeInstanceOf(Uint16Array);
    expect(t.image.data!.byteLength).toBe(size * size * 4);
    expect(t.minFilter).toBe(LinearFilter);
  });
  it("holds the float field's distances: to under a centimetre within 16 m of an edge (the shaders measure exactly inside 14 m), to 0.1 % beyond", () => {
    const f = region.distanceField(b, size), t = region.distanceTexture(b, size), half = t.image.data as unknown as Uint16Array;
    expect(f.data.length).toBe(size * size * 2);
    let near = 0, far = 0;
    for (let i = 0; i < f.data.length; i++) {
      const d = f.data[i]!, h = DataUtils.fromHalfFloat(half[i]!);
      if (Math.abs(d) < 16) near = Math.max(near, Math.abs(h - d)); else far = Math.max(far, Math.abs(h - d) / Math.abs(d));
      expect(Math.sign(h)).toBe(Math.sign(d));
    }
    expect(near).toBeLessThan(0.01);
    expect(far).toBeLessThan(0.001);
  });
});

describe("halfFloats: floats to half floats in one pass, without a call per value (2 M values on a phone at start)", () => {
  it("matches three's own conversion to within one step of the last digit, signs and zeros included", () => {
    const xs = [0, -0, 1, -1, 0.5, 13.99, -13.99, 14.01, 399.9, -400, 1e-3, -2.5e-5, 6e-8, 65504, 1e-9];
    for (let k = 0; k < 2000; k++) xs.push((k - 1000) * 0.4137);
    const out = halfFloats(new Float32Array(xs));
    xs.forEach((x, i) => {
      const mine = DataUtils.fromHalfFloat(out[i]!), theirs = DataUtils.fromHalfFloat(DataUtils.toHalfFloat(x));
      expect(Math.abs(mine - x)).toBeLessThanOrEqual(Math.abs(theirs - x) + 1e-12);
      expect(Math.abs(out[i]! - DataUtils.toHalfFloat(x))).toBeLessThanOrEqual(1);
    });
    expect(out[1]).toBe(0x8000);
  });
});
