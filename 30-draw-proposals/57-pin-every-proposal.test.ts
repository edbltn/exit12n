import { describe, expect, it } from "vitest";
import { PIN } from "./56-design-the-pins";
import { CROWD, SIZE, headPxFor, keyTarget, liftFor, measureOf, pinAt, pinKey, plainness, pxPerMetre, rankPins, saidOf, spotOf, stackPins, stepOf, type Spot } from "./57-pin-every-proposal";

describe("how big a thing is on the screen", () => {
  // the phone profile: a 659 px tall view, the rig's 35° vertical field of view
  const H = 659, FOV = 35;
  it("measures how many pixels a metre is at a distance", () => {
    expect(pxPerMetre(100, FOV, H)).toBeCloseTo(H / (2 * 100 * Math.tan((FOV * Math.PI) / 360)), 6);
    expect(pxPerMetre(50, FOV, H)).toBeCloseTo(2 * pxPerMetre(100, FOV, H), 6);
  });
});

// Eric, 2026-11-21: the circles "disappear when I zoom in, shouldn't". One rule for every zoom, with no step in it.
describe("one size rule: a pin at every zoom", () => {
  it("is the large pin on the ground while its object is too small to see", () => {
    for (const px of [0, 2, 8, SIZE.smallBelowPx]) {
      expect(headPxFor(px)).toBe(SIZE.farPx);
      expect(liftFor(px, 4)).toBe(0);
    }
  });
  it("is the small pin over its object once the object is plain", () => {
    for (const px of [SIZE.plainAbovePx, 200, 5000]) {
      expect(headPxFor(px)).toBe(SIZE.nearPx);
      expect(liftFor(px, 4)).toBe(4);
    }
  });
  it("holds a 16 px icon at its smallest and a fingertip's target at its largest", () => {
    expect(SIZE.nearPx * PIN.iconK).toBeGreaterThanOrEqual(16);
    expect(SIZE.farPx).toBeGreaterThanOrEqual(30);
  });
  it("never pops: between the two it changes by a fraction of a pixel for each pixel the object grows", () => {
    let last = headPxFor(0), lastLift = liftFor(0, 6);
    for (let px = 0; px <= 300; px += 1) {
      const h = headPxFor(px), l = liftFor(px, 6);
      expect(Math.abs(h - last)).toBeLessThan(0.4);
      expect(Math.abs(l - lastLift)).toBeLessThan(0.3);
      expect(h).toBeLessThanOrEqual(last + 1e-9); // it only shrinks as the object grows
      expect(l).toBeGreaterThanOrEqual(lastLift - 1e-9); // and only rises
      last = h; lastLift = l;
    }
    expect(plainness(SIZE.smallBelowPx)).toBe(0);
    expect(plainness(SIZE.plainAbovePx)).toBe(1);
    expect(plainness((SIZE.smallBelowPx + SIZE.plainAbovePx) / 2)).toBeCloseTo(0.5, 6);
  });
});

describe("what an object measures for the size rule", () => {
  const H = 659, FOV = 35;
  it("is a place's smaller side, or its height when that is more; a path's width", () => {
    expect(measureOf({ kind: "point", widthM: 1.8, shape: "square" }, 0.9)).toBe(1.8); // a bench
    expect(measureOf({ kind: "point", widthM: 16, lengthM: 30, shape: "square" }, 0.1)).toBe(16); // a court
    expect(measureOf({ kind: "point", widthM: 1.5, shape: "circle" }, 8)).toBe(8); // a tree: its crown, not its pit
    expect(measureOf({ kind: "line", widthM: 1.5 }, 0.4)).toBe(1.5);
  });
  it("leaves a bench its large pin from where the app lands after placing it (140 m) and gives it the small one up close (25 m)", () => {
    const bench = measureOf({ kind: "point", widthM: 1.8, shape: "square" }, 0.9);
    expect(headPxFor(bench * pxPerMetre(140, FOV, H))).toBe(SIZE.farPx);
    expect(headPxFor(bench * pxPerMetre(25, FOV, H))).toBe(SIZE.nearPx);
  });
  it("gives a 1.5 m fountain the small pin at the closest the camera goes on a phone (about 37 m from the lens)", () => {
    expect(headPxFor(measureOf({ kind: "point", widthM: 1.5, shape: "circle" }, 1) * pxPerMetre(37, FOV, H))).toBe(SIZE.nearPx);
  });
  it("gives a court the large pin from the whole map and the small one from a street away", () => {
    expect(headPxFor(30 * pxPerMetre(2300, FOV, H))).toBe(SIZE.farPx);
    expect(headPxFor(30 * pxPerMetre(120, FOV, H))).toBe(SIZE.nearPx);
  });
});

