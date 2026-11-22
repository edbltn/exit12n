import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { OverlapTable, chooseTopMap, topInputOf, type FeedJoint } from "@choose-the-top-map/00-choose-the-top-map";
import { BARE_GROUND, alongTheRamp, chooseTheFinalMap, coverUnder, finalMapOf, type CoverGrid, type FinalSubmission } from "./10-choose-the-final-map";
import { footprintOf } from "@choose-the-top-map/10-measure-the-overlaps";
import { collisionsAmongSubmissions } from "@choose-the-top-map/40-find-the-collisions";

/** A 10 m circle at (x, y): two of them 4 m apart overlap by far more than 10 %, 30 m apart not at all. */
function place(id: string, x: number, y: number, createdAt: number, votes: [string, 1 | -1][], phase?: number): FinalSubmission {
  return { id, kind: "point", typeId: "add-seating", label: `seat ${id}`, shape: "circle", widthM: 10, coords: [[x, y, 0]], createdAt, ...(phase ? { phase } : {}), votes: votes.map(([voterId, dir]) => ({ voterId, dir })) };
}
const plus = (...who: string[]) => who.map((w) => [w, 1] as [string, 1]);

describe("the final map: the top map at the last phase", () => {
  it("counts every proposal and every vote, whatever phase they were in", () => {
    const subs = [
      place("a", 0, 0, 1, plus("u1"), 1),
      place("b", 100, 0, 2, plus("u2"), 2),
      place("c", 200, 0, 3, [], 3), // nobody for it: not shown
      { ...place("d", 300, 0, 4, []), votes: [{ voterId: "u3", dir: 1, phase: 5 }] }, // a vote cast in phase 5
    ];
    const top = chooseTheFinalMap(subs);
    expect(top.phase).toBe(5);
    expect(top.phase).toBe(top.maxPhase);
    expect(new Set(top.selected)).toEqual(new Set(["a", "b", "d"]));
    expect(Object.keys(top.scores).sort()).toEqual(["a", "b", "c", "d"]);
  });

  it("is the final tally: every vote of every phase counts, phases are not stacked earliest first (Eric, 11/22 10:25)", () => {
    // two different proposals on one spot: the one with more votes shows, though the other came in an earlier phase
    const early = place("early", 0, 0, 1, plus("u1"), 1);
    const late = place("late", 4, 0, 2, plus("u2", "u3"), 4);
    expect(chooseTheFinalMap([early, late]).selected).toEqual(["late"]);
  });

  it("never lets two proposals with the same name conflict, however much they overlap (Eric, 11/22 10:25)", () => {
    const first = { ...place("first", 0, 0, 1, plus("u1"), 1), label: "Boardwalk" };
    const second = { ...place("second", 4, 0, 2, plus("u2", "u3"), 4), label: "Boardwalk" }; // 84 % of one another's area on one spot: the same name below
    expect(new Set(chooseTheFinalMap([first, second]).selected)).toEqual(new Set(["first", "second"]));
    const named = (id: string, label: string) => ({ ...place(id, 0, 0, id === "x" ? 1 : 2, plus(id)), label });
    expect(new Set(chooseTheFinalMap([named("x", "Pond"), named("y", "pond ")]).selected)).toEqual(new Set(["x", "y"])); // a name: its label, any case
    expect(chooseTheFinalMap([named("x", "Pond"), named("y", "Lake")]).selected.length).toBe(1);
  });

  it("conflicts only when the overlap is over 10 % of either one's area", () => {
    // a 10 m circle against a 10 m circle 8.6 m away shares about 8 % of each: both show; 6 m away shares about 28 %: one shows
    const a = place("a", 0, 0, 1, plus("u1"));
    const far = place("b", 8.6, 0, 2, plus("u2"));
    const near = place("b", 6, 0, 2, plus("u2"));
    expect(chooseTheFinalMap([a, far]).selected.length).toBe(2);
    expect(chooseTheFinalMap([a, near]).selected.length).toBe(1);
    // a small one inside a big one: 100 % of the small one's area but 4 % of the big one's: still a conflict (either one's)
    const big = { ...place("big", 0, 0, 1, plus("u1")), widthM: 50 };
    const small = { ...place("small", 0, 0, 2, plus("u2")), widthM: 10 };
    expect(chooseTheFinalMap([big, small]).selected.length).toBe(1);
  });

  it("reads production's feed (no phase on a proposal or a vote) as one phase, the last", () => {
    const subs = [place("a", 0, 0, 1, plus("u1")), place("b", 4, 0, 2, plus("u2", "u3"))];
    const top = chooseTheFinalMap(subs);
    expect(top.phase).toBe(1);
    expect(top.selected).toEqual(["b"]); // a and b conflict; b has more votes
  });
});

