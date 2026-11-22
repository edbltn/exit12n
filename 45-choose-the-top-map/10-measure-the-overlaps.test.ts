import { describe, expect, it } from "vitest";
import type { TopProposal, XY } from "./05-define-the-contract";
import { conflicts, footprintOf, OverlapTable, overlapArea } from "./10-measure-the-overlaps";
import { pointInPolygon, strokeOutline } from "../50-find-proposal-areas/07-measure-geometry";

const keyed = (p: Omit<TopProposal, "geometryKey" | "phase" | "removal" | "createdAt">): TopProposal =>
  ({ ...p, createdAt: 0, phase: 1, removal: false, geometryKey: JSON.stringify([p.kind, p.shape, p.widthM, p.lengthM, p.rotationDeg, p.coords]) });
const square = (id: string, x: number, y: number, side: number, rotationDeg = 0, lengthM?: number): TopProposal =>
  keyed({ id, kind: "point", shape: "square", widthM: side, lengthM, rotationDeg, coords: [[x, y, 0]] });
const circle = (id: string, x: number, y: number, r: number): TopProposal =>
  keyed({ id, kind: "point", shape: "circle", widthM: 2 * r, coords: [[x, y, 0]] });
const path = (id: string, pts: XY[], widthM: number): TopProposal =>
  keyed({ id, kind: "line", widthM, coords: pts.map(([x, y]) => [x, y, 0] as const) });

const area = (a: TopProposal, b: TopProposal) => overlapArea(footprintOf(a)!, footprintOf(b)!);

/** The overlap by brute force: a fine raster over both boxes with exact inside tests. */
function rasterOverlap(a: TopProposal, b: TopProposal, step: number): number {
  const fa = footprintOf(a)!;
  const fb = footprintOf(b)!;
  const inside = (p: TopProposal, x: number, y: number): boolean => {
    const c = p.coords[0]!;
    if (p.kind === "line") return pointInPolygon(x, y, strokeOutline(p.coords.map((q) => [q[0], q[1], 0]), p.widthM / 2));
    if (p.shape !== "square") return Math.hypot(x - c[0]!, y - c[1]!) <= p.widthM / 2;
    const t = ((p.rotationDeg ?? 0) * Math.PI) / 180;
    const dx = x - c[0]!, dy = y - c[1]!;
    return Math.abs(dx * Math.cos(t) - dy * Math.sin(t)) <= p.widthM / 2 && Math.abs(dx * Math.sin(t) + dy * Math.cos(t)) <= (p.lengthM ?? p.widthM) / 2;
  };
  const x0 = Math.max(fa.minX, fb.minX), x1 = Math.min(fa.maxX, fb.maxX);
  const y0 = Math.max(fa.minY, fb.minY), y1 = Math.min(fa.maxY, fb.maxY);
  let n = 0;
  for (let y = y0 + step / 2; y < y1; y += step) for (let x = x0 + step / 2; x < x1; x += step) if (inside(a, x, y) && inside(b, x, y)) n++;
  return n * step * step;
}

