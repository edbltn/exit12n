import { describe, expect, it } from "vitest";
import type { TopProposal, TopVote } from "./05-define-the-contract";
import { chooseTopMap, topInputOf, type FeedSubmission } from "./00-choose-the-top-map";
import { OverlapTable } from "./10-measure-the-overlaps";
import { collisionsAmong, collisionsAmongSubmissions } from "./40-find-the-collisions";
import feed from "./fixtures/production-2026-11-21.json";

/** Production's 104 proposals of 11/21 (voter and author hashes replaced), as the API serves them. */
const production = (feed as unknown as (FeedSubmission & { lengthM?: number | null })[]).map((s) => ({ ...s, lengthM: s.lengthM ?? undefined }));
const LAST = Number.MAX_SAFE_INTEGER;

const sq = (id: string, x: number, removal = false, side = 4): TopProposal =>
  ({ id, createdAt: x, phase: 0, kind: "point", shape: "square", widthM: side, coords: [[x, 0, 0]], removal, geometryKey: `sq${side}@${x}` });

describe("the collision check: what a view draws, as pairs that collide", () => {
  it("names a pair that shares more than 10 % of the smaller footprint, and not one at exactly 10 %", () => {
    // two 4 m squares 3.6 m apart share 0.4 × 4 = 1.6 m², exactly 10 % of 16; at 3.5 m apart they share 12.5 %
    expect(collisionsAmong([sq("a", 0), sq("b", 3.6)])).toEqual([]);
    const got = collisionsAmong([sq("a", 0), sq("b", 3.5)]);
    expect(got.map((c) => [c.a, c.b])).toEqual([["a", "b"]]);
    expect(got[0]!.share).toBeCloseTo(0.125, 6);
    expect(got[0]!.overlapM2).toBeCloseTo(2, 6);
  });

  it("counts a removal against another removal only, unless set to compete with everything (Eric, 11/22 09:59)", () => {
    expect(collisionsAmong([sq("road-gone", 0, true), sq("plaza", 1)])).toEqual([]);
    expect(collisionsAmong([sq("road-gone", 0, true), sq("road-gone2", 1, true)]).length).toBe(1);
    expect(collisionsAmong([sq("road-gone", 0, true), sq("plaza", 1)], { removalsOnlyAmongThemselves: false }).length).toBe(1);
    expect(collisionsAmong([sq("road-gone", 0, true), sq("road-gone2", 1, true)], { removalsExempt: true })).toEqual([]);
  });

  it("never names two proposals of one name as colliding (Eric, 11/22 10:25)", () => {
    const named = (id: string, x: number, name: string) => ({ ...sq(id, x), name });
    expect(collisionsAmong([named("a", 0, "add bench"), named("b", 1, "add bench")])).toEqual([]);
    expect(collisionsAmong([named("a", 0, "add bench"), named("b", 1, "add bench")], { sameNamesCompete: true }).length).toBe(1);
    expect(collisionsAmong([named("a", 0, "add bench"), named("b", 1, "add lawn")]).length).toBe(1);
  });

  it("never names a path and an object as colliding, whatever they share (Eric, 11/21 19:54)", () => {
    const walk: TopProposal = { id: "walk", createdAt: 5, phase: 0, kind: "line", widthM: 2, coords: [[-10, 0, 0], [10, 0, 0]], removal: false, geometryKey: "walk" };
    const lane: TopProposal = { ...walk, id: "lane", createdAt: 6, geometryKey: "lane" };
    expect(collisionsAmong([sq("plaza", 0), walk])).toEqual([]);
    expect(collisionsAmong([sq("plaza", 0), walk], { theta: 0 })).toEqual([]);
    expect(collisionsAmong([sq("plaza", 0), walk], { pathsAndObjectsCompete: true }).length).toBe(1); // the old rule
    expect(collisionsAmong([walk, lane]).map((c) => [c.a, c.b])).toEqual([["walk", "lane"]]); // path against path as before
    expect(collisionsAmong([sq("plaza", 0), sq("court", 1)]).length).toBe(1);
  });

  it("with a threshold of 0 lists every pair that overlaps at all (the largest first)", () => {
    const got = collisionsAmong([sq("a", 0), sq("b", 3.9), sq("c", 3)], { theta: 0 });
    expect(got.map((c) => `${c.a}-${c.b}`)).toEqual(["c-b", "a-c", "a-b"]); // c (made at 3) is earlier than b (3.9)
  });

  it("reads submissions as the top map does", () => {
    const subs = production.slice(0, 30);
    expect(collisionsAmongSubmissions(subs, subs.map((s) => s.id), { theta: 0 }).length).toBeGreaterThan(0);
  });
});