describe("the tiebreak among conflicting proposals is the DFS that lets the most votes show (staging 7f3d621)", () => {
  it("does not take the earlier of a tie when the later lets more votes onto the map", () => {
    // b (earliest) conflicts with a and c; a and c do not conflict. All tied at 1. Earliest-first shows b alone (1 vote);
    // the search shows a and c (2 votes).
    const subs = [place("b", 0, 0, 1, plus("u1")), place("a", -6, 0, 2, plus("u2")), place("c", 6, 0, 3, plus("u3"))];
    const top = chooseTheFinalMap(subs);
    expect(new Set(top.selected)).toEqual(new Set(["a", "c"]));
    expect(top.branchPoints).toBeGreaterThan(0);
    expect(top.approximate).toBe(false);
  });

  it("cascades joint (conditional) votes: the tie goes to the member that switches its joint partner on", () => {
    // x and y conflict, 1 direct vote each, x earlier. w has no direct vote; u5 and u6 voted for {y, w} together. Once y is
    // in, their joint votes count for w (ghost rule `after`), so y + w show 1 + 2 votes; x alone shows 1.
    const subs = [place("x", 0, 0, 1, plus("u1")), place("y", 4, 0, 2, plus("u2")), place("w", 60, 0, 3, [])];
    const joints: FeedJoint[] = [{ id: "j1", members: ["y", "w"], votes: [{ voterId: "u5", submissionId: "w" }, { voterId: "u6", submissionId: "w" }] }];
    const top = chooseTheFinalMap(subs, joints);
    expect(new Set(top.selected)).toEqual(new Set(["y", "w"]));
    expect(top.inherited.w).toBe(2);
    // without the joint, the plain tie goes to the earlier proposal
    expect(chooseTheFinalMap(subs).selected).toEqual(["x"]);
  });

  it("gives the same map for any input order (no random draw)", () => {
    const subs = Array.from({ length: 40 }, (_, i) => place(`p${i}`, (i % 8) * 6, Math.floor(i / 8) * 6, 1000 + i, plus(`u${i % 3}`)));
    const want = chooseTheFinalMap(subs).selected;
    let seed = 7;
    const next = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    for (let k = 0; k < 20; k++) {
      const shuffled = subs.map((s) => [next(), s] as const).sort((a, b) => a[0] - b[0]).map(([, s]) => s);
      expect(chooseTheFinalMap(shuffled).selected).toEqual(want);
    }
  });

  it("has no random draw in the top map's code or the final map's", () => {
    for (const dir of ["45-choose-the-top-map", "47-show-the-final-map"]) {
      for (const f of readdirSync(dir).filter((n) => n.endsWith(".ts") && !n.endsWith(".test.ts"))) {
        const src = readFileSync(join(dir, f), "utf8");
        expect(src, `${dir}/${f}`).not.toMatch(/Math\.random|getRandomValues|randomUUID|seeded|shuffle/);
      }
    }
  });

  it("is exactly chooseTopMap at the last phase with Eric's switches (one library, not a fork)", () => {
    const subs = [place("b", 0, 0, 1, plus("u1"), 1), place("a", -6, 0, 2, plus("u2"), 2), place("c", 6, 0, 3, plus("u3"), 2)];
    const { proposals, votes, ghosts } = topInputOf(subs, []);
    const direct = chooseTopMap(proposals, votes, ghosts, { phase: 99, phases: "pool", overlaps: new OverlapTable() });
    expect(chooseTheFinalMap(subs).selected).toEqual(direct.selected);
  });
});

