import { describe, expect, it } from "vitest";
import { shortestSurfacePath, type HeightField, chord3D, polylineLength } from "./10-route-over-the-surface";

function field(width: number, height: number, fn: (c: number, r: number) => number): HeightField {
  const heights = new Float32Array(width * height);
  for (let r = 0; r < height; r++) for (let c = 0; c < width; c++) heights[r * width + c] = fn(c, r);
  return { width, height, cellEastM: 1, cellNorthM: 1, heights };
}

describe("shortestSurfacePath", () => {
  it("on flat ground is the straight line, with the chord's length", () => {
    const f = field(60, 40, () => 5);
    const p = shortestSurfacePath(f, [3, 3], [50, 30]);
    expect(p.cells[0]).toEqual([3, 3]);
    expect(p.cells[p.cells.length - 1]).toEqual([50, 30]);
    const chord = chord3D(f, [3, 3], [50, 30]);
    expect(p.lengthM).toBeGreaterThanOrEqual(chord - 1e-6);
    expect(p.lengthM).toBeLessThan(chord * 1.03);
    for (const [x, y] of p.points) {
      // every point lies near the straight chord
      const t = (x - 3) / (50 - 3);
      expect(Math.abs(y - (3 + t * (30 - 3)))).toBeLessThan(2.5);
    }
  });

  it("goes around a tall thin ridge instead of over it", () => {
    // Ridge: a 40 m wall along column 30, rows 5..34 of a 60×40 field.
    const f = field(60, 40, (c, r) => (c === 30 && r >= 5 && r <= 34 ? 40 : 0));
    const p = shortestSurfacePath(f, [10, 20], [50, 20]);
    const chord = chord3D(f, [10, 20], [50, 20]);
    expect(p.lengthM).toBeGreaterThan(chord * 1.2); // clearly longer than the chord
    const crossing = p.cells.find(([c]) => c === 30)!;
    expect(crossing[1] < 5 || crossing[1] > 34).toBe(true); // passes beyond the ridge's ends
  });

  it("reports 3D length at least the 3D chord and never below the 2D chord", () => {
    const f = field(80, 80, (c, r) => 10 * Math.sin(c / 7) * Math.cos(r / 9));
    const p = shortestSurfacePath(f, [5, 70], [75, 8]);
    expect(p.lengthM).toBeGreaterThanOrEqual(chord3D(f, [5, 70], [75, 8]) - 1e-6);
    expect(p.lengthM).toBeGreaterThanOrEqual(Math.hypot(70, 62) - 1e-6);
    expect(polylineLength(p.points)).toBeLessThanOrEqual(p.lengthM + 1e-6); // chords never exceed the draped length
  });

  it("returns a single point when start equals end", () => {
    const f = field(10, 10, () => 1);
    const p = shortestSurfacePath(f, [4, 4], [4, 4]);
    expect(p.cells).toEqual([[4, 4]]);
    expect(p.lengthM).toBe(0);
  });
});
