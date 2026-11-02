import { describe, expect, it } from "vitest";
import { BoxGeometry, Group, Mesh, MeshBasicMaterial } from "three";
import { MAX_SINK_M, MAX_SKIRT_M, PAD_M, feetOf, isPad, padSkirt, pressPick, settleHeight, standOn, type RayHit } from "./55-raise-the-objects";

// ground rising half a metre per metre to the north
const bank = (_x: number, y: number) => 0.5 * y;
const square = (r: number): [number, number][] => [[r, r], [r, -r], [-r, r], [-r, -r]];

describe("settleHeight", () => {
  it("stands on flat ground at its height", () => {
    expect(settleHeight(() => 4, 10, 20, square(1.5), 30)).toBe(4);
  });
  it("sinks to the lowest ground under its feet on a slope, however it is turned", () => {
    expect(settleHeight(bank, 0, 0, square(0.5), 0)).toBeCloseTo(-0.25, 6);
    expect(settleHeight(bank, 0, 0, square(0.4), 45)).toBeCloseTo(-0.2 * Math.SQRT2, 6);
  });
  it("turns its feet clockwise from north with the object", () => {
    // one foot 0.5 m east: turned 90° clockwise it stands 0.5 m south
    expect(settleHeight(bank, 0, 0, [[0.5, 0]], 90)).toBeCloseTo(-0.25, 6);
  });
  it("never sinks more than MAX_SINK_M below the ground at its centre (one corner over a dip does not bury it)", () => {
    expect(MAX_SINK_M).toBeCloseTo(0.3, 6);
    expect(settleHeight(bank, 0, 0, square(2), 0)).toBeCloseTo(-MAX_SINK_M, 6);
    const dip = (x: number, y: number) => (x > 2 && y > 2 ? -1 : 0);
    expect(settleHeight(dip, 0, 0, square(2.5), 0)).toBeCloseTo(-MAX_SINK_M, 6);
  });
  it("stands at its centre when it has no feet, and ignores samples off the grid", () => {
    expect(settleHeight(bank, 0, 4, [], 0)).toBeCloseTo(2, 6);
    expect(settleHeight((x) => (x > 0 ? Number.NaN : 2), 0, 0, square(1), 0)).toBe(2);
  });
});

describe("feetOf", () => {
  it("is the extent of what the object stands on, not its whole size", () => {
    // a table: a 2.7 by 1.5 m top 0.76 m up on one pedestal 0.4 m square
    const table = new Group();
    const top = new Mesh(new BoxGeometry(2.7, 0.04, 1.5), new MeshBasicMaterial());
    top.position.y = 0.76;
    const leg = new Mesh(new BoxGeometry(0.4, 0.76, 0.4), new MeshBasicMaterial());
    leg.position.set(0.5, 0.38, -0.2); // north of the centre (three's z points south)
    table.add(top, leg);
    const feet = feetOf(table);
    const xs = feet.map((f) => f[0]), ys = feet.map((f) => f[1]);
    expect(Math.min(...xs)).toBeCloseTo(0.3, 6);
    expect(Math.max(...xs)).toBeCloseTo(0.7, 6);
    expect(Math.min(...ys)).toBeCloseTo(0, 6);
    expect(Math.max(...ys)).toBeCloseTo(0.4, 6);
    expect(feetOf(new Group())).toEqual([]);
  });
});