describe("the final map on production's 104 proposals (Eric, 11/21 18:38: overlapping proposals are tiebroken)", () => {
  const { proposals, votes, ghosts } = topInputOf(production, []);

  it("shows no two proposals that collide: /final/'s choice, every vote counted", () => {
    const top = chooseTopMap(proposals, votes, ghosts, { phase: LAST, phaseVotes: "upto", ghosts: "after", phases: "stack", overlaps: new OverlapTable() });
    expect(top.approximate).toBe(false);
    expect(collisionsAmong(proposals.filter((p) => top.selected.includes(p.id)))).toEqual([]);
  });

  it("shows no two proposals that collide: the editor's Top proposals at the last turn, for the admin and for anyone", () => {
    let end = 0;
    for (const p of proposals) end = Math.max(end, p.phase + 1);
    for (const viewerId of ["p1", "p2", "nobody"]) {
      const top = chooseTopMap(proposals, votes, ghosts, { viewerId, viewerOwnIds: [], phase: end, overlaps: new OverlapTable() });
      expect(collisionsAmong(proposals.filter((p) => top.selected.includes(p.id))), viewerId).toEqual([]);
    }
  });

  it("before the change it did not: with removals standing aside the same choice holds 12 colliding pairs, each with a removal", () => {
    const top = chooseTopMap(proposals, votes, ghosts, { phase: LAST, removalsExempt: true, pathsAndObjectsCompete: true, removalsOnlyAmongThemselves: false, sameNamesCompete: true, overlaps: new OverlapTable() });
    const shown = proposals.filter((p) => top.selected.includes(p.id));
    expect(top.selected.length).toBe(60);
    const pairs = collisionsAmong(shown, { pathsAndObjectsCompete: true, removalsOnlyAmongThemselves: false, sameNamesCompete: true });
    expect(pairs.length).toBe(12);
    const removal = new Set(proposals.filter((p) => p.removal).map((p) => p.id));
    for (const c of pairs) expect(removal.has(c.a) || removal.has(c.b)).toBe(true);
    expect(collisionsAmong(shown, { removalsExempt: true, pathsAndObjectsCompete: true, removalsOnlyAmongThemselves: false, sameNamesCompete: true })).toEqual([]);
  });

  it("lets a path and an object stand together (Eric, 11/21 19:54): 15 such pairs overlap by over 10 % on that night's map, and the chooser never counted them", () => {
    const night = { removalsOnlyAmongThemselves: false, sameNamesCompete: true }; // the rules of 11/21 19:54, before this morning's
    const top = chooseTopMap(proposals, votes, ghosts, { phase: LAST, ...night, overlaps: new OverlapTable() });
    expect(top.approximate).toBe(false);
    expect(top.selected.length).toBe(62); // 54 while a path and an object competed
    const shown = proposals.filter((p) => top.selected.includes(p.id));
    expect(collisionsAmong(shown, night)).toEqual([]);
    const crossing = collisionsAmong(shown, { ...night, pathsAndObjectsCompete: true });
    expect(crossing.length).toBe(15);
    const kindOf = new Map(proposals.map((p) => [p.id, p.kind]));
    for (const c of crossing) expect(kindOf.get(c.a)).not.toBe(kindOf.get(c.b));
    // the old setting: the same data, a path and an object competing, shows 54 and none of those pairs
    const old = chooseTopMap(proposals, votes, ghosts, { phase: LAST, ...night, pathsAndObjectsCompete: true, overlaps: new OverlapTable() });
    expect(old.selected.length).toBe(54);
    expect(collisionsAmong(proposals.filter((p) => old.selected.includes(p.id)), { ...night, pathsAndObjectsCompete: true })).toEqual([]);
  });

  it("with a removal competing with removals only (Eric, 11/22 09:59) and one name never colliding (10:25): 77 shown, no colliding pair, the boardwalk and the road's removal both in", () => {
    const top = chooseTopMap(proposals, votes, ghosts, { phase: LAST, overlaps: new OverlapTable() });
    expect(top.approximate).toBe(false);
    expect(top.selected.length).toBe(77);
    expect(collisionsAmong(proposals.filter((p) => top.selected.includes(p.id)))).toEqual([]);
    const shown = (id: string) => top.selected.some((s) => s.startsWith(id));
    expect(shown("83a341ea")).toBe(true); // the boardwalk
    expect(shown("1765cbb8")).toBe(true); // remove-road
  });

  it("chooses fast: well under 200 ms with a cold overlap table, the tie search not cut short", () => {
    const ms: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      const top = chooseTopMap(proposals, votes, ghosts, { phase: LAST, overlaps: new OverlapTable() });
      ms.push(performance.now() - t0);
      expect(top.approximate).toBe(false);
    }
    // the best of five: a measure of the code, not of what else the machine runs (the full suite runs files side by side)
    ms.sort((a, b) => a - b);
    expect(ms[0]!).toBeLessThan(200);
  });

  it("keeps the 10 % rule: what still overlaps on the map overlaps by at most 10 % of the smaller footprint", () => {
    const top = chooseTopMap(proposals, votes, ghosts, { phase: LAST, overlaps: new OverlapTable() });
    const all = collisionsAmong(proposals.filter((p) => top.selected.includes(p.id)), { theta: 0 });
    for (const c of all) expect(c.share).toBeLessThanOrEqual(0.1 + 1e-9);
  });
});

describe("a vote moves the map without a collision", () => {
  it("one more + on any proposal still leaves no colliding pair", () => {
    const { proposals, votes, ghosts } = topInputOf(production, []);
    const table = new OverlapTable();
    for (const p of proposals.filter((_, i) => i % 7 === 0)) {
      const more: TopVote[] = [...votes, { userId: "extra", proposalId: p.id, dir: 1, phase: 0 }];
      const top = chooseTopMap(proposals, more, ghosts, { phase: LAST, overlaps: table });
      expect(collisionsAmong(proposals.filter((q) => top.selected.includes(q.id)), { overlaps: table }), p.id).toEqual([]);
    }
  });
});
