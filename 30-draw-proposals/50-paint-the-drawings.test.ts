import { describe, expect, it } from "vitest";
import { outsetRing, NODE_PX, SELECT_BOX_CSS, SELECTION_BOX_INK, mayWearSuggestionRing, handleSizes, squaresFor, heldRole, nodeCue, nodeMark, nodeRole, outlineOf } from "./50-paint-the-drawings";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";

describe("the selection box's squares are a fingertip's, not the object's (Eric, 2026-11-16: far too big)", () => {
  it("on a touch screen: a 20 px square in a 40 px area, where it was 32 px in 44 px on each of nine handles", () => {
    for (const kind of ["corner", "rotate", "edge"] as const) expect(handleSizes(kind, true)).toEqual({ facePx: 20, hitPx: 40 });
  });
  it("with a mouse: 10 px corners and sides and a 12 px stem, hit where they are drawn", () => {
    expect(handleSizes("corner", false)).toEqual({ facePx: 10, hitPx: 10 });
    expect(handleSizes("edge", false)).toEqual({ facePx: 10, hitPx: 10 });
    expect(handleSizes("rotate", false)).toEqual({ facePx: 12, hitPx: 12 });
  });
  it("a finger gets the corners and the stem, never the side squares; a small box gets one corner and no stem", () => {
    const box = (side: number) => [{ x: 0, y: 0 }, { x: side, y: 0 }, { x: side, y: side }, { x: 0, y: side }];
    expect(squaresFor(false, box(30))).toEqual({ corners: [0, 1, 2, 3], sides: true, stem: true });
    expect(squaresFor(true, box(200))).toEqual({ corners: [0, 1, 2, 3], sides: false, stem: true });
    expect(squaresFor(true, box(40))).toEqual({ corners: [2], sides: false, stem: false }); // the lower right
    expect(squaresFor(true, box(40)).corners).toHaveLength(1);
  });
  it("a rectangle's outline is its full footprint, width across and length along (Eric, 2026-11-04)", () => {
    const rect: Submission = { id: "r", kind: "point", typeId: "add-bench", widthM: 4, lengthM: 8, shape: "square", color: "#000000", coords: [[10, 10, 0]], authorId: "a", votes: [], createdAt: 1 };
    const [ring] = outlineOf(rect);
    expect(ring!.pts.map(([x, y]) => [+x.toFixed(6), +y.toFixed(6)])).toEqual([[8, 14], [12, 14], [12, 6], [8, 6]]);
  });
  it("a selected path's end circles (path-ends, 2026-11-04): the node circle's 18 px with a mouse, 32 px in 44 px on a touch screen", () => {
    expect(NODE_PX).toBe(18);
    expect(handleSizes("end", false)).toEqual({ facePx: 18, hitPx: 18 });
    expect(handleSizes("end", true)).toEqual({ facePx: 32, hitPx: 44 });
  });
});

describe("a path's node says in words what a drag there does (2026-11-02 call; no \"+\" on the ends)", () => {
  it("an end extends the path, a bend already there is moved or clicked away, any other node makes a bend", () => {
    expect(nodeRole(0, 3)).toBe("end");
    expect(nodeRole(2, 3)).toBe("end");
    expect(nodeRole(1, 3)).toBe("bend");
    expect(nodeRole(null, 3)).toBe("node");
    expect(nodeRole(undefined, 2)).toBe("node");
  });
  it("hovered: Drag to bend, Click to remove, drag to move (a bend, 2026-11-04), Drag to extend; held: Bending, Extending", () => {
    expect(nodeCue("node")).toBe("Drag to bend");
    expect(nodeCue("bend")).toBe("Click to remove, drag to move");
    expect(nodeCue("end")).toBe("Drag to extend");
    expect(nodeCue("node", true)).toBe("Bending");
    expect(nodeCue("bend", true)).toBe("Bending");
    expect(nodeCue("end", true)).toBe("Extending");
  });
  it("a reshape holds an end when it moves or extends one, else a bend", () => {
    for (const k of ["move-start", "move-end", "extend-start", "extend-end"] as const) expect(heldRole(k)).toBe("end");
    for (const k of ["bend", "move"] as const) expect(heldRole(k)).toBe("node");
  });
  it("the circle carries a dot on a plain node, an × on a bend already there, a tick on an end (2026-11-04)", () => {
    expect(nodeMark("node")).toBe("dot");
    expect(nodeMark("bend")).toBe("x");
    expect(nodeMark("end")).toBe("tick");
  });
});

describe("the multi-select box (Eric, 2026-11-21: a white box like the Mac's, not a dotted line)", () => {
  it("is a thin solid white border", () => {
    expect(SELECT_BOX_CSS).toMatch(/border:\s*1px solid #fff\b/i);
    expect(SELECT_BOX_CSS).not.toMatch(/dashed|dotted/);
  });
  it("has a faint translucent white fill", () => {
    const alpha = /background:\s*rgba\(255,\s*255,\s*255,\s*(0?\.\d+)\)/.exec(SELECT_BOX_CSS)?.[1];
    expect(alpha).toBeDefined();
    expect(Number(alpha)).toBeGreaterThan(0.05);
    expect(Number(alpha)).toBeLessThanOrEqual(0.3);
  });
  it("never takes the pointer, and stands over the map", () => {
    expect(SELECT_BOX_CSS).toContain("pointer-events:none");
    expect(SELECT_BOX_CSS).toContain("position:fixed");
  });
});

describe("the selection box carries no orange (Eric, 2026-11-21)", () => {
  it("is drawn in white, never the accent", () => { expect(SELECTION_BOX_INK).toBe("#ffffff"); });
  it("a selected proposal keeps its white ring: no dotted accent ring on it", () => {
    expect(mayWearSuggestionRing("a", ["a", "b"])).toBe(false);
    expect(mayWearSuggestionRing("c", ["a", "b"])).toBe(true);
  });
});

describe("the suggestion's tie ring (Eric, 11/23: a colour link from each suggestion to what it is about)", () => {
  it("is pushed outward from the middle by the outset, so two rings round one object are both seen", () => {
    const square: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    const out = outsetRing(square, 0.5);
    expect(out[0]![0]).toBeCloseTo(-1 - 0.5 / Math.SQRT2);
    expect(out[0]![1]).toBeCloseTo(-1 - 0.5 / Math.SQRT2);
    expect(outsetRing(square, 0)).toEqual(square);
  });
});
