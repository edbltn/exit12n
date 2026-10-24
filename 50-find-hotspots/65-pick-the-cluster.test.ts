import { describe, expect, it } from "vitest";
import { findHotspots, hotspotAt } from "./00-find-hotspots";
import { ln, pt } from "./check-it-works/10-build-test-submissions";

describe("pick the cluster", () => {
  it("answers the hotspot under a spot from the cluster grid, null over empty ground or off the grid", () => {
    const r = findHotspots([pt("a", 0, 0, { typeId: "add-tree", widthM: 4 }), ln("b", 10, -10, 10, 10, { typeId: "add-bike-lane", widthM: 2 })], { cellM: 2, bounds: { minX: -20, minY: -20, maxX: 20, maxY: 20 } });
    expect(hotspotAt(r, 0.5, 0.5)?.typeId).toBe("add-tree");
    expect(hotspotAt(r, 10.2, 5)?.typeId).toBe("add-bike-lane");
    expect(hotspotAt(r, -10, 10)).toBeNull();
    expect(hotspotAt(r, 500, 0)).toBeNull();
    // the grid holds positions in the ranked list
    for (const h of r.hotspots) expect(hotspotAt(r, h.center[0], h.center[1])).toBe(h);
  });
});