describe("the overlap of two shapes", () => {
  it("is exact for two axis-aligned squares", () => {
    expect(area(square("a", 0, 0, 2), square("b", 1, 0, 4))).toBeCloseTo(4, 9);
    expect(area(square("c", 10, 0, 2), square("e", 11.5, 0, 2))).toBeCloseTo(1, 9);
    expect(area(square("c", 10, 0, 2), square("x", 20, 0, 2))).toBe(0);
  });

  it("is the regular octagon for a square and itself turned 45°", () => {
    expect(area(square("a", 0, 0, 2), square("b", 0, 0, 2, 45))).toBeCloseTo(8 * (Math.SQRT2 - 1), 9);
  });

  it("turns a rectangle clockwise from north", () => {
    // 4 east-west by 1 north-south, turned 90°: 1 east-west by 4 north-south
    const r = square("r", 0, 0, 4, 90, 1);
    expect(area(r, square("n", 0, 1.5, 1))).toBeCloseTo(1, 6);
    expect(area(r, square("e", 1.5, 0, 1))).toBeCloseTo(0, 6);
  });

  it("matches the closed-form lens for two circles within 0.5 %", () => {
    const lens = (r1: number, r2: number, d: number) =>
      r1 * r1 * Math.acos((d * d + r1 * r1 - r2 * r2) / (2 * d * r1)) +
      r2 * r2 * Math.acos((d * d + r2 * r2 - r1 * r1) / (2 * d * r2)) -
      0.5 * Math.sqrt((-d + r1 + r2) * (d + r1 - r2) * (d - r1 + r2) * (d + r1 + r2));
    for (const [r1, r2, d] of [[2, 1.5, 2], [1, 1, 1], [3, 1, 2.5], [5, 4, 1.5]] as const) {
      const got = area(circle("a", 0, 0, r1), circle("b", d, 0, r2));
      expect(Math.abs(got - lens(r1, r2, d)) / lens(r1, r2, d)).toBeLessThan(0.005);
    }
    // one inside the other: the smaller one's whole area
    expect(area(circle("a", 0, 0, 3), circle("b", 0.5, 0, 1)) / Math.PI).toBeCloseTo(1, 6);
  });

  it("gives a circle the area of the circle, not of its 64-gon", () => {
    expect(footprintOf(circle("a", 0, 0, 2))!.area / (4 * Math.PI)).toBeCloseTo(1, 9);
  });

  it("samples a path against a shape within 2 % of the smaller area", () => {
    const cases: [TopProposal, TopProposal][] = [
      [path("p", [[-10, 0], [0, 0], [0, 10]], 2), circle("c", 0, 0, 3)],
      [path("p", [[-10, -10], [10, 10]], 3), square("s", 0, 0, 4, 20)],
      [path("p", [[-8, 0], [8, 0]], 2), path("q", [[0, -8], [0, 8]], 2)],
      [path("p", [[0, 0], [5, 1], [9, -2], [14, 3]], 1.5), square("s", 7, 0, 6, 0, 3)],
      [path("p", [[-20, -3], [20, 3]], 4), path("q", [[-20, 2], [20, -2]], 4)],
    ];
    for (const [a, b] of cases) {
      const fine = rasterOverlap(a, b, 0.02);
      const small = Math.min(footprintOf(a)!.area, footprintOf(b)!.area);
      expect(Math.abs(area(a, b) - fine) / small).toBeLessThan(0.02);
      expect(area(b, a)).toBeCloseTo(area(a, b), 9);
    }
  });

  it("samples within 2 % on random paths against random shapes", async () => {
    const { rng } = await import("./check-it-works/05-make-random-maps");
    const r = rng(42);
    for (let k = 0; k < 24; k++) {
      const pts: XY[] = [[(r() - 0.5) * 6, (r() - 0.5) * 6]];
      for (let i = 0; i < 1 + Math.floor(r() * 4); i++) pts.push([pts[i]![0] + (r() - 0.5) * 16, pts[i]![1] + (r() - 0.5) * 16]);
      const p = path("p", pts, 0.5 + r() * 3);
      const kind = r();
      const other = kind < 0.35 ? circle("c", (r() - 0.5) * 4, (r() - 0.5) * 4, 1 + r() * 4)
        : kind < 0.7 ? square("s", (r() - 0.5) * 4, (r() - 0.5) * 4, 1 + r() * 6, r() * 180, 1 + r() * 6)
        : path("q", [[(r() - 0.5) * 20, (r() - 0.5) * 20], [(r() - 0.5) * 20, (r() - 0.5) * 20]], 0.5 + r() * 3);
      const fine = rasterOverlap(p, other, 0.03);
      const small = Math.min(footprintOf(p)!.area, footprintOf(other)!.area);
      expect(Math.abs(area(p, other) - fine) / small, `case ${k}`).toBeLessThan(0.02);
    }
  });

  it("stays right for long thin diagonal paths (no sampling grid coarser than the stroke)", () => {
    // two 1 m strips along (1, 1), the second 0.7 m east: 0.495 m apart across, 0.495 m along; each 142.42 m long
    const along = 100 * Math.SQRT2 + 1, d = 0.7 / Math.SQRT2;
    const a = path("a", [[0, 0], [100, 100]], 1);
    expect(footprintOf(a)!.area / along).toBeCloseTo(1, 3);
    const got = area(a, path("b", [[0.7, 0], [100.7, 100]], 1));
    expect(Math.abs(got - (1 - d) * (along - d)) / ((1 - d) * (along - d))).toBeLessThan(0.02);
    expect(area(a, path("c", [[0, 0], [100, 100]], 1)) / footprintOf(a)!.area).toBeCloseTo(1, 2);
  });

  it("counts a path that doubles back over itself once, in its area as in its overlaps", () => {
    const hairpin = path("h", [[0, 0], [50, 0], [50, 0.4], [0, 0.4]], 2);
    const covered = rasterOverlap(hairpin, hairpin, 0.02);
    expect(Math.abs(footprintOf(hairpin)!.area - covered) / covered).toBeLessThan(0.01);
    expect(area(hairpin, square("s", 25, 0.2, 4)) / 9.6).toBeCloseTo(1, 2); // 4 wide, and the union is 2.4 m tall there
  });

  it("measures two crossing straight paths as their square of crossing", () => {
    const got = area(path("p", [[-8, 0], [8, 0]], 2), path("q", [[0, -8], [0, 8]], 2));
    expect(Math.abs(got - 4) / 4).toBeLessThan(0.02);
  });
});

