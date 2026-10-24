import { describe, expect, it, vi } from "vitest";

// troika lays out in a worker and needs a DOM; the pure parts tested here need neither
vi.mock("troika-three-text", () => ({ Text: class {} }));
vi.mock("./fonts/RedHatMono.ttf?url", () => ({ default: "font.ttf" }));
const { BANDS, CollisionGrid, NAMES_FROM_M, bandFor, placeAlong, readable } = await import("./62-letter-the-ground");

describe("bandFor", () => {
  it("hides the names nearer than 60 m and beyond 1.2 km, and keeps a band a tenth past its edge", () => {
    expect(bandFor(NAMES_FROM_M - 1)).toBe(-1);
    expect(bandFor(150)).toBe(0);
    expect(bandFor(400)).toBe(1);
    expect(bandFor(900)).toBe(2);
    expect(bandFor(1300)).toBe(-1);
    expect(bandFor(BANDS[0].maxM * 1.05, 0)).toBe(0);
    expect(bandFor(BANDS[0].maxM * 1.15, 0)).toBe(1);
    expect(bandFor(BANDS[1].maxM * 0.95, 2)).toBe(2);
    expect(bandFor(1250, 2)).toBe(-1);
  });
});

describe("placeAlong", () => {
  const street: [number, number][] = [[0, 0], [600, 0], [600, 600]];
  it("puts one name every spacing along a street, in the middle of each stretch", () => {
    const got = placeAlong(street, 300, 20);
    expect(got).toHaveLength(4);
    expect(got[0]!.x).toBeCloseTo(150, 6);
    expect(got[0]!.angle).toBeCloseTo(0, 6);
    expect(got[3]!.y).toBeCloseTo(450, 6);
    expect(got[3]!.angle).toBeCloseTo(Math.PI / 2, 6);
  });
  it("leaves out a name the street is too short to carry, and says how far a bend strays from the chord", () => {
    expect(placeAlong([[0, 0], [30, 0]], 300, 20)).toEqual([]);
    const bend = placeAlong(street, 1200, 100)[0]!;
    expect(bend.x).toBeCloseTo(600, 6);
    expect(bend.stray).toBeGreaterThan(30);
  });
});

describe("readable", () => {
  it("turns a name that would read right to left, and holds near the perpendicular", () => {
    expect(readable(0, 1, 0, false)).toBe(false);
    expect(readable(Math.PI, 1, 0, false)).toBe(true);
    expect(readable(Math.PI / 2 + 0.05, 1, 0, true)).toBe(true);
    expect(readable(Math.PI / 2 + 0.05, 1, 0, false)).toBe(false);
  });
});

describe("CollisionGrid", () => {
  it("keeps labels apart on screen and starts each pass empty", () => {
    const g = new CollisionGrid(16);
    g.reset(400, 300);
    expect(g.place(10, 10, 200, 10, 8)).toBe(true);
    expect(g.place(100, 12, 100, 60, 8)).toBe(false);
    expect(g.place(10, 100, 200, 100, 8)).toBe(true);
    g.reset(400, 300);
    expect(g.place(100, 12, 100, 60, 8)).toBe(true);
  });
});
