import { describe, expect, it } from "vitest";
import { NODE_PX, handleSizes, heldRole, nodeCue, nodeMark, nodeRole, outlineOf } from "./50-paint-the-drawings";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";

describe("the selection box's handles fit the pointer (F-13)", () => {
  it("on a touch screen: a 32 px corner and stem in a 44 px hit area (Apple's least target)", () => {
    for (const kind of ["corner", "rotate"] as const) expect(handleSizes(kind, true)).toEqual({ facePx: 32, hitPx: 44 });
  });
  it("with a mouse: the small corners (12 px) and stem (16 px) as before, hit where they are drawn", () => {
    expect(handleSizes("corner", false)).toEqual({ facePx: 12, hitPx: 12 });
    expect(handleSizes("rotate", false)).toEqual({ facePx: 16, hitPx: 16 });
  });
  it("a rectangle's edge midpoints are the corners' size: 32 px in 44 px on a touch screen, 12 px with a mouse", () => {
    expect(handleSizes("edge", true)).toEqual({ facePx: 32, hitPx: 44 });
    expect(handleSizes("edge", false)).toEqual({ facePx: 12, hitPx: 12 });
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
