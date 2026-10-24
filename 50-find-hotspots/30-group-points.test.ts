import { describe, expect, it } from "vitest";
import { findHotspots } from "./00-find-hotspots";
import { pt } from "./check-it-works/10-build-test-submissions";

describe("points", () => {
  it("groups two separate crowds and centres each on its crowd", () => {
    const subs = [
      pt("a1", 0, 0), pt("a2", 2, 1), pt("a3", -1, 2), pt("a4", 1, -2),
      pt("b1", 200, 100), pt("b2", 203, 99), pt("b3", 199, 102),
    ];
    const { hotspots } = findHotspots(subs);
    expect(hotspots).toHaveLength(2);
    const a = hotspots.find((h) => h.memberIds.includes("a1"))!;
    const b = hotspots.find((h) => h.memberIds.includes("b1"))!;
    expect(a.memberIds).toEqual(["a1", "a2", "a3", "a4"]);
    expect(b.memberIds).toEqual(["b1", "b2", "b3"]);
    expect(Math.hypot(a.representative.coords[0]![0] - 0.5, a.representative.coords[0]![1] - 0.25)).toBeLessThan(1.5);
    expect(Math.hypot(b.representative.coords[0]![0] - 200.7, b.representative.coords[0]![1] - 100.3)).toBeLessThan(1.5);
    expect(a.rank).toBe(1); // 4 people beat 3
  });

  it("uses a robust centre: one far member does not drag the representative", () => {
    const subs = [pt("c1", 0, 0), pt("c2", 0.5, 0), pt("c3", 0, 0.5), pt("c4", 0.4, 0.4), pt("c5", 14, 0, { widthM: 2 })];
    const { hotspots } = findHotspots(subs);
    const h = hotspots.find((x) => x.memberIds.includes("c1"))!;
    expect(h.memberIds).toContain("c5");
    const [x, y] = h.representative.coords[0]!;
    expect(Math.hypot(x - 0.25, y - 0.25)).toBeLessThan(1); // a plain mean would sit near x = 2.98
  });

  it("takes the median width and the majority shape", () => {
    const subs = [
      pt("d1", 0, 0, { widthM: 2, shape: "square" }),
      pt("d2", 1, 0, { widthM: 3, shape: "square" }),
      pt("d3", 0, 1, { widthM: 10, shape: "circle" }),
    ];
    const { hotspots } = findHotspots(subs);
    expect(hotspots).toHaveLength(1);
    expect(hotspots[0]!.representative.widthM).toBe(3);
    expect(hotspots[0]!.representative.shape).toBe("square");
  });

  it("brush size matters: big overlapping brushes join where small ones would not", () => {
    const small = findHotspots([pt("e1", 0, 0, { widthM: 2 }), pt("e2", 40, 0, { widthM: 2 })]);
    expect(small.hotspots).toHaveLength(2);
    const big = findHotspots([pt("e1", 0, 0, { widthM: 30 }), pt("e2", 40, 0, { widthM: 30 })]);
    expect(big.hotspots).toHaveLength(1);
  });

  it("shape matters: a large shape separation splits circles from squares at one spot", () => {
    const subs = [pt("f1", 0, 0, { shape: "circle" }), pt("f2", 1, 0, { shape: "square" })];
    expect(findHotspots(subs).hotspots).toHaveLength(1);
    expect(findHotspots(subs, { pointShapeSeparationM: 50 }).hotspots).toHaveLength(2);
  });
});
