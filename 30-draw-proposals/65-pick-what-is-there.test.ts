import { describe, expect, it } from "vitest";
import { changeOf } from "@vote-on-proposals/20-describe-a-submission";
import { WhatIsThere, areaThing, moveOf, pathThing, removalOf, thingUnderPointer, treeThing } from "./65-pick-what-is-there";

const ring: [number, number][] = [[100, 100], [136, 100], [136, 118], [100, 118]];

describe("what is there: the trees and play areas on the board", () => {
  it("picks the thing under a point: the nearest tree whose crown holds it, else the area whose ring holds it", () => {
    const oak = treeThing(10, 20, 4, 12, "Quercus rubra");
    const sapling = treeThing(13, 20, 1.5, 5, null);
    const court = areaThing("tennis", ring);
    const w = new WhatIsThere([oak, sapling, court]);
    expect(w.at(10.5, 20.5, 0)?.id).toBe(oak.id);
    expect(w.at(12.9, 20, 0)?.id).toBe(sapling.id); // under both crowns: the nearer trunk
    expect(w.at(110, 110, 0)?.id).toBe(court.id);
    expect(w.at(50, 50, 0)).toBeNull();
    expect(w.at(15.2, 20, 1)?.id).toBe(sapling.id); // within a metre of its crown's edge, not of the oak's
    expect(w.at(15.2, 20, 0)).toBeNull();
    expect(w.nearest(10.3, 19.8, 0.5)?.id).toBe(oak.id); // a trunk, from an instance's position
    expect(w.nearest(11, 20, 0.5)).toBeNull();
    expect(w.byId(court.id)).toBe(court);
    expect(w.things.length).toBe(3);
  });
  it("picks a walk path by its strip, under a tree's crown the tree first", () => {
    const walk = pathThing(5671536, [[0, 0], [10, 0], [10, 10]], "Riverside Park path");
    expect(walk).toMatchObject({ kind: "path", id: "way:5671536", label: "walk path", radiusM: 1.25, name: "Riverside Park path" });
    expect(walk.path).toEqual([[0, 0], [10, 0], [10, 10]]);
    expect([walk.x, walk.y]).toEqual([10, 0]); // the middle of its length
    const oak = treeThing(10, 2, 3, 9, null);
    const w = new WhatIsThere([walk, oak]);
    expect(w.at(5, 1, 0)?.id).toBe(walk.id);
    expect(w.at(5, 1.5, 0.5)?.id).toBe(walk.id);
    expect(w.at(5, 2, 0)).toBeNull();
    expect(w.at(10, 1, 0)?.id).toBe(oak.id);
    const rm = removalOf(walk, "me", 4, 1);
    expect(rm).toMatchObject({ kind: "line", typeId: "remove-path", widthM: 2.5, label: "Remove walk path" });
    expect(rm.coords).toEqual([[0, 0, 4], [10, 0, 4], [10, 10, 4]]);
    expect(rm.existing?.footprint).toEqual({ x: 10, y: 0, radiusM: 1.25, path: [[0, 0], [10, 0], [10, 10]] });
  });
  it("gives every thing a stable id and a readable label", () => {
    expect(treeThing(10, 20, 4, 12, null).id).toBe("tree:10.0:20.0");
    expect(treeThing(-1.26, 0.04, 4, 12, null).id).toBe("tree:-1.3:0.0");
    expect(treeThing(10, 20, 4, 12, "Quercus rubra")).toMatchObject({ kind: "tree", label: "tree", species: "Quercus rubra", heightM: 12, radiusM: 4 });
    const a = areaThing("tennis", ring), b = areaThing("tennis", ring.map(([x, y]) => [x + 0.001, y] as [number, number]));
    expect(a.id).toMatch(/^area:court:[0-9a-f]{8}$/);
    expect(a.id).toBe(b.id); // the same ring within a centimetre
    expect(a.id).not.toBe(areaThing("tennis", ring.map(([x, y]) => [x + 1, y] as [number, number])).id);
    expect(a).toMatchObject({ kind: "court", label: "tennis court" });
    expect(areaThing("basketball", ring).label).toBe("basketball court");
    expect(areaThing("pitch", ring).label).toBe("sports pitch");
    expect(areaThing("playground", ring)).toMatchObject({ kind: "playground", label: "playground" });
    expect(areaThing("plaza", ring)).toMatchObject({ kind: "plaza", label: "plaza" });
    expect(areaThing("plaza", ring).id).toMatch(/^area:plaza:/);
    // its centre and the radius of the circle of its area (36 × 18 m)
    expect(a.x).toBeCloseTo(118, 6);
    expect(a.y).toBeCloseTo(109, 6);
    expect(a.radiusM).toBeCloseTo(Math.sqrt((36 * 18) / Math.PI), 6);
    expect(a.ring).toEqual(ring);
  });
  it("builds the removal and the move of a thing as change proposals carrying the thing", () => {
    const oak = treeThing(10, 20, 4, 12, "Quercus rubra");
    const rm = removalOf(oak, "me", 7, 100);
    expect(rm).toMatchObject({ kind: "point", typeId: "remove-tree", shape: "circle", widthM: 8, coords: [[10, 20, 7]], label: "Remove tree", authorId: "me", votes: [], createdAt: 100, note: null });
    expect(rm.existing).toEqual({ kind: "tree", id: oak.id, footprint: { x: 10, y: 20, radiusM: 4 } });
    expect(rm.from).toBeUndefined();
    expect(rm.color).toMatch(/^#[0-9a-f]{6}$/);
    expect(changeOf(rm.typeId)).toEqual({ action: "remove", kind: "tree" });
    const court = areaThing("basketball", [[0, 0], [28, 0], [28, 15], [0, 15]]);
    const mv = moveOf(court, [50, 50, 3], 2, "me", 101);
    expect(mv).toMatchObject({ kind: "point", typeId: "move-court", shape: "circle", coords: [[50, 50, 3]], label: "Move basketball court", rotationDeg: 0 });
    expect(mv.widthM).toBeCloseTo(2 * court.radiusM, 6);
    expect(mv.from).toEqual([14, 7.5, 2]);
    expect(mv.existing?.footprint.ring).toHaveLength(4);
    expect(changeOf(mv.typeId)).toEqual({ action: "move", kind: "court" });
  });
});

describe("thingUnderPointer: the thing already there that a pointer takes", () => {
  const oak = treeThing(10, 2, 3, 9, null);
  const walk = pathThing(5671536, [[0, 0], [20, 0]], "Riverside Park path");
  const there = new WhatIsThere([walk, oak]);
  const at = { x: 10, y: 1, toleranceM: 0, inRegion: true };
  it("takes a crown standing in front of the ground, else the thing on the ground there", () => {
    expect(thingUnderPointer({ there, standing: { thing: oak, distance: 30 }, groundM: 50, drawingUnder: false, treesShown: true, ...at })?.id).toBe(oak.id);
    expect(thingUnderPointer({ there, standing: null, groundM: 50, drawingUnder: false, treesShown: true, ...at })?.id).toBe(oak.id); // its footprint
    expect(thingUnderPointer({ there, standing: null, groundM: 50, drawingUnder: false, treesShown: true, ...at, x: 5 })?.id).toBe(walk.id);
  });
  it("never takes a crown over a drawing under the pointer: the drawing is what is meant", () => {
    expect(thingUnderPointer({ there, standing: { thing: oak, distance: 30 }, groundM: 50, drawingUnder: true, treesShown: true, ...at })).toBeNull();
  });
  it("with the Trees layer off, no tree at all: neither its crown nor its footprint; the path under it still", () => {
    expect(thingUnderPointer({ there, standing: { thing: oak, distance: 30 }, groundM: 50, drawingUnder: false, treesShown: false, ...at, x: 5 })?.id).toBe(walk.id);
    expect(thingUnderPointer({ there, standing: null, groundM: 50, drawingUnder: false, treesShown: false, ...at, y: 3 })).toBeNull(); // the oak's crown, off the path
    expect(thingUnderPointer({ there, standing: null, groundM: 50, drawingUnder: false, treesShown: false, ...at, y: 0.5 })?.id).toBe(walk.id); // under the crown, on the path
    expect(there.at(10, 0.5, 0, (t) => t.kind !== "tree")?.id).toBe(walk.id);
  });
  it("outside the drawable area, only a crown in front", () => {
    expect(thingUnderPointer({ there, standing: null, groundM: 50, drawingUnder: false, treesShown: true, ...at, inRegion: false })).toBeNull();
  });
});
