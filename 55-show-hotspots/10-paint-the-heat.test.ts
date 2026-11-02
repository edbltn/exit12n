import { describe, expect, it } from "vitest";
import { alphaFor, fadeIn, heatBounds, heatToRGBA, rgbOf } from "./10-paint-the-heat";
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
    const px = heatToRGBA(r.heat, (t) => colours[t]!, { feather: false });
    const { width, height } = r.heat;
    const at = (x: number, y: number) => { const row = height - 1 - Math.floor(y + 4), col = Math.floor(x + 4); return Array.from(px.subarray((row * width + col) * 4, (row * width + col) * 4 + 4)); };
    expect(at(1.5, 0.5)).toEqual([...rgbOf("#5a8a1f"), Math.round(255 * 0.6)]); // overlap: the tree, the top of the range
    expect(at(3.5, 0.5)).toEqual([...rgbOf("#7a3fb5"), Math.round(255 * 0.06)]); // the bench alone: one vote
    expect(at(-3.5, 3.5)[3]).toBe(0); // empty ground
    expect(at(1.5, -1.5)[0]).toBe(rgbOf("#5a8a1f")[0]); // south of centre is lower in the image, still the tree
    expect(heatBounds(r.heat)).toEqual([-4, -4, 6, 4]);
  });

  const lane = (id: string, widthM: number, upVoters: number, dy = 0): Submission => ({
    id, kind: "line", typeId: "add-tree", widthM, color: "#000000", coords: [[-20, dy, 0], [20, dy, 0]], authorId: `a-${id}`,
    votes: Array.from({ length: upVoters }, (_, i) => ({ voterId: `${id}-v${i}`, dir: 1 as const })), createdAt: 1,
  });
  const box = { cellM: 1, bounds: { minX: -24, minY: -12, maxX: 24, maxY: 12 } };

  it("paints a wider overlapping proposal of the same type at most 0.6 times the narrower, whatever the votes", () => {
    // the wide fork has more votes than the narrow lane it widens
    const r = findHotspots([lane("narrow", 2, 1), lane("wide", 8, 4)], box);
    const px = heatToRGBA(r.heat, (t) => colours[t]!, { feather: false });
    const { width, height } = r.heat;
    const alpha = (x: number, y: number) => px[((height - 1 - Math.floor(y + 12)) * width + Math.floor(x + 24)) * 4 + 3]!;
    const core = alpha(0, 0.5), margin = alpha(0, 3.5); // on the narrow lane, and on the wide one's margin only
    expect(margin).toBeGreaterThan(0);
    expect(margin).toBeLessThanOrEqual(Math.ceil(0.6 * core));
  });

  it("feathers each edge over about a cell, so the colour fades instead of stepping", () => {
    const r = findHotspots([sub("t", 0, "add-tree", 3)], { cellM: 1, bounds: { minX: -8, minY: -8, maxX: 8, maxY: 8 } });
    const hard = heatToRGBA(r.heat, (t) => colours[t]!, { feather: false });
    const soft = heatToRGBA(r.heat, (t) => colours[t]!);
    const { width, height } = r.heat;
    const a = (px: Uint8ClampedArray, x: number, y: number) => px[((height - 1 - Math.floor(y + 8)) * width + Math.floor(x + 8)) * 4 + 3]!;
    expect(a(soft, 0.5, 0.5)).toBe(a(hard, 0.5, 0.5)); // the inside keeps its strength
    expect(a(hard, 2.5, 0.5)).toBe(0); // just outside the 4 m square: nothing, then a hard step
    expect(a(soft, 2.5, 0.5)).toBeGreaterThan(0); // feathered: a little colour beyond the edge
    expect(a(soft, 1.5, 0.5)).toBeLessThan(a(hard, 1.5, 0.5)); // and a little less just inside it
    expect(Array.from(soft.subarray(((height - 1 - 8) * width + 10) * 4, ((height - 1 - 8) * width + 10) * 4 + 3))).toEqual(rgbOf("#5a8a1f")); // the colour, not darkened by the fade
  });
});

describe("the placement fade (pulseIn): the painter blends the old heat into the new, no recompute per step", () => {
  it("runs from nothing at the start to all of it at the end, linearly", () => {
    expect(fadeIn(1000, 1000, 600)).toBe(0);
    expect(fadeIn(1300, 1000, 600)).toBeCloseTo(0.5);
    expect(fadeIn(1600, 1000, 600)).toBe(1);
  });
  it("clamps before the start and after the end, and a zero-length fade is done", () => {
    expect(fadeIn(900, 1000, 600)).toBe(0);
    expect(fadeIn(5000, 1000, 600)).toBe(1);
    expect(fadeIn(1000, 1000, 0)).toBe(1);
  });
});
