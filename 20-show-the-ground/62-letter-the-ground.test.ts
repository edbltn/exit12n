import { describe, expect, it, vi } from "vitest";

// troika lays out in a worker and needs a DOM; the pure parts tested here need neither
vi.mock("troika-three-text", () => ({ Text: class {} }));
vi.mock("./fonts/RedHatMono.ttf?url", () => ({ default: "font.ttf" }));
const mod = await import("./62-letter-the-ground");
const { BANDS, CollisionGrid, NAMES_FROM_M, bandFor, placeAlong, readable } = mod;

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

describe("fitLabelPlane", () => {
  const { fitLabelPlane, LIFT_M } = mod;
  /** The lowest the plane stands over the ground (m) and the highest, over a fine grid of the label's footprint. */
  function clearance(heightAt: (x: number, y: number) => number, x: number, y: number, angle: number, halfLenM: number, halfWidthM: number) {
    const p = fitLabelPlane(heightAt, x, y, angle, halfLenM, halfWidthM);
    const c = Math.cos(angle), s = Math.sin(angle);
    let lo = Infinity, hi = -Infinity, gLo = Infinity, gHi = -Infinity;
    for (let i = 0; i <= 40; i++) for (let j = 0; j <= 8; j++) {
      const u = -halfLenM + (2 * halfLenM * i) / 40, v = -halfWidthM + (2 * halfWidthM * j) / 8;
      const g = heightAt(x + u * c - v * s, y + u * s + v * c), over = p.z + p.grade * u + p.roll * v - g;
      lo = Math.min(lo, over); hi = Math.max(hi, over); gLo = Math.min(gLo, g); gHi = Math.max(gHi, g);
    }
    return { lo, hi, range: gHi - gLo };
  }
  it("lies on a sloping street at its lift, tilted along and across it", () => {
    const ground = (x: number, y: number) => 20 + 0.06 * x - 0.25 * y;
    const { lo, hi } = clearance(ground, 100, 50, 0, 18, 2);
    expect(lo).toBeCloseTo(LIFT_M, 2);
    expect(hi).toBeCloseTo(LIFT_M, 2);
    // the same, turned: the grade and the roll follow the label's own axes
    const turned = clearance(ground, 100, 50, 2.1, 18, 2);
    expect(turned.lo).toBeCloseTo(LIFT_M, 2);
    expect(turned.hi).toBeCloseTo(LIFT_M, 2);
  });
  it("is never under the ground where the street bends up between its ends or the hillside rises beside it", () => {
    // humps at the label's quarter points, and a 30 % hillside rising on one side of the street only
    const humps = (x: number) => 12 + 0.8 * Math.sin((Math.PI * (x - 100)) / 9) ** 2;
    const hillside = (_x: number, y: number) => 12 + Math.max(0, y - 50) * 0.3;
    for (const ground of [(x: number) => humps(x), hillside, (x: number, y: number) => humps(x) + hillside(x, y) - 12]) {
      const { lo, hi, range } = clearance(ground, 100, 50, 0, 18, 2);
      expect(lo).toBeGreaterThanOrEqual(LIFT_M * 0.9);
      // and it floats no higher over any of it than the ground's own rise and fall under it
      expect(hi).toBeLessThanOrEqual(LIFT_M + range + 1e-9);
    }
  });
});

describe("the ground text's draw order", () => {
  it("draws the street names after the streets' surfaces and markings, depth-tested but writing no depth, pulled toward the eye", async () => {
    const { STREETS_ORDER } = await import("./44-lay-the-streets");
    const { TEXT_ORDER, ON_GROUND } = mod;
    expect(TEXT_ORDER.street).toBeGreaterThan(Math.max(STREETS_ORDER.surfaces, STREETS_ORDER.markings));
    expect(TEXT_ORDER.place).toBeGreaterThan(TEXT_ORDER.street);
    expect(ON_GROUND).toMatchObject({ transparent: true, depthTest: true, depthWrite: false, polygonOffset: true });
    expect(ON_GROUND.polygonOffsetFactor).toBeLessThan(0);
    expect(ON_GROUND.polygonOffsetUnits).toBeLessThan(0);
  });
});
