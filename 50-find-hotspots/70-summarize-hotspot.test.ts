import { describe, expect, it } from "vitest";
import { findHotspots, summarizeHotspot } from "./00-find-hotspots";
import { ln, pt } from "./check-it-works/10-build-test-submissions";

describe("summary", () => {
  it("names the family and the headline, tallies the allocated drawings by type and distinct people, n of N", () => {
    const g = (s: ReturnType<typeof pt>) => ({ ...s, familyId: "sitting" });
    const subs = [
      g(pt("t1", 0, 0, { typeId: "bench", shape: "square", authorId: "ann", votes: [{ voterId: "bob", dir: 1 }, { voterId: "cat", dir: -1 }] })),
      g(pt("t2", 1, 0, { typeId: "bench", shape: "square", authorId: "bob", votes: [{ voterId: "ann", dir: 1 }, { voterId: "ann", dir: 1 }] })),
      { ...pt("t3", 0, 1, { typeId: "street-tree", authorId: "dan", votes: [{ voterId: "dan", dir: -1 }, { voterId: "cat", dir: 1 }] }), familyId: "greening" },
      { ...ln("t4", -20, 0.5, 20, 0.5, { typeId: "bike-lane", authorId: "eve" }), familyId: "cycling" }, // crosses the benches, other kind
      pt("t5", 500, 500),
    ];
    const { hotspots } = findHotspots(subs);
    const h = hotspots.find((x) => x.memberIds.includes("t1"))!;
    expect(h.typeId).toBe("bench"); // benches: 2 + 1 + 1 votes, the lane and the tree 1 each
    expect(h.memberIds).toEqual(["t1", "t2"]);
    expect(h.allocatedIds).toEqual(["t1", "t2", "t3", "t4"]);
    const s = summarizeHotspot(h, { familyLabelOf: (f) => (f === "sitting" ? "Sitting and gathering" : f) });
    expect(s.family).toBe("Sitting and gathering");
    expect(s.headline).toBe("bench +2"); // t2: authoring + ann's one net up-vote
    expect(s.submissionsHere).toBe(2);
    expect(s.submissionsInArea).toBe(4);
    expect(s.people).toBe(5); // ann, bob, cat, dan, eve
    const bench = s.types.find((t) => t.typeId === "bench")!;
    expect(bench).toEqual({ typeId: "bench", submissions: 2, people: 3, support: 2, oppose: 1, both: 0 });
    expect(s.types[0]!.typeId).toBe("bench");
    expect(s.support + s.oppose + s.both).toBe(s.people);
    expect(h.score).toBe(1); // over the members: ann and bob for, cat against
    expect(s.leadingType).toBe("bench");
    expect(s.otherTypes).toEqual(expect.arrayContaining([["street tree", 2], ["bike lane", 1]]));
    expect(s.votesLine.startsWith("5 people: bench 2 for, 1 against;")).toBe(true);
  });

  it("agrees with the hotspot when an id arrives twice", () => {
    const old = pt("x", 0, 0, { createdAt: 1, votes: [{ voterId: "v", dir: -1 }] });
    const now = { ...pt("x", 0, 0, { createdAt: 2 }), authorId: old.authorId };
    const { hotspots } = findHotspots([old, now]);
    const s = summarizeHotspot(hotspots[0]!);
    expect({ people: s.people, support: s.support, oppose: s.oppose, both: s.both }).toEqual({ people: 1, support: 1, oppose: 0, both: 0 });
  });

  it("outlines a hairpin's cluster as one simple ring covering both legs", () => {
    const leg = (id: string, y: number) => ln(id, 0, y, 100, y);
    const hairpin = (id: string, off: number) => {
      const a = leg(id, off);
      const b = ln(id, 100, off, 100, 10 - off);
      const c = ln(id, 100, 10 - off, 0, 10 - off);
      return { ...a, coords: [...a.coords, ...b.coords.slice(1), ...c.coords.slice(1)] };
    };
    const { hotspots } = findHotspots([hairpin("u1", 0), hairpin("u2", 0.5), hairpin("u3", -0.5)]);
    expect(hotspots).toHaveLength(1);
    const fp = hotspots[0]!.footprint;
    const ys = fp.map((p) => p[1]);
    expect(Math.min(...ys)).toBeLessThan(0);
    expect(Math.max(...ys)).toBeGreaterThan(10);
    // No two non-adjacent edges cross.
    const cross = (a: number[], b: number[], c: number[], d: number[]) => {
      const o = (p: number[], q: number[], r: number[]) => Math.sign((q[0]! - p[0]!) * (r[1]! - p[1]!) - (q[1]! - p[1]!) * (r[0]! - p[0]!));
      return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
    };
    let crossings = 0;
    for (let i = 0; i < fp.length; i++)
      for (let j = i + 2; j < fp.length; j++) {
        if (i === 0 && j === fp.length - 1) continue;
        if (cross(fp[i]!, fp[(i + 1) % fp.length]!, fp[j]!, fp[(j + 1) % fp.length]!)) crossings++;
      }
    expect(crossings).toBe(0);
  });
});
