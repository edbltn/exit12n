import { describe, expect, it } from "vitest";
import type { TopGhost, TopOptions, TopProposal, TopVote } from "./05-define-the-contract";
import { chooseTopMap, topInputOf } from "./00-choose-the-top-map";
import { OverlapTable } from "./10-measure-the-overlaps";
import fixture from "./fixtures/worked-example.json";
import { randomMap, rng } from "./check-it-works/05-make-random-maps";
import type { Joint, Submission } from "../40-vote-on-proposals/20-describe-a-submission";

interface FixtureCase {
  name: string;
  ghosts: boolean;
  phase2: boolean;
  options: TopOptions;
  expect: {
    selected: string[];
    phase?: number;
    votesPlaced?: number;
    scores?: Record<string, number>;
    inherited?: Record<string, number>;
    branchPoints?: number;
    minBranchPoints?: number;
  };
}

function inputs(c: Pick<FixtureCase, "ghosts" | "phase2">): [TopProposal[], TopVote[], TopGhost[]] {
  const proposals = fixture.proposals.slice() as unknown as TopProposal[];
  const votes = fixture.votes.slice() as TopVote[];
  if (c.phase2) (proposals.push(fixture.phase2.proposal as unknown as TopProposal), votes.push(...(fixture.phase2.votes as TopVote[])));
  return [proposals, votes, c.ghosts ? (fixture.ghosts as TopGhost[]) : []];
}

describe("the worked example (plan section 5)", () => {
  for (const c of fixture.cases as FixtureCase[]) {
    it(c.name, () => {
      const [proposals, votes, ghosts] = inputs(c);
      const got = chooseTopMap(proposals, votes, ghosts, c.options);
      expect(got.selected).toEqual(c.expect.selected);
      expect(got.approximate).toBe(false);
      if (c.expect.phase !== undefined) expect(got.phase).toBe(c.expect.phase);
      if (c.expect.votesPlaced !== undefined) expect(got.selected.reduce((s, id) => s + got.scores[id]!, 0)).toBe(c.expect.votesPlaced);
      for (const [id, s] of Object.entries(c.expect.scores ?? {})) expect(got.scores[id], id).toBe(s);
      for (const [id, s] of Object.entries(c.expect.inherited ?? {})) expect(got.inherited[id], id).toBe(s);
      if (c.expect.branchPoints !== undefined) expect(got.branchPoints).toBe(c.expect.branchPoints);
      if (c.expect.minBranchPoints !== undefined) expect(got.branchPoints).toBeGreaterThanOrEqual(c.expect.minBranchPoints);
    });
  }

  it("turns on the 10 % boundary: D at 11.8 does not conflict with C, at 11.79 it does", () => {
    const [proposals, votes] = inputs({ ghosts: false, phase2: false });
    const moveD = (x: number) => proposals.map((p) => (p.id === "D" ? { ...p, coords: [[x, 0, 0] as const], geometryKey: `D at ${x}` } : p));
    // D (1 vote) beside C (2): when they do not conflict both show; when they do, C wins and D goes
    expect(chooseTopMap(moveD(11.8), votes, []).selected).toContain("D");
    expect(chooseTopMap(moveD(11.79), votes, []).selected).not.toContain("D");
  });
});

