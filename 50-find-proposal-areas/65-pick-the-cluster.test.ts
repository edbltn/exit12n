import { describe, expect, it } from "vitest";
import { findAreas, areaAt } from "./00-find-areas";
import { ln, pt } from "./check-it-works/10-build-test-submissions";

describe("pick the cluster", () => {
  it("answers the area under a spot from the cluster grid, null over empty ground or off the grid", () => {
    const r = findAreas([pt("a", 0, 0, { typeId: "add-tree", widthM: 4 }), ln("b", 10, -10, 10, 10, { typeId: "add-bike-lane", widthM: 2 })], { cellM: 2, bounds: { minX: -20, minY: -20, maxX: 20, maxY: 20 } });
    expect(areaAt(r, 0.5, 0.5)?.typeId).toBe("add-tree");
    expect(areaAt(r, 10.2, 5)?.typeId).toBe("add-bike-lane");
    expect(areaAt(r, -10, 10)).toBeNull();
    expect(areaAt(r, 500, 0)).toBeNull();
    // the grid holds positions in the ranked list
    for (const h of r.areas) expect(areaAt(r, h.center[0], h.center[1])).toBe(h);
  });
});
