import { BoxGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene } from "three";
import { describe, expect, it } from "vitest";
import { changeOf } from "@vote-on-proposals/20-describe-a-submission";
import { EXIT_12N_OFF_RAMP, EXIT_12N_ON_RAMP, SEGMENT_M, WhatIsThere, areaThing, isRoadWay, moveOf, pathThing, pickStanding, pieceOf, removalLabel, removalOf, roadThing, roadThings, tagText, thingName, thingUnderPointer, treeThing } from "./65-pick-what-is-there";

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
  it("knows a driveable way from a footway: the parkway and the ramps are roads too", () => {
    for (const kind of ["primary", "secondary", "tertiary", "residential", "unclassified", "service", "living_street"]) expect(isRoadWay({ kind }), kind).toBe(true);
    for (const kind of ["motorway", "trunk", "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link"]) expect(isRoadWay({ kind }), kind).toBe(true);
    for (const kind of ["footway", "steps", "pedestrian", "retaining_wall"]) expect(isRoadWay({ kind }), kind).toBe(false);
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

describe("the parkway and the ramps, and every long road, in segments", () => {
  const way = (id: number, kind: string, pts: [number, number][], name: string | null = null, lanes: number | null = null, bridge = false) => ({ id, kind, name, lanes, bridge, pts });
  const len = (pts: readonly (readonly [number, number])[]) => pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i]![0], p[1] - pts[i]![1]), 0);
  it("calls the parkway a parkway and a link a ramp, and names the site's own two ramps", () => {
    expect(roadThings(way(22941409, "motorway", [[0, 0], [100, 0]], "Henry Hudson Parkway", 3))[0]).toMatchObject({ kind: "road", label: "parkway", name: "Henry Hudson Parkway", radiusM: 4.875 });
    expect(roadThings(way(1, "trunk", [[0, 0], [100, 0]]))[0]!.label).toBe("parkway");
    for (const kind of ["motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link"]) expect(roadThings(way(1, kind, [[0, 0], [100, 0]]))[0]!.label, kind).toBe("ramp");
    expect(roadThings(way(1, "residential", [[0, 0], [100, 0]], "West 122nd Street"))[0]).toMatchObject({ label: "road", name: "West 122nd Street" });
    expect(EXIT_12N_OFF_RAMP).toBe(5669370);
    expect(EXIT_12N_ON_RAMP).toBe(5669328);
    expect(roadThings(way(5669370, "motorway_link", [[0, 0], [100, 0]], null, 2))[0]!.name).toBe("Exit 12N");
    expect(roadThings(way(5669328, "motorway_link", [[0, 0], [100, 0]], null, 1))[0]!.name).toBe("Exit 12N on-ramp");
    expect(thingName(roadThings(way(5669370, "motorway_link", [[0, 0], [100, 0]], null, 2))[0]!)).toBe("Ramp · Exit 12N");
    expect(thingName(roadThings(way(46110588, "motorway_link", [[0, 0], [50, 0]]))[0]!)).toBe("Ramp");
    expect(tagText(roadThings(way(1, "motorway", [[0, 0], [100, 0]]))[0]!, false)).toBe("Here today · parkway");
  });
  it("closes a parkway or a ramp to cars in its own words; a road keeps its", () => {
    expect(removalLabel(roadThings(way(1, "motorway", [[0, 0], [100, 0]]))[0]!)).toBe("Close it to cars");
    expect(removalLabel(roadThings(way(1, "motorway_link", [[0, 0], [100, 0]]))[0]!)).toBe("Close it to cars");
    expect(removalLabel(roadThings(way(1, "residential", [[0, 0], [100, 0]]))[0]!)).toBe("Close the road to cars");
  });
  it("cuts a straight 500 m way into three pieces of equal length that join end to end and cover it", () => {
    expect(SEGMENT_M).toBe(200);
    const parts = roadThings(way(7, "motorway", [[0, 0], [500, 0]], "Henry Hudson Parkway", 3));
    expect(parts.map((t) => t.id)).toEqual(["way:7:0", "way:7:1", "way:7:2"]);
    expect(parts.map((t) => t.part)).toEqual([{ k: 0, of: 3 }, { k: 1, of: 3 }, { k: 2, of: 3 }]);
    for (const t of parts) { expect(len(t.path!)).toBeCloseTo(500 / 3, 6); expect(t).toMatchObject({ kind: "road", label: "parkway", name: "Henry Hudson Parkway", radiusM: 4.875 }); }
    expect(parts[0]!.path![0]).toEqual([0, 0]);
    expect(parts[2]!.path!.at(-1)).toEqual([500, 0]);
    for (let k = 1; k < 3; k++) expect(parts[k]!.path![0]).toEqual(parts[k - 1]!.path!.at(-1));
    expect(parts.map((t) => Math.round(t.x))).toEqual([83, 250, 417]); // each piece's middle
    const w = new WhatIsThere(parts);
    for (const [k, x] of [[0, 40], [1, 250], [2, 460]] as const) expect(w.at(x, 1, 0)?.id, `at ${x}`).toBe(`way:7:${k}`);
    expect(w.at(250, 1, 0)?.id).not.toBe("way:7:0");
    expect(w.at(250, 1, 0)?.id).not.toBe("way:7:2");
  });
  it("leaves a way of SEGMENT_M or less one thing with the id it has always had (the proposals on it point at it)", () => {
    const one = roadThings(way(7, "residential", [[0, 0], [150, 0]]));
    expect(one).toHaveLength(1);
    expect(one[0]).toMatchObject({ id: "way:7", path: [[0, 0], [150, 0]] });
    expect(one[0]!.part).toBeUndefined();
    expect(roadThings(way(7, "residential", [[0, 0], [200, 0]])).map((t) => t.id)).toEqual(["way:7"]);
    expect(roadThing(7, [[0, 0], [150, 0]], null, null).id).toBe("way:7");
  });
  it("keeps every vertex of a bent way in its pieces, and adds only the cut points", () => {
    const pts: [number, number][] = [[0, 0], [150, 0], [150, 150], [300, 150]]; // 450 m: three pieces of 150 m
    const parts = roadThings(way(9, "secondary", pts));
    expect(parts).toHaveLength(3);
    const all = parts.flatMap((t) => t.path!);
    for (const p of pts) expect(all, `${p}`).toContainEqual(p);
    expect(parts.map((t) => t.path)).toEqual([[[0, 0], [150, 0]], [[150, 0], [150, 150]], [[150, 150], [300, 150]]]);
    const bent = roadThings(way(9, "secondary", [[0, 0], [100, 0], [100, 300], [200, 300]])); // 500 m, cuts at 166.7 and 333.3
    expect(bent.map((t) => t.path!.length)).toEqual([3, 2, 3]);
    expect(bent[0]!.path![1]).toEqual([100, 0]);
    expect(bent[2]!.path![1]).toEqual([100, 300]);
    for (const t of bent) expect(len(t.path!)).toBeCloseTo(500 / 3, 6);
  });
  it("says which piece a segment is on its card", () => {
    const parts = roadThings(way(7, "motorway", [[0, 0], [1400, 0]], "Henry Hudson Parkway", 3));
    expect(parts).toHaveLength(7);
    expect(thingName(parts[1]!)).toBe("Parkway · Henry Hudson Parkway · 2 of 7");
    expect(thingName(roadThings(way(8, "motorway_link", [[0, 0], [500, 0]]))[2]!)).toBe("Ramp · 3 of 3");
    expect(thingName(roadThings(way(5669370, "motorway_link", [[0, 0], [953, 0]], null, 2))[0]!)).toBe("Ramp · Exit 12N · 1 of 5");
    // the card: the name without the piece (a long name is cut at the rail's edge), the piece and its length under it
    expect(thingName(parts[1]!, { part: false })).toBe("Parkway · Henry Hudson Parkway");
    expect(pieceOf(parts[1]!)).toBe("Piece 2 of 7 · 200 m");
    expect(pieceOf(roadThings(way(7, "residential", [[0, 0], [150, 0]]))[0]!)).toBeNull();
  });
  it("closes a segment as a line on its own stretch only", () => {
    const parts = roadThings(way(7, "motorway", [[0, 0], [500, 0]], "Henry Hudson Parkway", 3));
    const rm = removalOf(parts[1]!, "me", 3, 1);
    expect(rm).toMatchObject({ kind: "line", typeId: "remove-road", label: "Close it to cars", widthM: 9.75, existing: { kind: "road", id: "way:7:1" } });
    expect(rm.coords.map(([x, y]) => [Math.round(x * 10) / 10, y])).toEqual([[166.7, 0], [333.3, 0]]);
    expect(rm.existing!.footprint.path).toEqual(parts[1]!.path);
  });
  it("takes a bridge's segment where the ray meets its deck in front of the ground, not the thing on the ground behind", () => {
    const deck = roadThings(way(46568381, "motorway", [[0, 0], [150, 0]], "Henry Hudson Parkway", 3, true))[0]!;
    expect(deck.bridge).toBe(true);
    const under = pathThing(5, [[0, 14], [150, 14]], null); // a footway the terrain pick lands on, 14 m beyond the deck
    const there = new WhatIsThere([deck, under]);
    const p = { x: 60, y: 14, toleranceM: 0, inRegion: true };
    expect(thingUnderPointer({ there, standing: { thing: deck, distance: 200 }, groundM: 220, drawingUnder: false, treesShown: true, ...p })?.id).toBe(deck.id);
    expect(thingUnderPointer({ there, standing: { thing: deck, distance: 200 }, groundM: 220, drawingUnder: false, treesShown: false, ...p })?.id).toBe(deck.id); // no tree layer needed
    expect(thingUnderPointer({ there, standing: null, groundM: 220, drawingUnder: false, treesShown: true, ...p })?.id).toBe(under.id);
    expect(thingUnderPointer({ there, standing: { thing: deck, distance: 200 }, groundM: 220, drawingUnder: true, treesShown: true, ...p })).toBeNull();
    expect(roadThings(way(1, "motorway", [[0, 0], [100, 0]]))[0]!.bridge).toBeUndefined();
  });
});