describe("the front door", () => {
  it("defaults the phase to the highest one anyone is for, and says the highest there is", () => {
    const [proposals, votes] = inputs({ ghosts: false, phase2: true });
    expect(chooseTopMap(proposals, votes, [])).toMatchObject({ phase: 2, maxPhase: 2 });
    expect(chooseTopMap(proposals, votes.filter((v) => v.proposalId !== "F"), [])).toMatchObject({ phase: 1, maxPhase: 2 });
    expect(chooseTopMap([], [], [])).toMatchObject({ phase: 1, maxPhase: 1, selected: [] });
    // a + taken back by a − (or cancelled by someone else's −) is nobody being for it
    const cancelled: TopVote[] = [...votes.filter((v) => v.proposalId !== "F"), { userId: "u7", proposalId: "F", dir: 1, phase: 2 }, { userId: "u7", proposalId: "F", dir: -1, phase: 2 }];
    expect(chooseTopMap(proposals, cancelled, []).phase).toBe(1);
    // a joint vote is someone being for it
    expect(chooseTopMap(proposals, votes.filter((v) => v.proposalId !== "F"), [{ userId: "g", proposalId: "F", jointId: "j", members: ["F", "A"], phase: 2 }]).phase).toBe(2);
  });

  it("clamps a phase past the last one to the last: same proposals, the label stops at maxPhase", () => {
    const [proposals, votes] = inputs({ ghosts: false, phase2: true });
    const last = chooseTopMap(proposals, votes, [], { phase: 2 });
    const past = chooseTopMap(proposals, votes, [], { phase: 4 });
    expect(past).toMatchObject({ phase: 2, maxPhase: 2 });
    expect(past).toEqual(last);
    expect(chooseTopMap(proposals.filter((p) => p.id !== "F"), votes, [], { phase: 4 })).toMatchObject({ phase: 1, maxPhase: 1 });
  });

  it("counts a vote cast past the last proposal's phase: the phase goes as far as the votes", () => {
    const P = (id: string, x: number): TopProposal => ({ id, createdAt: x, phase: 1, kind: "point", shape: "circle", widthM: 2, coords: [[x * 100, 0, 0]], removal: false, geometryKey: "c2" });
    const votes: TopVote[] = [
      { userId: "u1", proposalId: "A", dir: 1, phase: 1 }, { userId: "u2", proposalId: "A", dir: 1, phase: 1 },
      { userId: "u3", proposalId: "B", dir: 1, phase: 1 }, { userId: "late", proposalId: "B", dir: 1, phase: 2 },
    ];
    const got = chooseTopMap([P("A", 1), P("B", 2)], votes, [], { phase: 2 });
    expect(got).toMatchObject({ phase: 2, maxPhase: 2 });
    expect(got.scores.B).toBe(2);
    // and a phase past every proposal's and every vote's still stops at the last (the "Phase 4 of 3" case)
    expect(chooseTopMap([P("A", 1), P("B", 2)], votes, [], { phase: 4 })).toMatchObject({ phase: 2, maxPhase: 2 });
    // a joint (ghost) vote cast late reaches as far as a plain one; a vote for a proposal that is not there reaches nowhere
    const ghost: TopGhost = { userId: "g", proposalId: "B", jointId: "j", members: ["A", "B"], phase: 3 };
    expect(chooseTopMap([P("A", 1), P("B", 2)], votes.slice(0, 3), [ghost], { phase: 9 })).toMatchObject({ phase: 3, maxPhase: 3 });
    expect(chooseTopMap([P("A", 1), P("B", 2)], [...votes.slice(0, 3), { userId: "x", proposalId: "gone", dir: 1, phase: 7 }], [], { phase: 9 })).toMatchObject({ phase: 1, maxPhase: 1 });
  });

  it("puts a proposal on the map at the first phase someone is for it, though that is past its own (a + taken back and cast again later; the shepherd, 2026-11-20)", () => {
    const P = (id: string, x: number): TopProposal => ({ id, createdAt: x, phase: 1, kind: "point", shape: "circle", widthM: 2, coords: [[x * 100, 0, 0]], removal: false, geometryKey: "c2" });
    // a bench placed at phase 1; its author undid the placement and redid it at phase 2, so its only + is of phase 2
    const late: TopVote[] = [{ userId: "me", proposalId: "bench", dir: 1, phase: 2 }];
    expect(chooseTopMap([P("bench", 1)], late, [], { phase: 2 })).toMatchObject({ selected: ["bench"], phase: 2, maxPhase: 2, scores: { bench: 1 } });
    expect(chooseTopMap([P("bench", 1)], late, [], { phase: 1 }).selected).toEqual([]); // at phase 1 nobody was for it
    // a phase with a vote and no proposal of its own is still a step: here phase 3
    expect(chooseTopMap([P("bench", 1), P("tree", 2)], [{ userId: "a", proposalId: "tree", dir: 1, phase: 2 }, { userId: "b", proposalId: "bench", dir: 1, phase: 3 }], [], { phase: 3 }).selected).toEqual(["tree", "bench"]);
    // and what an earlier phase put on the map stays: a latecomer that overlaps it is not weighed against it again
    const over = (id: string, t: number): TopProposal => ({ ...P(id, t), coords: [[0, 0, 0]] });
    const votes: TopVote[] = [{ userId: "a", proposalId: "first", dir: 1, phase: 1 }, ...["b", "c", "d"].map((u) => ({ userId: u, proposalId: "second", dir: 1 as const, phase: 2 }))];
    expect(chooseTopMap([over("first", 1), over("second", 2)], votes, [], { phase: 2 }).selected).toEqual(["first"]);
    // pooled phases weigh them together, as before
    expect(chooseTopMap([over("first", 1), over("second", 2)], votes, [], { phase: 2, phases: "pool" }).selected).toEqual(["second"]);
  });

  it("scores every proposal considered at the phase, and only those", () => {
    const [proposals, votes] = inputs({ ghosts: false, phase2: true });
    expect(Object.keys(chooseTopMap(proposals, votes, [], { phase: 1 }).scores).sort()).toEqual(["A", "B", "C", "D", "E"]);
    expect(Object.keys(chooseTopMap(proposals, votes, [], { phase: 2 }).scores).sort()).toEqual(["A", "B", "C", "D", "E", "F"]);
  });

  const removalCase = () => {
    const sq = (id: string, removal: boolean, t: number): TopProposal =>
      ({ id, createdAt: t, phase: 1, kind: "point", shape: "square", widthM: 4, coords: [[0, 0, 0]], removal, geometryKey: "sq4" });
    const props = [sq("plaza", false, 1), sq("road-gone", true, 2), sq("bench", false, 3)];
    const votes: TopVote[] = ["plaza", "road-gone", "bench"].map((proposalId, i) => ({ userId: `u${i}`, proposalId, dir: 1, phase: 1 }));
    return { props, votes };
  };
  it("lets a removal share the map with what stands on its spot (Eric, 11/22 09:59), and the 18:38 rule is one switch away", () => {
    const { props, votes } = removalCase();
    expect(chooseTopMap(props, votes, []).selected).toEqual(["plaza", "road-gone"]); // bench loses to plaza, the removal is beside it
    expect(chooseTopMap(props, votes, [], { removalsOnlyAmongThemselves: false }).selected).toEqual(["plaza"]); // a three-way tie
  });
  it("with removals standing aside (the rule before 11/21), lets a removal sit beside anything", () => {
    const { props, votes } = removalCase();
    expect(chooseTopMap(props, votes, [], { removalsExempt: true, removalsOnlyAmongThemselves: false }).selected).toEqual(["plaza", "road-gone"]);
  });

  describe("a path and an object never conflict (Eric, 11/21 19:54)", () => {
    const obj = (id: string, t: number, removal = false): TopProposal =>
      ({ id, createdAt: t, phase: 1, kind: "point", shape: "square", widthM: 10, coords: [[0, 0, 0]], removal, geometryKey: `obj${id}` });
    const path = (id: string, t: number, removal = false): TopProposal =>
      ({ id, createdAt: t, phase: 1, kind: "line", widthM: 4, coords: [[-20, 0, 0], [20, 0, 0]], removal, geometryKey: `path${id}` });
    const vote = (proposalId: string, n: number, u = ""): TopVote[] => Array.from({ length: n }, (_, i) => ({ userId: `${u}${proposalId}${i}`, proposalId, dir: 1 as const, phase: 1 }));
    it("shows a walkway across a plaza together with it, even when the path has twice the votes", () => {
      const props = [obj("plaza", 1), path("walk", 2)];
      expect(chooseTopMap(props, [...vote("plaza", 1), ...vote("walk", 2)], []).selected.sort()).toEqual(["plaza", "walk"]);
      expect(chooseTopMap(props, [...vote("plaza", 1), ...vote("walk", 2)], [], { pathsAndObjectsCompete: true }).selected).toEqual(["walk"]); // the old rule
    });
    it("never makes two proposals with the same name compete, though they share a spot (Eric, 11/22 10:25)", () => {
      const named = (p: TopProposal, name: string): TopProposal => ({ ...p, name });
      const props = [named(path("a", 1), "boardwalk"), named(path("b", 2), "boardwalk")];
      expect(chooseTopMap(props, [...vote("a", 1), ...vote("b", 2)], []).selected.sort()).toEqual(["a", "b"]);
      expect(chooseTopMap(props, [...vote("a", 1), ...vote("b", 2)], [], { sameNamesCompete: true }).selected).toEqual(["b"]);
      const other = [named(path("a", 1), "boardwalk"), named(path("b", 2), "bike lane")];
      expect(chooseTopMap(other, [...vote("a", 1), ...vote("b", 2)], []).selected).toEqual(["b"]);
      const removals = [named(path("a", 1, true), "close it to cars"), named(path("b", 2, true), "close it to cars")];
      expect(chooseTopMap(removals, [...vote("a", 1), ...vote("b", 1)], []).selected.sort()).toEqual(["a", "b"]);
    });
    it("still makes two objects, and two paths, on one spot compete", () => {
      expect(chooseTopMap([obj("a", 1), obj("b", 2)], [...vote("a", 1), ...vote("b", 1)], []).selected).toEqual(["a"]);
      expect(chooseTopMap([path("a", 1), path("b", 2)], [...vote("a", 1), ...vote("b", 1)], []).selected).toEqual(["a"]);
    });
    it("lets a removal share the map with an object or a path on its spot, and competes with another removal", () => {
      expect(chooseTopMap([path("road-gone", 1, true), obj("plaza", 2)], [...vote("road-gone", 1), ...vote("plaza", 1)], []).selected.sort()).toEqual(["plaza", "road-gone"]);
      expect(chooseTopMap([path("road-gone", 1, true), path("walk", 2)], [...vote("road-gone", 1), ...vote("walk", 1)], []).selected.sort()).toEqual(["road-gone", "walk"]);
      expect(chooseTopMap([obj("tree-gone", 1, true), obj("plaza", 2)], [...vote("tree-gone", 1), ...vote("plaza", 1)], []).selected.sort()).toEqual(["plaza", "tree-gone"]);
      expect(chooseTopMap([path("road-gone", 1, true), path("road-gone2", 2, true)], [...vote("road-gone", 1), ...vote("road-gone2", 2)], []).selected).toEqual(["road-gone2"]);
      expect(chooseTopMap([path("road-gone", 1, true), obj("plaza", 2)], [...vote("road-gone", 1), ...vote("plaza", 2)], [], { removalsOnlyAmongThemselves: false, pathsAndObjectsCompete: true }).selected).toEqual(["plaza"]); // the 18:38 rule
    });
  });

  it("drops an id that arrives twice, keeping the newest copy", () => {
    const [proposals, votes] = inputs({ ghosts: false, phase2: false });
    const older = { ...proposals[2]!, id: "A", createdAt: -5, coords: [[50, 50, 0] as const], geometryKey: "old A" };
    expect(chooseTopMap([older, ...proposals], votes, []).selected).toEqual(["A", "C", "D"]);
  });

  it("gives the same output for any input order", () => {
    const r = rng(7);
    const shuffle = <T>(a: readonly T[]) => {
      const b = a.slice();
      for (let i = b.length - 1; i > 0; i--) {
        const j = Math.floor(r() * (i + 1));
        [b[i], b[j]] = [b[j]!, b[i]!];
      }
      return b;
    };
    const { proposals, votes, ghosts } = randomMap(11, 120);
    for (const options of [{}, { ghosts: "always" as const }, { phases: "pool" as const }, { phaseVotes: "exact" as const }]) {
      const want = chooseTopMap(proposals, votes, ghosts, { ...options, overlaps: new OverlapTable() });
      expect(want.selected.length).toBeGreaterThan(5);
      for (let k = 0; k < 4; k++) {
        const gs = shuffle(ghosts).map((g) => ({ ...g, members: shuffle(g.members) }));
        expect(chooseTopMap(shuffle(proposals), shuffle(votes), gs, { ...options, overlaps: new OverlapTable() })).toEqual(want);
      }
    }
  });

  it("gives the same answer from a warm table as from a cold one, and the same split as unsplit", () => {
    const { proposals, votes, ghosts } = randomMap(12, 200);
    const warm = new OverlapTable();
    const cold = chooseTopMap(proposals, votes, ghosts, { overlaps: warm });
    expect(chooseTopMap(proposals, votes, ghosts, { overlaps: warm })).toEqual(cold);
    expect(chooseTopMap(proposals, votes, ghosts, { split: false }).selected.slice().sort()).toEqual(cold.selected.slice().sort());
  });
});

