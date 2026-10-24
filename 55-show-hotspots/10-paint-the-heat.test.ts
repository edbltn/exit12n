import { describe, expect, it } from "vitest";
import { alphaFor, heatBounds, heatToRGBA, rgbOf } from "./10-paint-the-heat";
import { findHotspots } from "@find-hotspots/00-find-hotspots";
import type { Submission } from "@find-hotspots/00-find-hotspots";

const sub = (id: string, x: number, typeId: string, upVoters: number): Submission => ({
  id, kind: "point", typeId, widthM: 4, shape: "square", color: "#000000", coords: [[x, 0, 0]], authorId: `a-${id}`,
  votes: Array.from({ length: upVoters }, (_, i) => ({ voterId: `${id}-v${i}`, dir: 1 as const })), createdAt: 1,
});
const colours: Record<string, string> = { "add-tree": "#5a8a1f", "add-bench": "#7a3fb5" };

describe("heat image", () => {
  it("makes one vote all but transparent, two faint, and the most voted about 0.6, on a soft curve", () => {
    expect(alphaFor(0, 9)).toBe(0);
    expect(alphaFor(1, 9)).toBeCloseTo(0.06);
    expect(alphaFor(1, 1)).toBeCloseTo(0.06);
    expect(alphaFor(2, 9)).toBeLessThan(0.2);
    expect(alphaFor(9, 9)).toBeCloseTo(0.6);
    expect(alphaFor(0.5, 9)).toBeCloseTo(0.03); // ramping in
    for (let v = 1; v < 9; v++) expect(alphaFor(v + 1, 9)).toBeGreaterThan(alphaFor(v, 9));
  });

  it("paints each cell in its dominant proposal's type colour, north row first", () => {
    // a tree with 4 votes overlapping a bench with 1: the overlap is the tree's
    const r = findHotspots([sub("t", 0, "add-tree", 3), sub("b", 2, "add-bench", 0)], { cellM: 1, bounds: { minX: -4, minY: -4, maxX: 6, maxY: 4 } });
    const px = heatToRGBA(r.heat, (t) => colours[t]!);
    const { width, height } = r.heat;
    const at = (x: number, y: number) => { const row = height - 1 - Math.floor(y + 4), col = Math.floor(x + 4); return Array.from(px.subarray((row * width + col) * 4, (row * width + col) * 4 + 4)); };
    expect(at(1.5, 0.5)).toEqual([...rgbOf("#5a8a1f"), Math.round(255 * 0.6)]); // overlap: the tree, the top of the range
    expect(at(3.5, 0.5)).toEqual([...rgbOf("#7a3fb5"), Math.round(255 * 0.06)]); // the bench alone: one vote
    expect(at(-3.5, 3.5)[3]).toBe(0); // empty ground
    expect(at(1.5, -1.5)[0]).toBe(rgbOf("#5a8a1f")[0]); // south of centre is lower in the image, still the tree
    expect(heatBounds(r.heat)).toEqual([-4, -4, 6, 4]);
  });
});