describe("pickStanding: what the ray meets first, a bridge's deck or a tree", () => {
  // a deck 12 m up over x 0..150, y -8..8 (the viaduct), a tree standing at (60, 40); the camera south of the deck, looking north and down
  function board(withDeck = true) {
    const scene = new Scene(), structures = new Group(), trees = new Group(), bridges = new Group();
    structures.name = "structures"; trees.name = "trees"; bridges.name = "bridges";
    if (withDeck) { const deck = new Mesh(new BoxGeometry(150, 1, 16), new MeshBasicMaterial()); deck.position.set(75, 12, 0); bridges.add(deck); }
    const crowns = new InstancedMesh(new BoxGeometry(6, 10, 6), new MeshBasicMaterial(), 1);
    crowns.setMatrixAt(0, new Matrix4().makeTranslation(60, 5, -40));
    trees.add(crowns);
    structures.add(trees, bridges);
    scene.add(structures);
    scene.updateMatrixWorld(true);
    const camera = new PerspectiveCamera(50, 1, 0.5, 5000);
    camera.position.set(60, 80, 80);
    camera.lookAt(60, 12, 0);
    camera.updateMatrixWorld(true);
    const canvas = { getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }) };
    return { scene, camera, canvas } as unknown as Parameters<typeof pickStanding>[0];
  }
  const deckRoad = roadThings({ id: 46568381, kind: "motorway", name: "Henry Hudson Parkway", lanes: 3, bridge: true, pts: [[0, 0], [150, 0]] })[0]!;
  const under = pathThing(5, [[0, -14], [150, -14]], null);
  const oak = treeThing(60, 40, 3, 10, null);
  const there = new WhatIsThere([deckRoad, under, oak]);
  it("takes the bridge's road where the ray meets its deck, the Trees layer on or off", () => {
    expect(pickStanding(board(), there, 50, 50, true)?.thing.id).toBe(deckRoad.id); // the centre of the view: the deck
    expect(pickStanding(board(), there, 50, 50, false)?.thing.id).toBe(deckRoad.id);
  });
  it("meets nothing standing where there is no deck, and a tree only while its layer is on", () => {
    expect(pickStanding(board(false), there, 50, 50, true)).toBeNull();
    const ground = board(false) as unknown as { camera: PerspectiveCamera };
    const s = ground.camera.position.clone().set(60, 5, -40).project(ground.camera), px = ((s.x + 1) / 2) * 100, py = ((1 - s.y) / 2) * 100;
    expect(pickStanding(ground as never, there, px, py, true)?.thing.id).toBe(oak.id);
    expect(pickStanding(ground as never, there, px, py, false)).toBeNull();
  });
});

describe("a park building stands in front of the ground behind it", () => {
  it("takes the pointer over the ground when it is the thing the ray met first, and a tree behind it does not", () => {
    const b = { kind: "building" as const, id: "area:building:aaaaaaaa", label: "comfort station", x: 5, y: 5, radiusM: 4, ring: [[0, 0], [10, 0], [10, 10], [0, 10]] as [number, number][] };
    const there = new WhatIsThere([b]);
    const taken = thingUnderPointer({ there, standing: { thing: b, distance: 20 }, groundM: 40, drawingUnder: false, treesShown: false, x: 50, y: 50, toleranceM: 1, inRegion: true });
    expect(taken?.id).toBe(b.id);
    expect(thingUnderPointer({ there, standing: { thing: b, distance: 60 }, groundM: 40, drawingUnder: false, treesShown: false, x: 50, y: 50, toleranceM: 1, inRegion: true })).toBeNull();
  });
});
