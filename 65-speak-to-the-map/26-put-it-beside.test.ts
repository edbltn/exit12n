import { describe, expect, it } from "vitest";
import { MARGIN_M, besideThe, type Obstacle } from "./26-put-it-beside";

const square = (x0: number, y0: number, x1: number, y1: number): Obstacle => {
  const ring: [number, number][] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, radiusM: Math.hypot(x1 - x0, y1 - y0) / 2, ring };
};
const inside = (o: Obstacle, p: [number, number]) => p[0] >= Math.min(...o.ring!.map((q) => q[0])) && p[0] <= Math.max(...o.ring!.map((q) => q[0])) && p[1] >= Math.min(...o.ring!.map((q) => q[1])) && p[1] <= Math.max(...o.ring!.map((q) => q[1]));

describe("beside a place, not on it", () => {
  const courts = square(0, 0, 40, 20); // 40 × 20 m
  it("stands a few metres off the nearest edge of what is there", () => {
    const p = besideThe([20, 10], [courts], () => true)!;
    expect(inside(courts, p)).toBe(false);
    expect(Math.hypot(p[0] - 20, p[1] - 10)).toBeLessThan(10 + MARGIN_M + 3); // the nearest edge is 10 m away (north or south)
    expect(Math.abs(p[0] - 20)).toBeLessThan(8); // off the middle of that side
  });
  it("keeps clear of everything else standing there, courts side by side included", () => {
    const next = square(42, 0, 82, 20); // a court two metres east of the first
    const p = besideThe([20, 10], [courts, next], () => true)!;
    for (const o of [courts, next]) expect(inside(o, p)).toBe(false);
    expect(p[0] > 38 && p[0] < 44 && p[1] > 0 && p[1] < 20).toBe(false); // not in the gap between them
  });
  it("takes ground that can hold it: not the side that cannot", () => {
    const can = (x: number, y: number) => y >= 0; // nothing south of y = 0
    const p = besideThe([20, 10], [courts], can)!;
    expect(p[1]).toBeGreaterThan(20);
  });
  it("is deterministic, and leans toward the side he looks from when the sides are alike", () => {
    const sq = square(0, 0, 20, 20);
    const east = besideThe([10, 10], [sq], () => true, [100, 10])!;
    const west = besideThe([10, 10], [sq], () => true, [-100, 10])!;
    expect(east[0]).toBeGreaterThan(20);
    expect(west[0]).toBeLessThan(0);
    expect(besideThe([10, 10], [sq], () => true, [100, 10])).toEqual(east);
  });
  it("without anything there, goes a few metres off the point itself", () => {
    const p = besideThe([50, 50], [], () => true)!;
    expect(Math.hypot(p[0] - 50, p[1] - 50)).toBeGreaterThan(0);
    expect(Math.hypot(p[0] - 50, p[1] - 50)).toBeLessThanOrEqual(MARGIN_M + 1);
  });
  it("gives up (null) when nothing near can hold it", () => {
    expect(besideThe([20, 10], [courts], () => false)).toBeNull();
  });
});