describe("standOn", () => {
  // parkitecture's probe (2026-11-01): a pickleball court's 18.3 × 9.1 m pad on the bluff at local (−98, −116.9),
  // ground 12.89 m at its centre and 15.27 / 19.33 / 7.95 / 10.42 m under its corners
  const court: [number, number][] = [[-9.15, -4.55], [-9.15, 4.55], [9.15, -4.55], [9.15, 4.55]];
  const bluff = (x: number, y: number) => {
    const dx = x + 98, dy = y + 116.9;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return 12.89;
    return dx < 0 ? (dy < 0 ? 15.27 : 19.33) : (dy < 0 ? 7.95 : 10.42);
  };
  it("tells a pad (a court, a pit, a plaza) from furniture on feet", () => {
    expect(PAD_M).toBe(3);
    expect(isPad(court)).toBe(true);
    expect(isPad([[-0.8, -0.3], [-0.8, 0.3], [0.8, -0.3], [0.8, 0.3]])).toBe(false); // a table's two pedestals
    expect(isPad([])).toBe(false);
  });
  it("stands a pad at the ground at its centre, never below it, its skirt down to the lowest corner, at most 4 m", () => {
    const s = standOn(bluff, -98, -116.9, court, 0);
    expect(s.y).toBeCloseTo(12.89, 6);
    expect(MAX_SKIRT_M).toBe(4);
    expect(s.skirtM).toBeCloseTo(4, 6); // 12.89 − 7.95 = 4.94, capped
    const gentle = standOn((x) => (x > 0 ? 9 : 10), 0, 0, court, 0);
    expect(gentle.y).toBe(10);
    expect(gentle.skirtM).toBeCloseTo(1, 6);
  });
  it("settles furniture on its feet as before, with no skirt", () => {
    const s = standOn(bank, 0, 0, square(0.5), 0);
    expect(s.y).toBeCloseTo(-0.25, 6);
    expect(s.skirtM).toBe(0);
  });
});

describe("padSkirt", () => {
  it("runs a wall of the pad's own material down from under its footprint", () => {
    const pad = new Group();
    const slab = new Mesh(new BoxGeometry(18.3, 0.66, 9.1), new MeshBasicMaterial({ color: "#8a8f94" }));
    slab.position.y = -0.27; // top 0.06 up, skirt 0.6 down
    pad.add(slab);
    const feet = feetOf(pad);
    expect(isPad(feet)).toBe(true);
    const skirt = padSkirt(pad, feet);
    expect(skirt.name).toBe("skirt");
    expect(skirt.material).toBe(slab.material);
    expect(skirt.scale.x).toBeCloseTo(18.3 - 0.02, 4);
    expect(skirt.scale.z).toBeCloseTo(9.1 - 0.02, 4);
    expect(skirt.position.y).toBe(0);
  });
});

describe("pressPick: what a press takes from a ray's hits", () => {
  const all = () => true;
  const hit = (layer: RayHit["layer"], distance: number, id: string | null = null): RayHit => ({ layer, distance, id });
  it("takes the drawing behind a nearer crown or building: they never block a drawing (the bench under a crown, 2026-11-01)", () => {
    expect(pressPick([hit("trees", 40), hit("drawing", 45, "bench")], all)).toEqual({ id: "bench", distance: 45 });
    expect(pressPick([hit("buildings", 30), hit("drawing", 45, "bench")], all)).toEqual({ id: "bench", distance: 45 });
    expect(pressPick([hit("drawing", 45, "bench"), hit("trees", 40)], all)).toEqual({ id: "bench", distance: 45 }); // in any order
  });
  it("still lets a nearer bridge or pier hide a drawing (the viaduct's deck takes a press)", () => {
    expect(pressPick([hit("bridges", 30), hit("drawing", 45, "lane")], all)).toEqual({ id: null, distance: 30 });
    expect(pressPick([hit("trees", 20), hit("piers", 30), hit("drawing", 45, "lane")], all)).toEqual({ id: null, distance: 30 });
  });
  it("takes the nearest of several drawings, and nothing from a crown or a building alone", () => {
    expect(pressPick([hit("drawing", 50, "far"), hit("drawing", 44, "near"), hit("trees", 40)], all)).toEqual({ id: "near", distance: 44 });
    expect(pressPick([hit("trees", 40), hit("buildings", 60)], all)).toBeNull();
    expect(pressPick([], all)).toBeNull();
  });
  it("does not see a hidden layer at all: its hits neither block nor take", () => {
    const noBridges = (l: string) => l !== "bridges";
    expect(pressPick([hit("bridges", 30), hit("drawing", 45, "lane")], noBridges)).toEqual({ id: "lane", distance: 45 });
    expect(pressPick([hit("bridges", 30)], noBridges)).toBeNull();
  });
});
