import { describe, expect, it } from "vitest";
import { findHotspots, hotspotAt } from "./00-find-hotspots";
import type { Vote } from "./05-define-the-contract";
import { pt } from "./check-it-works/10-build-test-submissions";

const votes = (n: number): Vote[] => Array.from({ length: n }, (_, i) => ({ voterId: `v${i}`, dir: 1 as const }));
const bounds = { minX: -20, minY: -20, maxX: 20, maxY: 20 };

describe("carve clusters", () => {
  it("Eric's example: five trees and one bush with four votes, all Greening, make a trees cluster first and the bush's uncovered cells second", () => {
    const trees = [[-3, -3], [3, -3], [-3, 3], [3, 3], [0, 0]].map(([x, y], i) => pt(`tree${i}`, x!, y!, { typeId: "add-tree", widthM: 3 }));
    const bush = { ...pt("bush", 0, 0, { typeId: "add-planter-boxes", widthM: 9, shape: "square", votes: votes(3) }), familyId: "greening" };
    const subs = [...trees.map((t) => ({ ...t, familyId: "greening" })), bush];
    const r = findHotspots(subs, { bounds });
    expect(r.hotspots.map((h) => h.typeId)).toEqual(["add-tree", "add-planter-boxes"]); // trees: 5 votes against the bush's 4
    const [t, b] = r.hotspots as [typeof r.hotspots[0], typeof r.hotspots[0]];
    expect(t.memberIds).toHaveLength(5);
    expect(t.allocatedIds).toContain("bush"); // the bush reaches into the trees' cluster
    expect(b.memberIds).toEqual(["bush"]);
    expect(b.topId).toBe("bush");
    expect(b.topNet).toBe(4);
    expect(t.familyId).toBe("greening");
    // every stamped cell in exactly one cluster: together they are the bush's 100 cells (its 9 m edge cuts the 1 m cells; the trees lie inside it)
    expect(t.cells + b.cells).toBe(100);
    expect(hotspotAt(r, 0, 0)!.typeId).toBe("add-tree");
    expect(hotspotAt(r, 1.5, -3.5)!.typeId).toBe("add-tree"); // inside a tree pit
    expect(hotspotAt(r, 4, 0)!.typeId).toBe("add-planter-boxes"); // bush, no tree over it
    expect(hotspotAt(r, 10, 10)).toBeNull(); // empty ground is in no cluster
  });

  it("gives a cell two equally voted types both cover to the nearer drawing (Voronoi), never beyond a footprint", () => {
    const subs = [pt("a", 0, 0, { typeId: "add-bench", widthM: 6 }), pt("b", 4, 0, { typeId: "add-seating", widthM: 6 })];
    const r = findHotspots(subs, { bounds });
    expect(r.hotspots).toHaveLength(2);
    expect(hotspotAt(r, 1.5, 0)!.typeId).toBe("add-bench");
    expect(hotspotAt(r, 2.5, 0)!.typeId).toBe("add-seating");
    expect(hotspotAt(r, -2.5, 0)!.typeId).toBe("add-bench");
    expect(hotspotAt(r, 6.5, 0)!.typeId).toBe("add-seating");
    expect(hotspotAt(r, 7.5, 0)).toBeNull(); // beyond the seating circle
    expect(hotspotAt(r, 0, 3.6)).toBeNull();
  });

  it("labels a cluster with its type's top-voted drawing", () => {
    const subs = [pt("t1", 0, 0, { typeId: "add-tree", widthM: 4 }), pt("t2", 2, 0, { typeId: "add-tree", widthM: 4, votes: votes(4) })];
    const [h] = findHotspots(subs, { bounds }).hotspots;
    expect(h!.topId).toBe("t2");
    expect(h!.topNet).toBe(5);
    expect(h!.center.slice(0, 2)).toEqual([2, 0]);
  });
});
