import { describe, expect, it } from "vitest";
import { findHotspots } from "./00-find-hotspots";
import { ln, pt } from "./check-it-works/10-build-test-submissions";

describe("weigh submissions", () => {
  it("skips unusable input instead of throwing", () => {
    const bad = [
      { ...pt("z1", 0, 0), coords: [] },
      { ...ln("z2", 0, 0, 0, 0) },
      pt("ok", 1, 1),
      pt("ok", 50, 50),
    ];
    const r = findHotspots(bad);
    expect(r.skippedIds).toEqual(["z1", "z2"]);
    expect(r.duplicateIds).toEqual(["ok"]);
    expect(r.hotspots).toHaveLength(1);
    expect(r.hotspots[0]!.representative.coords[0]![0]).toBe(50); // the newer copy
  });

  it("clamps a mistyped width so one submission cannot coarsen everyone's heat", () => {
    const { heat } = findHotspots([pt("w1", 0, 0), pt("w2", 30, 0), pt("w3", 15, 10, { widthM: 1e5 })]);
    expect(heat.cellM).toBe(1);
  });
});
