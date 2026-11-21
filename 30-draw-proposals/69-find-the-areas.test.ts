import { describe, expect, it } from "vitest";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";
import { AreasOf, withFamilies } from "./69-find-the-areas";

const bounds = { minX: -100, minY: -100, maxX: 300, maxY: 100 };
const bench = (id: string, x: number, y: number, voters: string[], extra: Partial<Submission> = {}): Submission => ({
  id, kind: "point", typeId: "add-bench", widthM: 2, shape: "circle", color: "#000000", coords: [[x, y, 0]], authorId: `a-${id}`,
  votes: voters.map((voterId) => ({ voterId, dir: 1 as const })), createdAt: 1, ...extra,
});

describe("the areas of the map that hold proposals (what the suggestions go to when nothing is in view)", () => {
  it("finds one area for each place the proposals gather, with the proposals in it, its middle and its edge", () => {
    const finder = new AreasOf(bounds);
    const areas = finder.of([bench("a", 0, 0, ["v1", "v2"]), bench("b", 1, 1, ["v3"]), bench("c", 200, 0, ["v4"])]);
    expect(areas).toHaveLength(2);
    const near = areas.find((a) => a.allocatedIds.includes("a"))!;
    expect(near.allocatedIds.sort()).toEqual(["a", "b"]);
    expect(Math.hypot(near.center[0], near.center[1])).toBeLessThan(5);
    expect(near.footprint.length).toBeGreaterThan(2);
    expect(areas.find((a) => a.allocatedIds.includes("c"))!.allocatedIds).toEqual(["c"]);
  });
  it("finds nothing on an empty map", () => {
    expect(new AreasOf(bounds).of([])).toEqual([]);
  });
  it("leaves out a proposal nobody is for (its last + was taken back)", () => {
    const areas = new AreasOf(bounds).of([bench("gone", 0, 0, []), bench("kept", 200, 0, ["v1"])]);
    expect(areas.flatMap((a) => a.allocatedIds)).toEqual(["kept"]);
  });
  it("answers again from what it kept while the proposals and their votes are the same, and finds anew when a vote lands", () => {
    const finder = new AreasOf(bounds);
    const rows = [bench("a", 0, 0, ["v1"])];
    const first = finder.of(rows);
    expect(finder.of([bench("a", 0, 0, ["v1"])])).toBe(first);
    const next = finder.of([bench("a", 0, 0, ["v1", "v2"])]);
    expect(next).not.toBe(first);
    expect(next).toHaveLength(1);
  });
  it("marks a removal as one and drops a removal that no one voted for", () => {
    const tagged = withFamilies([bench("a", 0, 0, ["v1"]), bench("r", 5, 5, ["v1"], { typeId: "remove-tree" }), bench("n", 9, 9, [])]);
    expect(tagged.map((s) => s.id)).toEqual(["a", "r"]);
    expect(tagged[1]!.removal).toBe(true);
    expect(tagged[0]!.familyId).toBeTruthy();
  });
});