describe("where a pin points", () => {
  it("points at a place's centre", () => {
    expect(spotOf({ kind: "point", coords: [[10, 20, 3]] })).toEqual([10, 20, 3]);
  });
  it("points at the middle of a line's length, not at its middle corner", () => {
    // 10 m east, then 30 m north: half of 40 m is 10 m up the second leg
    expect(spotOf({ kind: "line", coords: [[0, 0, 0], [10, 0, 0], [10, 30, 6]] })).toEqual([10, 10, 2]);
    expect(spotOf({ kind: "line", coords: [[0, 0, 0], [8, 0, 4]] })).toEqual([4, 0, 2]);
    expect(spotOf({ kind: "line", coords: [[5, 5, 1]] })).toEqual([5, 5, 1]);
  });
  it("is the same pin until the thing changes", () => {
    const s = { typeId: "drinking-fountain", kind: "point", widthM: 1.5, lengthM: null, coords: [[10, 20, 3]] } as never;
    expect(pinKey(s)).toBe(pinKey({ ...(s as object), votes: [] } as never));
    expect(pinKey(s)).not.toBe(pinKey({ ...(s as object), coords: [[11, 20, 3]] } as never));
  });
});

describe("the order pins are stood in", () => {
  it("is the selection, then what I voted on, then the most wanted, then by id: the same order from any camera", () => {
    const pins = [
      { id: "d", selected: false, mine: false, net: 1 },
      { id: "c", selected: false, mine: false, net: 5 },
      { id: "b", selected: false, mine: true, net: 0 },
      { id: "a", selected: true, mine: false, net: -2 },
      { id: "e", selected: false, mine: false, net: 5 },
    ];
    expect(rankPins(pins).map((p) => p.id)).toEqual(["a", "b", "c", "e", "d"]);
  });
});

const spot = (id: string, x: number, y: number, more: Partial<Spot> = {}): Spot => ({ id, x, y, headPx: 32, selected: false, ...more });

describe("pins that crowd each other stand in one, with a count", () => {
  it("leaves pins alone whose heads do not overlap", () => {
    const stacks = stackPins([spot("a", 100, 100), spot("b", 100 + 32, 100)]);
    expect(stacks.map((s) => [s.id, s.ids.length])).toEqual([["a", 1], ["b", 1]]);
  });
  it("stands a pin in the first one it crowds, which shows the count", () => {
    const near = 32 * CROWD.overlapK - 1;
    const stacks = stackPins([spot("a", 100, 100), spot("b", 100 + near, 100), spot("c", 100, 100 - near), spot("far", 300, 100)]);
    expect(stacks.map((s) => [s.id, s.ids])).toEqual([["a", ["a", "b", "c"]], ["far", ["far"]]]);
  });
  it("measures the crowd between heads, not between points: a small pin beside a large one", () => {
    // heads' centres sit tipK heads above the points, so two pins of different sizes at one point do crowd
    const stacks = stackPins([spot("big", 100, 100), spot("small", 100, 100, { headPx: 23 })]);
    expect(stacks).toHaveLength(1);
    expect(stacks[0]!.ids).toEqual(["big", "small"]);
  });
  it("never hides a selected pin in another: it leads, and takes its neighbours", () => {
    const stacks = stackPins([spot("a", 100, 100, { selected: true }), spot("b", 104, 100, { selected: true }), spot("c", 102, 100)]);
    expect(stacks.map((s) => [s.id, s.ids])).toEqual([["a", ["a", "c"]], ["b", ["b"]]]);
  });
  it("is drawn from the back to the front, the selection last", () => {
    const stacks = stackPins([spot("sel", 100, 50, { selected: true }), spot("low", 300, 400), spot("high", 500, 80)]);
    expect(stacks.map((s) => s.id)).toEqual(["sel", "low", "high"]); // the order they were stood in
    expect([...stacks].sort((a, b) => a.order - b.order).map((s) => s.id)).toEqual(["high", "low", "sel"]);
  });
});

