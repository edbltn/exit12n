import { describe, expect, it } from "vitest";
import { findHotspots, summarizeHotspot } from "./00-find-hotspots";
import { ln, pt } from "./check-it-works/10-build-test-submissions";

describe("summary", () => {
  it("tallies types, distinct people, support and oppose, and n of N in the area", () => {
    const subs = [
      pt("t1", 0, 0, { typeId: "bench", shape: "square", authorId: "ann", votes: [{ voterId: "bob", dir: 1 }, { voterId: "cat", dir: -1 }] }),
      pt("t2", 1, 0, { typeId: "bench", shape: "square", authorId: "bob", votes: [{ voterId: "ann", dir: 1 }, { voterId: "ann", dir: 1 }] }),
      pt("t3", 0, 1, { typeId: "street-tree", authorId: "dan", votes: [{ voterId: "dan", dir: -1 }, { voterId: "cat", dir: 1 }] }),
      ln("t4", -20, 0.5, 20, 0.5, { typeId: "bike-lane", authorId: "eve" }), // crosses the area, other kind
      pt("t5", 500, 500),
    ];
    const { hotspots } = findHotspots(subs);
    const h = hotspots.find((x) => x.memberIds.includes("t1"))!;
    expect(h.memberIds).toEqual(["t1", "t2", "t3"]);
    const s = summarizeHotspot(h, subs);
    expect(s.submissionsHere).toBe(3);
    expect(s.submissionsInArea).toBe(4);
    expect(s.people).toBe(4); // ann, bob, cat, dan
    const bench = s.types.find((t) => t.typeId === "bench")!;
    expect(bench).toEqual({ typeId: "bench", submissions: 2, people: 3, support: 2, oppose: 1, both: 0 });
    const tree = s.types.find((t) => t.typeId === "street-tree")!;
    expect(tree).toEqual({ typeId: "street-tree", submissions: 1, people: 2, support: 2, oppose: 0, both: 0 });
    expect(s.types[0]!.typeId).toBe("bench");
    // Whole hotspot, PlaceSummary counting: ann, bob, dan all for; cat against the bench and for the tree → both.
    expect({ support: s.support, oppose: s.oppose, both: s.both }).toEqual({ support: 3, oppose: 0, both: 1 });
    expect(s.support + s.oppose + s.both).toBe(s.people);
    expect(h.score).toBe(3);
    // PlaceSummary.other_types: everything after the leading type, labelled, with distinct people.
    expect(s.leadingType).toBe("bench");
    expect(s.otherTypes).toEqual([["street tree", 2]]);
    expect(s.votesLine).toBe("4 people: bench 2 for, 1 against; street tree 2 for");
  });

  it("agrees with the hotspot when an id arrives twice, and counts wide strokes that reach the area", () => {
    const old = pt("x", 0, 0, { createdAt: 1, votes: [{ voterId: "v", dir: -1 }] });
    const now = { ...pt("x", 0, 0, { createdAt: 2 }), authorId: old.authorId };
    const wide = ln("wide", -50, 10.5, 50, 10.5, { widthM: 20 }); // centreline outside the 1 m-radius footprint, brush reaches y = 0.5
    const { hotspots } = findHotspots([old, now, wide]);
    const h = hotspots.find((x) => x.kind === "point")!;
    const s = summarizeHotspot(h, [old, now, wide]);
    expect({ people: s.people, support: s.support, oppose: s.oppose, both: s.both }).toEqual({ people: 1, support: 1, oppose: 0, both: 0 });
    expect(s.submissionsInArea).toBe(2);
  });

  it("keeps a hairpin's footprint simple and covering both legs", () => {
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
    const s = summarizeHotspot(hotspots[0]!, [hairpin("u1", 0), hairpin("u2", 0.5), hairpin("u3", -0.5), pt("in1", 50, 0.5), pt("in2", 50, 9.5), pt("out", 50, 40)]);
    expect(s.submissionsInArea).toBe(5);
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
