import { describe, expect, it } from "vitest";
import { findHotspots } from "./00-find-hotspots";
import { ln } from "./check-it-works/10-build-test-submissions";

describe("lines", () => {
  it("groups lines along one street drawn in both directions and averages them onto the axis", () => {
    const subs = [
      ln("g1", 0, 0, 200, 0, { widthM: 1.5 }),
      ln("g2", 200, 1.5, 0, 1.5, { widthM: 1.8 }), // reversed
      ln("g3", 10, -1.5, 190, -1.5, { widthM: 2.0 }),
      ln("g4", 0, 0.7, 200, 0.7, { widthM: 1.8 }),
    ];
    const { hotspots } = findHotspots(subs);
    expect(hotspots).toHaveLength(1);
    const h = hotspots[0]!;
    expect(h.kind).toBe("line");
    expect(h.memberIds).toEqual(["g1", "g2", "g3", "g4"]);
    const rep = h.representative.coords;
    for (const [, y] of rep) expect(Math.abs(y - 0.175)).toBeLessThan(1.2);
    const xs = rep.map((c) => c[0]);
    expect(Math.min(...xs)).toBeLessThan(15);
    expect(Math.max(...xs)).toBeGreaterThan(185);
    expect(rep[0]![0]).toBeLessThan(rep[rep.length - 1]![0]); // oriented west to east
    expect(h.representative.widthM).toBe(1.8);
  });

  it("spans where a majority of the group runs, not just its shortest line", () => {
    const subs = [ln("m1", 0, 0, 200, 0), ln("m2", 200, 1, 0, 1), ln("m3", 20, -1, 180, -1), ln("m4", 40, 0, 160, 0), ln("m5", 60, 1, 140, 1)];
    const { hotspots } = findHotspots(subs);
    expect(hotspots).toHaveLength(1);
    const xs = hotspots[0]!.representative.coords.map((c) => c[0]);
    // At least 3 of the 5 lines run over x ∈ [20, 180].
    expect(Math.min(...xs)).toBeGreaterThan(14);
    expect(Math.min(...xs)).toBeLessThan(26);
    expect(Math.max(...xs)).toBeGreaterThan(174);
    expect(Math.max(...xs)).toBeLessThan(186);
  });

  it("keeps crossing and far-apart parallel lines in separate hotspots", () => {
    const subs = [
      ln("h1", 0, 0, 200, 0), ln("h2", 0, 1, 200, 1),
      ln("v1", 100, -100, 100, 100), ln("v2", 101, -100, 101, 100),
      ln("p1", 0, 40, 200, 40), ln("p2", 0, 41, 200, 41),
    ];
    const { hotspots } = findHotspots(subs);
    expect(hotspots).toHaveLength(3);
    const groups = hotspots.map((h) => h.memberIds.join(",")).sort();
    expect(groups).toEqual(["h1,h2", "p1,p2", "v1,v2"]);
  });

  it("width matters: wide lines match across a gap that narrow ones do not", () => {
    const narrow = findHotspots([ln("i1", 0, 0, 200, 0, { widthM: 1 }), ln("i2", 0, 14, 200, 14, { widthM: 1 })]);
    expect(narrow.hotspots).toHaveLength(2);
    const wide = findHotspots([ln("i1", 0, 0, 200, 0, { widthM: 20 }), ln("i2", 0, 14, 200, 14, { widthM: 20 })]);
    expect(wide.hotspots).toHaveLength(1);
  });

  it("follows a bend: the average of bent lines bends too", () => {
    const bent = (id: string, off: number) => {
      const a = ln(id, 0, off, 100, off);
      const b = ln(id, 100, off, 100 + off, 100);
      return { ...a, coords: [...a.coords, ...b.coords.slice(1)] };
    };
    const { hotspots } = findHotspots([bent("j1", 0), bent("j2", 1), bent("j3", -1)]);
    expect(hotspots).toHaveLength(1);
    const rep = hotspots[0]!.representative.coords;
    const corner = rep.reduce((best, c) => (Math.hypot(c[0] - 100, c[1]) < Math.hypot(best[0] - 100, best[1]) ? c : best));
    expect(Math.hypot(corner[0] - 100, corner[1])).toBeLessThan(3);
  });
});