describe("a tap on a pin", () => {
  const D = 32, h = PIN.tipK * D;
  const stacks = stackPins([spot("a", 100, 200), spot("b", 200, 200)]);
  it("selects it from its head and from its point", () => {
    expect(pinAt(stacks, 100, 200 - h, 0)).toBe("a"); // the head's centre
    expect(pinAt(stacks, 100 + 15, 200 - h, 0)).toBe("a"); // near the head's edge
    expect(pinAt(stacks, 100, 200 - 3, 0)).toBe("a"); // just above the point
    expect(pinAt(stacks, 200, 200 - h, 0)).toBe("b");
  });
  it("is the map's when it lands beside the pin", () => {
    expect(pinAt(stacks, 100 + 20, 200 - h, 0)).toBeNull(); // 4 px off the head
    expect(pinAt(stacks, 100 + 12, 200 - 2, 0)).toBeNull(); // beside the point
    expect(pinAt(stacks, 150, 100, 0)).toBeNull();
  });
  it("gives a finger a little more: within the slop of the nearest pin", () => {
    expect(pinAt(stacks, 100 + 20, 200 - h, 6)).toBe("a");
    expect(pinAt(stacks, 150, 200 - h, 6)).toBeNull(); // 34 px from either head
  });
  it("selects the one on top where two overlap, and a stack's leader for the whole stack", () => {
    // only two selected pins can overlap (each stands for itself): the lower on the screen is nearer, drawn last, hit first
    const two = stackPins([spot("back", 100, 190, { selected: true }), spot("front", 100 + 26, 200, { selected: true })]);
    expect(two.map((s) => s.ids)).toEqual([["back"], ["front"]]);
    expect(pinAt(two, 100 + 13, 195 - PIN.tipK * 40, 0)).toBe("front"); // inside both heads
    expect(pinAt(two, 100 - 15, 190 - PIN.tipK * 40, 0)).toBe("back"); // the part of the back one that shows
    const one = stackPins([spot("lead", 100, 200), spot("under", 104, 200)]);
    expect(pinAt(one, 104, 200 - h, 0)).toBe("lead");
  });
});

describe("a proposal's button, for the keyboard and a screen reader", () => {
  it("says its name, its votes and my vote on it", () => {
    expect(saidOf("Add bench", 2, { vote: null })).toBe("Add bench, +2");
    expect(saidOf("Rain garden", -1, { vote: "against" })).toBe("Rain garden, −1, you voted −");
    expect(saidOf("Food truck", 0, { vote: "conditional" })).toBe("Food truck, 0, your + waits on others");
    expect(saidOf("Add tree", 1, { vote: "for" })).toBe("Add tree, +1, you voted +");
  });
  it("is one stop for Tab: the arrow keys, Home and End move between the proposals and stop at the ends", () => {
    expect([stepOf("ArrowRight"), stepOf("ArrowDown"), stepOf("ArrowLeft"), stepOf("ArrowUp"), stepOf("Home"), stepOf("End"), stepOf("Enter"), stepOf("a")]).toEqual([1, 1, -1, -1, "first", "last", null, null]);
    expect(keyTarget(0, 5, 1)).toBe(1);
    expect(keyTarget(4, 5, 1)).toBe(-1); // the last: nowhere further
    expect(keyTarget(0, 5, -1)).toBe(-1);
    expect(keyTarget(2, 5, "first")).toBe(0);
    expect(keyTarget(2, 5, "last")).toBe(4);
    expect(keyTarget(-1, 5, 1)).toBe(-1); // nothing in focus
    expect(keyTarget(0, 0, 1)).toBe(-1);
  });
});