describe("conflict", () => {
  it("holds strictly over 10 % of the smaller area (D at 11.8 is exactly 10 %, at 11.79 just over)", () => {
    const c = footprintOf(square("c", 10, 0, 2))!;
    const at = (x: number) => {
      const d = footprintOf(square("d", x, 0, 2))!;
      return conflicts(overlapArea(c, d), c.area, d.area, 0.1);
    };
    expect(at(11.8)).toBe(false);
    expect(at(11.79)).toBe(true);
    expect(at(11.9)).toBe(false);
  });
});

describe("the overlap table", () => {
  const props = [square("a", 0, 0, 2), square("b", 1, 0, 4), square("c", 10, 0, 2), square("d", 11.9, 0, 2), square("e", 11.5, 0, 2)];

  it("keeps every overlapping pair, both ways, and only those", () => {
    const t = new OverlapTable();
    t.sync(props);
    expect([...t.neighbours("a").keys()]).toEqual(["b"]);
    expect(t.neighbours("b").get("a")).toBeCloseTo(4, 9);
    expect([...t.neighbours("e").keys()].sort()).toEqual(["c", "d"]);
    expect(t.neighbours("d").get("c")).toBeCloseTo(0.2, 9);
    expect(t.area("b")).toBeCloseTo(16, 9);
  });

  it("measures only what changed", () => {
    const t = new OverlapTable();
    t.sync(props);
    const first = t.measured;
    t.sync(props.map((p) => ({ ...p })));
    expect(t.measured).toBe(first);
    t.sync(props.map((p) => (p.id === "d" ? square("d", 11.8, 0, 2) : p)));
    expect(t.measured - first).toBe(2); // d against c and against e, nothing else
    expect(t.neighbours("c").get("d")).toBeCloseTo(0.4, 9);
    t.forget("e");
    expect(t.neighbours("c").has("e")).toBe(false);
    expect(t.neighbours("e").size).toBe(0);
  });

  it("answers the contract's questions about any two proposals, warm or cold", () => {
    const t = new OverlapTable();
    const [a, b, c, d] = props as [TopProposal, TopProposal, TopProposal, TopProposal, TopProposal];
    expect(t.overlapM2(a, b)).toBeCloseTo(4, 9);
    expect(t.conflicts(a, b)).toBe(true);
    expect(t.conflicts(c, d)).toBe(false);
    expect(t.conflicts(c, d, 0.04)).toBe(true);
    const removal = { ...b, removal: true };
    expect(t.conflicts(a, removal)).toBe(false); // a removal competes with removals only (Eric, 11/22 09:59)
    expect(t.conflicts({ ...a, removal: true }, removal)).toBe(true);
    expect(t.conflicts(a, removal, 0.1, { removalsOnlyAmongThemselves: false })).toBe(true); // the rule of 11/21 18:38
    expect(t.conflicts({ ...a, removal: true }, removal, 0.1, { removalsExempt: true })).toBe(false); // the older rule: removals stand aside
    t.sync(props);
    const n = t.measured;
    expect(t.overlapM2(b, a)).toBeCloseTo(4, 9);
    expect(t.measured).toBe(n);
    t.forget("a");
    expect(t.neighbours("b").has("a")).toBe(false);
  });

  it("never counts a path and an object against each other (Eric, 11/21 19:54), path against path and object against object as before", () => {
    const t = new OverlapTable();
    const walk = path("walk", [[-10, 0], [10, 0]], 2);
    const lane = path("lane", [[-10, 0.5], [10, 0.5]], 2);
    const plaza = square("plaza", 0, 0, 4);
    const court = square("court", 1, 0, 4);
    expect(t.overlapM2(walk, plaza)).toBeCloseTo(8, 6); // 50 % of the object's footprint, and still no conflict:
    expect(t.conflicts(walk, plaza)).toBe(false);
    expect(t.conflicts(plaza, walk)).toBe(false);
    expect(t.conflicts(walk, lane)).toBe(true);
    expect(t.conflicts(plaza, court)).toBe(true);
    expect(t.conflicts(walk, plaza, 0.1, { pathsAndObjectsCompete: true })).toBe(true); // the old rule, one option
    // a removal competes with removals only (Eric, 11/22 09:59); with removalsOnlyAmongThemselves off, with its own kind
    const roadGone = { ...walk, id: "road-gone", removal: true, geometryKey: "road-gone" };
    const laneGone = { ...lane, id: "lane-gone", removal: true, geometryKey: "lane-gone" };
    expect(t.conflicts(roadGone, plaza)).toBe(false);
    expect(t.conflicts(roadGone, walk)).toBe(false);
    expect(t.conflicts(roadGone, laneGone)).toBe(true);
    expect(t.conflicts(roadGone, plaza, 0.1, { removalsOnlyAmongThemselves: false })).toBe(false);
    expect(t.conflicts(roadGone, walk, 0.1, { removalsOnlyAmongThemselves: false })).toBe(true);
    // one name never conflicts (Eric, 11/22 10:25)
    expect(t.conflicts({ ...walk, name: "add bike lane" }, { ...lane, name: "add bike lane" })).toBe(false);
    expect(t.conflicts({ ...walk, name: "add bike lane" }, { ...lane, name: "add bike lane" }, 0.1, { sameNamesCompete: true })).toBe(true);
  });

  it("builds the conflict graph on the same rule, and a warm graph follows a change of rule", () => {
    const t = new OverlapTable();
    const ps = [square("plaza", 0, 0, 4), path("walk", [[-10, 0], [10, 0]], 2), square("court", 1, 0, 4), path("lane", [[-10, 0.5], [10, 0.5]], 2)];
    const index = new Map(ps.map((p, i) => [p.id, i]));
    expect(t.conflictGraph(ps, index, 0.1)).toEqual([[2], [3], [0], [1]]); // plaza–court and walk–lane only
    expect(t.conflictGraph(ps, index, 0.1, { pathsAndObjectsCompete: true })).toEqual([[1, 2, 3], [0, 2, 3], [0, 1, 3], [0, 1, 2]]);
    expect(t.conflictGraph(ps, index, 0.1)).toEqual([[2], [3], [0], [1]]);
    // a warm graph follows a change of name: walk and lane named alike no longer conflict
    const named = ps.map((p) => (p.id === "walk" || p.id === "lane" ? { ...p, name: "add bike lane" } : p));
    expect(t.conflictGraph(named, index, 0.1)).toEqual([[2], [], [0], []]);
  });

  it("finds neighbours across grid cells and for long paths", () => {
    const t = new OverlapTable();
    t.sync([path("p", [[-200, 0], [200, 0]], 2), circle("far", 150, 0.5, 1), circle("off", 150, 30, 1)]);
    expect([...t.neighbours("p").keys()]).toEqual(["far"]);
  });
});
