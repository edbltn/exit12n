import { describe, expect, it } from "vitest";
import { changeOf } from "@vote-on-proposals/20-describe-a-submission";
import { WhatIsThere, areaThing, isRoadWay, moveOf, pathThing, removalOf, roadThing, tagText, thingUnderPointer, treeThing } from "./65-pick-what-is-there";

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
  it("picks a walk path within 2 m of its line; a tree by its trunk first", () => {
    const walk = pathThing(5671536, [[0, 0], [10, 0], [10, 10]], "Riverside Park path");
    expect(walk).toMatchObject({ kind: "path", id: "way:5671536", label: "walk path", radiusM: 1.25, name: "Riverside Park path" });
    expect(walk.path).toEqual([[0, 0], [10, 0], [10, 10]]);
    expect([walk.x, walk.y]).toEqual([10, 0]); // the middle of its length
    const oak = treeThing(10, 2, 3, 9, null);
    const w = new WhatIsThere([walk, oak]);
    expect(w.at(5, 1, 0)?.id).toBe(walk.id);
    expect(w.at(5, 1.5, 0.5)?.id).toBe(walk.id);
    expect(w.at(5, 2, 0)?.id).toBe(walk.id); // within 2 m of its line
    expect(w.at(5, 2.1, 0)).toBeNull();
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
  it("takes the path through a crown standing in front when the ground behind it is on the path's line (the crowns are see-through), the crown off it", () => {
    const standing = { thing: oak, distance: 30 };
    expect(thingUnderPointer({ there, standing, groundM: 50, drawingUnder: false, treesShown: true, ...at, x: 5, y: 0.5 })?.id).toBe(walk.id);
    expect(thingUnderPointer({ there, standing, groundM: 50, drawingUnder: false, treesShown: true, ...at, x: 5, y: 3 })?.id).toBe(oak.id);
    expect(thingUnderPointer({ there, standing, groundM: 50, drawingUnder: false, treesShown: true, ...at, x: 10, y: 1 })?.id).toBe(oak.id); // at its trunk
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

describe("a press on a walk path's line takes the path, not a tree whose crown only reaches the tolerance", () => {
  // Riverside Park as the probe of 2026-11-01 found it: a footway under a row of crowns. From the default view (800 m away,
  // 8 px of tolerance is some 6 m) 23 of 25 presses on footways took a tree; at half the distance 20 of 25.
  const walk = pathThing(46563036, [[0, 0], [60, 0]], null);
  const crowns = [5, 15, 25, 35, 45, 55].flatMap((x, i) => [treeThing(x, 4 + (i % 2), 4, 14, null), treeThing(x + 3, -5, 6, 20, null)]);
  const w = new WhatIsThere([walk, ...crowns]);
  it("takes the path at every press within 2 m of its line, at every zoom's tolerance, under the crowns or beside them", () => {
    let trees = 0, presses = 0;
    for (let x = 1; x < 60; x += 1.5) for (const y of [-2, -1, 0, 1, 2]) for (const tol of [0, 0.75, 3, 6]) {
      // a press right at a trunk is the tree's
      if (crowns.some((t) => Math.hypot(t.x - x, t.y - y) <= 1.5)) continue;
      presses++;
      if (w.at(x, y, tol)?.id !== walk.id) trees++;
    }
    expect(presses).toBeGreaterThan(400);
    expect(trees).toBe(0);
  });
  it("still takes a tree by its trunk, and by its crown off the path", () => {
    expect(w.at(5, 4.5, 6)?.kind).toBe("tree"); // at a trunk
    expect(w.at(8, -8, 0)?.kind).toBe("tree"); // under a crown, 8 m off the path
    expect(w.at(25, 2.4, 0)?.kind).toBe("tree"); // 2.4 m off the line, under a crown, 1.6 m from its trunk
  });
  it("with the Trees layer on and no crown in front, thingUnderPointer takes the path too", () => {
    expect(thingUnderPointer({ there: w, standing: null, groundM: 800, drawingUnder: false, treesShown: true, x: 15, y: 1.5, toleranceM: 6, inRegion: true })?.id).toBe(walk.id);
  });
});

describe("roads: the driveable ways, closed to cars by a removal", () => {
  it("knows a driveable way from a footway and from the parkway", () => {
    for (const kind of ["primary", "secondary", "tertiary", "residential", "unclassified", "service", "living_street"]) expect(isRoadWay({ kind }), kind).toBe(true);
    for (const kind of ["footway", "steps", "motorway", "motorway_link", "secondary_link", "retaining_wall"]) expect(isRoadWay({ kind }), kind).toBe(false);
  });
  it("makes a road a thing: its way id, its line, a strip of its lanes (two by default), its name", () => {
    const rd = roadThing(5668966, [[0, 0], [100, 0]], "West 106th Street", null);
    expect(rd).toMatchObject({ kind: "road", id: "way:5668966", label: "road", radiusM: 3.25, name: "West 106th Street", x: 50, y: 0 });
    expect(roadThing(1, [[0, 0], [10, 0]], null, 4).radiusM).toBe(6.5);
    const walk = pathThing(7, [[0, 2], [100, 2]], null);
    const court = areaThing("tennis", [[40, -3], [60, -3], [60, 3], [40, 3]]);
    const w = new WhatIsThere([rd, walk, court]);
    expect(w.at(20, -2, 0)?.id).toBe(rd.id);
    expect(w.at(20, 2, 0)?.id).toBe(walk.id); // a path across a road is the path
    expect(w.at(50, -2, 0)?.id).toBe(court.id); // a court on the street is the court
  });
  it("proposes to close it as a remove-road along the way's line, named for what it does", () => {
    const rd = roadThing(5668966, [[0, 0], [100, 0]], "West 106th Street", null);
    const rm = removalOf(rd, "me", 3, 1);
    expect(rm).toMatchObject({ kind: "line", typeId: "remove-road", widthM: 6.5, label: "Close the road to cars", existing: { kind: "road", id: "way:5668966", footprint: { path: [[0, 0], [100, 0]] } } });
    expect(changeOf(rm.typeId)).toEqual({ action: "remove", kind: "road" });
  });
  it("tags a thing as here today, and says so when removing it leads", () => {
    expect(tagText(roadThing(1, [[0, 0], [10, 0]], null, null), false)).toBe("Here today · road");
    expect(tagText(treeThing(1, 2, 3, 9, null), true)).toBe("Here today · tree · removal leads");
  });
});
