import { describe, expect, it } from "vitest";
import { findHotspots } from "./00-find-hotspots";
import { ln, pt } from "./check-it-works/10-build-test-submissions";

const heatMass = (a: Float32Array, cellM: number) => a.reduce((s, v) => s + v, 0) * cellM * cellM;

describe("heat", () => {
  it("adds the same total heat per submission however wide its brush (a 2 m brush's worth), in separate layers", () => {
    const ref = Math.PI; // a 2 m-diameter circle
    for (const [shape, widthM] of [["circle", 10], ["square", 10], ["circle", 2], ["square", 0.8], ["circle", 0.5]] as const) {
      const heat = findHotspots([pt("k1", 0.3, 0.2, { widthM, shape })]).heat;
      expect(heatMass(heat.point, heat.cellM) / ref).toBeGreaterThan(0.97);
      expect(heatMass(heat.point, heat.cellM) / ref).toBeLessThan(1.03);
      expect(heatMass(heat.line, heat.cellM)).toBe(0);
    }
    for (const widthM of [0.5, 1.8, 6, 20]) {
      const heat = findHotspots([ln("k3", 0, 0, 100, 0, { widthM })]).heat;
      expect(heatMass(heat.point, heat.cellM)).toBe(0);
      expect(heatMass(heat.line, heat.cellM) / (100 * 2)).toBeGreaterThan(0.95);
      expect(heatMass(heat.line, heat.cellM) / (100 * 2)).toBeLessThan(1.05);
    }
  });

  it("one person's 8 m line reads cooler than five people's overlapping 1.8 m lines", () => {
    const wide = ln("wide", 0, 0, 100, 0, { widthM: 8, authorId: "solo" });
    const lanes = [0, 0.4, -0.4, 0.8, -0.8].map((off, i) => ln(`lane${i}`, 0, 60 + off, 100, 60 + off, { widthM: 1.8, authorId: `p${i}` }));
    const { heat, hotspots } = findHotspots([wide, ...lanes]);
    const band = (y0: number, y1: number) => {
      let peak = 0;
      let sum = 0;
      let n = 0;
      for (let row = 0; row < heat.height; row++) {
        const y = heat.originY + (row + 0.5) * heat.cellM;
        if (y < y0 || y > y1) continue;
        for (let col = 0; col < heat.width; col++) {
          const v = heat.combined[row * heat.width + col]!;
          if (v <= 0) continue;
          peak = Math.max(peak, v);
          sum += v;
          n++;
        }
      }
      return { peak, mean: sum / n };
    };
    const solo = band(-10, 10);
    const crowd = band(50, 70);
    expect(crowd.peak).toBeGreaterThan(solo.peak);
    expect(crowd.mean).toBeGreaterThan(solo.mean);
    // Heat and rank agree: the five-person corridor ranks first.
    expect(hotspots[0]!.memberIds).toContain("lane0");
  });

  it("two people's 8 m lines read cooler than five people's 1.8 m lanes drawn a little apart (the demo's misleading band)", () => {
    const wide = [0, 0.5].map((off, i) => ln(`wide${i}`, 0, off, 100, off, { widthM: 8, authorId: `w${i}` }));
    const lanes = [0, 1, -1, 2, -2].map((off, i) => ln(`lane${i}`, 0, 60 + off, 100, 60 + off, { widthM: 1.8, authorId: `p${i}` }));
    const { heat, hotspots } = findHotspots([...wide, ...lanes]);
    const meanIn = (y0: number, y1: number) => {
      let sum = 0;
      let n = 0;
      for (let row = 0; row < heat.height; row++) {
        const y = heat.originY + (row + 0.5) * heat.cellM;
        if (y < y0 || y > y1) continue;
        for (let col = 0; col < heat.width; col++) {
          const v = heat.combined[row * heat.width + col]!;
          if (v > 0) {
            sum += v;
            n++;
          }
        }
      }
      return sum / n;
    };
    expect(meanIn(50, 70)).toBeGreaterThan(meanIn(-10, 10));
    expect(hotspots[0]!.memberIds).toContain("lane0");
  });

  it("does not double-paint a line's own joints", () => {
    const zigzag = ln("k5", 0, 0, 50, 0, { widthM: 4, stepM: 0.5 });
    const heat = findHotspots([zigzag]).heat;
    let peak = 0;
    for (const v of heat.line) peak = Math.max(peak, v);
    expect(peak).toBeLessThanOrEqual(2 / 4 + 1e-6); // a single stroke never exceeds its intensity (reference width / width)
  });

  it("weights by votes and exposes a combined view in [0, 1)", () => {
    const liked = pt("k6", 0, 0, { widthM: 4, votes: [{ voterId: "x", dir: 1 }, { voterId: "y", dir: 1 }] });
    const plain = pt("k7", 100, 0, { widthM: 4 });
    const { heat } = findHotspots([liked, plain, ln("k8", 0, 50, 100, 50)]);
    const at = (x: number, y: number) =>
      heat.point[Math.floor((y - heat.originY) / heat.cellM) * heat.width + Math.floor((x - heat.originX) / heat.cellM)];
    expect(at(0.5, 0.5)).toBeCloseTo(3 * at(100.5, 0.5)!, 5);
    for (const v of heat.combined) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it("respects fixed bounds and coarsens the grid to maxGridSide", () => {
    const { heat } = findHotspots([pt("k9", 0, 0)], { bounds: { minX: -400, minY: -400, maxX: 400, maxY: 400 }, maxGridSide: 400 });
    expect(heat.cellM).toBe(2);
    expect(heat.width).toBeLessThanOrEqual(401);
    expect(heat.originX).toBeLessThanOrEqual(-400);
  });
});