describe("the rows the results page reads", () => {
  const ground = { origin: { lat: 40.81765, lon: -73.961037 }, ramp: [[[0, -100], [0, 100]]] as [number, number][][] };

  it("gives each shown proposal its name, place, footprint, ramp position and votes", () => {
    const subs = [
      { ...place("a", 10, 50, 1, [["u1", 1], ["u2", 1], ["u3", -1]]), label: "Reading garden" },
      { id: "p", kind: "line" as const, typeId: "add-bike-lane", widthM: 2, coords: [[0, 0, 0], [0, 40, 0]] as [number, number, number][], createdAt: 2, votes: [{ voterId: "u1", dir: 1 }] },
      place("gone", 400, 0, 3, [["u1", -1]]),
    ];
    const map = finalMapOf(subs, ground);
    expect(map.selected.sort()).toEqual(["a", "p"]);
    const a = map.rows.find((r) => r.id === "a")!;
    expect(a).toMatchObject({ title: "Reading garden", typeId: "add-seating", kind: "point", change: null, shape: "circle", votesFor: 2, votesAgainst: 1, score: 1, coords: [[10, 50]] });
    expect(a.areaM2).toBeCloseTo(Math.PI * 25, 0);
    expect(a.alongRamp).toEqual({ way: 0, alongM: 150, offM: 10 });
    expect(a.centre.lat).toBeCloseTo(40.81765 + 50 / 111_320, 6);
    const p = map.rows.find((r) => r.id === "p")!;
    expect(p).toMatchObject({ kind: "line", shape: null, votesFor: 1, votesAgainst: 0, coords: [[0, 0], [0, 40]] });
    expect(p.areaM2).toBeGreaterThan(79);
    expect(p.areaM2).toBeLessThan(85); // 2 m × 40 m plus the round ends
    expect(p.latLon).toHaveLength(2);
    expect(p.landCover).toBeNull(); // no cover grid given
  });

  it("names a removal's change", () => {
    const sub = { ...place("r", 0, 0, 1, plus("u1")), typeId: "remove-road" };
    expect(finalMapOf([sub], ground).rows[0]!.change).toBe("remove");
  });

  it("measures the land cover under a footprint from the cover grid", () => {
    // 4 × 4 cells of 2 m from (-4, -4): the west half roadbed, the east half nothing laid (park ground)
    const cells = new Uint8Array(16).map((_, i) => (i % 4 < 2 ? 0 : 255));
    const grid: CoverGrid = { minX: -4, minY: -4, cellM: 2, cols: 4, rows: 4, classes: ["roadbed"], cells };
    const foot = footprintOf({ kind: "point", shape: "square", widthM: 8, coords: [[0, 0, 0]] })!;
    expect(coverUnder(foot, grid)).toEqual([{ type: BARE_GROUND, share: 0.5 }, { type: "roadbed", share: 0.5 }]);
    const small = footprintOf({ kind: "point", shape: "circle", widthM: 0.5, coords: [[-3, 0, 0]] })!;
    expect(coverUnder(small, grid)).toEqual([{ type: "roadbed", share: 1 }]);
  });

  it("finds the nearest ramp way and the distance along it", () => {
    expect(alongTheRamp([[[0, 0], [100, 0]], [[0, 50], [0, 150]]], [30, 5])).toEqual({ way: 0, alongM: 30, offM: 5 });
    expect(alongTheRamp([[[0, 0], [100, 0]], [[0, 50], [0, 150]]], [2, 120])).toEqual({ way: 1, alongM: 70, offM: 2 });
  });
});

describe("the final map on production's proposals of 11/21 shows no two that collide (Eric, 11/21 18:38)", () => {
  const feed = JSON.parse(readFileSync(join(__dirname, "fixtures/production-2026-11-21.json"), "utf8")) as FinalSubmission[];
  it("its rows hold no colliding pair, a path and an object never colliding, a removal colliding with removals only, one name never colliding", () => {
    const map = finalMapOf(feed);
    expect(map.selected.length).toBe(77); // 54 at 18:38, 60 while removals stood aside, 65 before one name never collided
    expect(collisionsAmongSubmissions(feed, map.rows.map((r) => r.id))).toEqual([]);
    expect(collisionsAmongSubmissions(feed, map.rows.map((r) => r.id), { removalsExempt: true, removalsOnlyAmongThemselves: false })).toEqual([]);
  });
});
