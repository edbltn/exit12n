import { describe, expect, it } from "vitest";
import { findHotspots } from "./00-find-hotspots";
import { consensusOf } from "./45-paint-the-consensus";
import { pt } from "./check-it-works/10-build-test-submissions";

const bounds = { minX: -20, minY: -20, maxX: 20, maxY: 20 };
const at = (heat: ReturnType<typeof findHotspots>["heat"], x: number, y: number) => Math.floor(y - heat.originY) * heat.width + Math.floor(x - heat.originX);

describe("consensus heat", () => {
  it("is (dominant family share)² × total × (1 + 0.25 q²)", () => {
    expect(consensusOf(10, 10, 10, 0.25)).toBeCloseTo(12.5); // one family, one type: × 1.25
    expect(consensusOf(10, 10, 5, 0.25)).toBeCloseTo(10 * (1 + 0.25 * 0.25)); // one family, two types half and half
    expect(consensusOf(10, 2, 2, 0.25)).toBeCloseTo(0.04 * 10 * 1.25); // five families of 2: s = 0.2
    expect(consensusOf(0, 0, 0, 0.25)).toBe(0);
  });

  it("lets one family glow and keeps five families at a spot dim", () => {
    const same = ["add-tree", "add-tree", "add-planter-boxes", "add-tree", "add-tree"].map((t, i) => ({ ...pt(`g${i}`, 0, 0, { typeId: t, widthM: 4 }), familyId: "greening" }));
    const mixed = ["greening", "cycling", "food", "play", "art"].map((f, i) => ({ ...pt(`m${i}`, 0, 0, { typeId: `t-${f}`, widthM: 4 }), familyId: f }));
    const a = findHotspots(same, { bounds }).heat;
    const b = findHotspots(mixed, { bounds }).heat;
    expect(a.consensus[at(a, 0.5, 0.5)]! / b.consensus[at(b, 0.5, 0.5)]!).toBeGreaterThan(20);
    expect(a.agreement[at(a, 0.5, 0.5)]).toBeCloseTo(1);
    expect(b.agreement[at(b, 0.5, 0.5)]).toBeCloseTo(0.2);
  });

  it("keeps a hue field (the cell's cluster family) and the dominant proposal with its votes", () => {
    const subs = [
      { ...pt("tree", 0, 0, { typeId: "add-tree", widthM: 6, votes: [{ voterId: "x", dir: 1 }, { voterId: "y", dir: 1 }] }), familyId: "greening" },
      { ...pt("rack", 2, 0, { typeId: "add-bike-parking", widthM: 6 }), familyId: "cycling" },
    ];
    const r = findHotspots(subs, { bounds });
    const h = r.heat;
    const i = at(h, 1.5, 0.5); // under both
    expect(h.typeIds[h.dominant[i]!]).toBe("add-tree");
    expect(h.dominantVotes[i]).toBe(3);
    expect(h.maxVotes).toBe(3);
    expect(h.familyIds[h.family[i]!]).toBe("greening");
    const j = at(h, 4.5, 0.5); // only the rack
    expect(h.typeIds[h.dominant[j]!]).toBe("add-bike-parking");
    expect(h.dominantVotes[j]).toBe(1);
    const k = at(h, 15, 15);
    expect(h.dominant[k]).toBe(-1);
    expect(h.family[k]).toBe(255);
  });

  it("ramps a fading drawing's votes and weight", () => {
    const s = [pt("a", 0, 0, { widthM: 4 })];
    const full = findHotspots(s, { bounds }).heat;
    const half = findHotspots(s, { bounds, fade: { a: 0.5 } }).heat;
    const i = at(full, 0.5, 0.5);
    expect(half.dominantVotes[i]).toBeCloseTo(0.5);
    expect(half.point[i]! / full.point[i]!).toBeCloseTo(0.5);
  });
});