describe("the adapter", () => {
  it("turns the feed and the joints into the algorithm's input", () => {
    const subs = [
      { id: "a", kind: "point" as const, typeId: "bench", shape: "square" as const, widthM: 2, lengthM: 3, rotationDeg: 30, coords: [[1, 2, 3]] as [number, number, number][], createdAt: 5, phase: 2,
        votes: [{ voterId: "u1", dir: 1 as const, phase: 2 }, { voterId: "u2", dir: -1 as const }] },
      { id: "b", kind: "point" as const, typeId: "remove-tree", widthM: 4, coords: [[0, 0, 0]] as [number, number, number][], createdAt: 6, votes: [] },
    ];
    const joints = [{ id: "j", members: ["a", "b"], votes: [{ voterId: "u3", submissionId: "b" }, { voterId: "u3", submissionId: "a", phase: 4 }] }];
    const got = topInputOf(subs, joints);
    expect(got.proposals.map(({ geometryKey, ...p }) => p)).toEqual([
      { id: "a", createdAt: 5, phase: 2, kind: "point", shape: "square", widthM: 2, lengthM: 3, rotationDeg: 30, coords: [[1, 2, 3]], name: "bench", removal: false },
      { id: "b", createdAt: 6, phase: 1, kind: "point", shape: undefined, widthM: 4, lengthM: undefined, rotationDeg: undefined, coords: [[0, 0, 0]], name: "remove tree", removal: true },
    ]);
    expect(got.votes).toEqual([{ userId: "u1", proposalId: "a", dir: 1, phase: 2 }, { userId: "u2", proposalId: "a", dir: -1, phase: 1 }]);
    expect(got.ghosts).toEqual([
      { userId: "u3", proposalId: "b", jointId: "j", members: ["a", "b"], phase: 1 },
      { userId: "u3", proposalId: "a", jointId: "j", members: ["a", "b"], phase: 4 },
    ]);
  });

  it("takes the feed's own Submission and Joint types", () => {
    const joints: Joint[] = [{ id: "j", members: ["a", "b"], votes: [{ voterId: "u2", submissionId: "a", phase: 2 }] }];
    expect(topInputOf([], joints).ghosts).toEqual([{ userId: "u2", proposalId: "a", jointId: "j", members: ["a", "b"], phase: 2 }]);
    const feed: Submission[] = [{ id: "a", kind: "point", typeId: "bench", widthM: 2, color: "#000", coords: [[0, 0, 0]], authorId: "u1", votes: [{ voterId: "u1", dir: 1 }], createdAt: 1 }];
    expect(topInputOf(feed, []).votes).toEqual([{ userId: "u1", proposalId: "a", dir: 1, phase: 1 }]);
  });

  it("notices a path edited in place", () => {
    const sub = { id: "a", kind: "line" as const, typeId: "add-bike-lane", widthM: 2, coords: [[0, 0, 0], [10, 0, 0]] as [number, number, number][], createdAt: 5, votes: [] };
    const before = topInputOf([sub], []).proposals[0]!.geometryKey;
    sub.coords[1]![0] = 20;
    expect(topInputOf([sub], []).proposals[0]!.geometryKey).not.toBe(before);
  });

  it("changes the geometry key when the footprint changes, and only then", () => {
    const base = { id: "a", kind: "point" as const, typeId: "bench", shape: "square" as const, widthM: 2, coords: [[1, 2, 3]] as [number, number, number][], createdAt: 5, votes: [] };
    const key = (s: object) => topInputOf([{ ...base, ...s }], []).proposals[0]!.geometryKey;
    expect(key({ votes: [{ voterId: "u", dir: 1 }] })).toBe(key({}));
    expect(key({ coords: [[1, 2, 9]] })).toBe(key({})); // height is not footprint
    for (const s of [{ widthM: 3 }, { lengthM: 3 }, { rotationDeg: 10 }, { shape: "circle" }, { coords: [[1.01, 2, 3]] }]) expect(key(s)).not.toBe(key({}));
  });
});
