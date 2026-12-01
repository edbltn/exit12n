import { describe, expect, it } from "vitest";
import type { TopGhost, TopOptions, TopProposal, TopVote } from "./05-define-the-contract";
import { DEFAULT_TOP_OPTIONS } from "./05-define-the-contract";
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
  it("with removalsOnlyAmongThemselves off (the rule of 11/21 18:38), makes a removal compete for its footprint like any other", () => {
    const { props, votes } = removalCase();
    const o = { removalsOnlyAmongThemselves: false };
    expect(chooseTopMap(props, votes, [], o).selected).toEqual(["plaza"]); // a three-way tie: the earliest
    votes.push({ userId: "u9", proposalId: "road-gone", dir: 1, phase: 1 });
    expect(chooseTopMap(props, votes, [], o).selected).toEqual(["road-gone"]); // more votes take the ground
  });
  it("lets a removal stand beside the one object that wins its spot (Eric, 11/22 09:59)", () => {
    const { props, votes } = removalCase();
    expect(chooseTopMap(props, votes, []).selected.sort()).toEqual(["plaza", "road-gone"]);
  });
  it("with removals standing aside (the rule before 11/21), lets a removal sit beside anything", () => {
    const { props, votes } = removalCase();
    expect(chooseTopMap(props, votes, [], { removalsExempt: true }).selected).toEqual(["plaza", "road-gone"]);
  });

  // Eric, 11/21 19:54: "make it so paths and objects can't conflict with each other in the top proposal ranking"
  describe("a path and an object never conflict", () => {
    const object = (id: string, t: number, removal = false): TopProposal =>
      ({ id, createdAt: t, phase: 1, kind: "point", shape: "square", widthM: 4, coords: [[0, 0, 0]], removal, geometryKey: `object ${id}` });
    // a 2 m wide walkway across the 4 m object: 8 m² shared, 50 % of the object's 16 m² and 20 % of its own 40 m²
    const path = (id: string, t: number, y = 0, removal = false): TopProposal =>
      ({ id, createdAt: t, phase: 1, kind: "line", widthM: 2, coords: [[-10, y, 0], [10, y, 0]], removal, geometryKey: `path ${id} ${y}` });
    const votesFor = (...ids: string[]): TopVote[] => ids.flatMap((proposalId, i) => [{ userId: `u${i}`, proposalId, dir: 1 as const, phase: 1 }, { userId: `v${i}`, proposalId, dir: 1 as const, phase: 1 }]);

    it("shows a path across an object, whatever the overlap: neither keeps the other out", () => {
      const props = [object("plaza", 1), path("walk", 2)];
      expect(chooseTopMap(props, votesFor("plaza", "walk"), []).selected.sort()).toEqual(["plaza", "walk"]);
      // even when one has far more votes
      const more = [...votesFor("plaza", "walk"), ...votesFor("walk", "walk")];
      expect(chooseTopMap(props, more, []).selected.sort()).toEqual(["plaza", "walk"]);
    });
    it("shows a path lying right along an object the same", () => {
      const props = [object("plaza", 1), path("walk", 2, 1.5)]; // the walkway's edge strip, 6 m² of the object's 16 m²: still over 10 %
      expect(chooseTopMap(props, votesFor("plaza", "walk"), []).selected.sort()).toEqual(["plaza", "walk"]);
    });
    it("still lets two objects compete: one is shown", () => {
      const props = [object("plaza", 1), object("court", 2)];
      expect(chooseTopMap(props, votesFor("plaza", "court"), []).selected).toEqual(["plaza"]);
    });
    it("still lets two paths compete: one is shown", () => {
      const props = [path("walk", 1), path("lane", 2)];
      expect(chooseTopMap(props, votesFor("walk", "lane"), []).selected).toEqual(["walk"]);
    });
    it("settles each kind among its own, with the other kind there: two paths and two objects across one another leave one of each", () => {
      const props = [object("plaza", 1), object("court", 2), path("walk", 3), path("lane", 4)];
      expect(chooseTopMap(props, votesFor("plaza", "court", "walk", "lane"), []).selected.sort()).toEqual(["plaza", "walk"]);
    });
    it("with the old setting (pathsAndObjectsCompete) a path and an object compete again", () => {
      const props = [object("plaza", 1), path("walk", 2)];
      expect(chooseTopMap(props, votesFor("plaza", "walk"), [], { pathsAndObjectsCompete: true }).selected).toEqual(["plaza"]);
    });
    it("never makes a removal compete with a path or an object, only with another removal (Eric, 11/22 09:59)", () => {
      const removeRoad = path("road-gone", 2, 0, true);
      expect(chooseTopMap([object("plaza", 1), removeRoad], votesFor("plaza", "road-gone"), []).selected.sort()).toEqual(["plaza", "road-gone"]);
      expect(chooseTopMap([path("walk", 1), removeRoad], votesFor("walk", "road-gone"), []).selected.sort()).toEqual(["road-gone", "walk"]);
      const removeTree = object("tree-gone", 2, true);
      expect(chooseTopMap([path("walk", 1), removeTree], votesFor("walk", "tree-gone"), []).selected.sort()).toEqual(["tree-gone", "walk"]);
      expect(chooseTopMap([object("plaza", 1), removeTree], votesFor("plaza", "tree-gone"), []).selected.sort()).toEqual(["plaza", "tree-gone"]);
      // two removals of one spot, with different names, still compete
      expect(chooseTopMap([path("road-gone", 1, 0, true), path("lane-gone", 2, 0, true)], votesFor("road-gone", "lane-gone"), []).selected).toEqual(["road-gone"]);
    });
    it("with removalsOnlyAmongThemselves off, a removal competes again with its own kind (a road's removal is a path)", () => {
      const o = { removalsOnlyAmongThemselves: false };
      expect(chooseTopMap([path("walk", 1), path("road-gone", 2, 0, true)], votesFor("walk", "road-gone"), [], o).selected).toEqual(["walk"]);
      expect(chooseTopMap([object("plaza", 1), object("tree-gone", 2, true)], votesFor("plaza", "tree-gone"), [], o).selected).toEqual(["plaza"]);
    });
    it("never makes two proposals with the same name compete, though they share a spot (Eric, 11/22 10:25)", () => {
      const named = (p: TopProposal, name: string): TopProposal => ({ ...p, name });
      const props = [named(path("a", 1), "add bike lane"), named(path("b", 2), "add bike lane")];
      expect(chooseTopMap(props, votesFor("a", "b"), []).selected.sort()).toEqual(["a", "b"]);
      expect(chooseTopMap(props, votesFor("a", "b"), [], { sameNamesCompete: true }).selected).toEqual(["a"]);
      const other = [named(path("a", 1), "add bike lane"), named(path("b", 2), "add bus lane")];
      expect(chooseTopMap(other, votesFor("a", "b"), []).selected).toEqual(["a"]);
      const removals = [named(path("a", 1, 0, true), "close it to cars"), named(path("b", 2, 0, true), "close it to cars")];
      expect(chooseTopMap(removals, votesFor("a", "b"), []).selected.sort()).toEqual(["a", "b"]);
    });
    it("gives one answer for any input order and any viewer at the same turn", () => {
      const props = [object("plaza", 1), object("court", 2), path("walk", 3), path("lane", 4)];
      const votes = votesFor("plaza", "court", "walk", "lane");
      expect(chooseTopMap([...props].reverse(), [...votes].reverse(), []).selected).toEqual(chooseTopMap(props, votes, []).selected);
      expect(chooseTopMap(props, votes, [], { viewerId: "me", phase: 2 }).selected.sort()).toEqual(["plaza", "walk"]);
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
      { id: "b", createdAt: 6, phase: 0, kind: "point", shape: undefined, widthM: 4, lengthM: undefined, rotationDeg: undefined, coords: [[0, 0, 0]], name: "remove tree", removal: true },
    ]);
    expect(got.votes).toEqual([{ userId: "u1", proposalId: "a", dir: 1, phase: 2 }, { userId: "u2", proposalId: "a", dir: -1, phase: 0 }]);
    expect(got.ghosts).toEqual([
      { userId: "u3", proposalId: "b", jointId: "j", members: ["a", "b"], phase: 0 },
      { userId: "u3", proposalId: "a", jointId: "j", members: ["a", "b"], phase: 4 },
    ]);
  });

  it("takes the feed's own Submission and Joint types", () => {
    const joints: Joint[] = [{ id: "j", members: ["a", "b"], votes: [{ voterId: "u2", submissionId: "a", phase: 2 }] }];
    expect(topInputOf([], joints).ghosts).toEqual([{ userId: "u2", proposalId: "a", jointId: "j", members: ["a", "b"], phase: 2 }]);
    const feed: Submission[] = [{ id: "a", kind: "point", typeId: "bench", widthM: 2, color: "#000", coords: [[0, 0, 0]], authorId: "u1", votes: [{ voterId: "u1", dir: 1 }], createdAt: 1 }];
    expect(topInputOf(feed, []).votes).toEqual([{ userId: "u1", proposalId: "a", dir: 1, phase: 0 }]);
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

describe("linked support and the DFS tie (Eric, 11/21 16:53)", () => {
  const proposals: TopProposal[] = ["a", "b", "c"].map((id, i) => ({ id, createdAt: i, phase: 1, kind: "point", shape: "square", widthM: 2, coords: [[0, 0, 0]], removal: false, geometryKey: id }));
  const ghost = (proposalId: string, userId: string): TopGhost => ({ proposalId, userId, jointId: "j", members: ["a", "b", "c"], phase: 1 });
  const direct: TopVote[] = proposals.map(p => ({ proposalId: p.id, userId: "direct", dir: 1, phase: 1 }));
  it("lets zero-cast linked proposals win and includes their pending support in the displayed count", () => {
    const r = chooseTopMap(proposals, [], [ghost("b", "u"), ghost("b", "v"), ghost("a", "w")]);
    expect(r.selected).toEqual(["b"]); expect(r.scores.b).toBe(2); expect(r.inherited.b).toBe(2);
  });
  it("breaks a cast-vote tie toward the proposal whose map shows more votes, its pending linked support included", () => {
    const r = chooseTopMap(proposals, direct, [ghost("b", "u")]);
    expect(r.selected).toEqual(["b"]); expect(r.scores.b).toBe(2); expect(r.branchPoints).toBe(1);
  });
  it("gives a full tie to the earliest proposal, whoever looks: no seed or browser id reaches the selection", () => {
    expect(Object.keys(DEFAULT_TOP_OPTIONS)).not.toContain("seed");
    const first = chooseTopMap(proposals, direct, []);
    expect(first.selected).toEqual(["a"]);
    for (let i = 0; i < 50; i++) {
      // a stray seed (what the page used to pass: the browser's voter id) changes nothing
      const opts = { seed: `browser-${i}` } as TopOptions;
      expect(chooseTopMap(proposals, direct, [], opts)).toEqual(first);
      expect(chooseTopMap([...proposals].reverse(), [...direct].reverse(), [], opts)).toEqual(first);
    }
  });
  it("shows two visitors with the same turn and the same data the same map", () => {
    const theirs = proposals.map(p => ({ ...p, authorId: `author-${p.id}`, phase: 0 }));
    const votes = direct.map(v => ({ ...v, phase: 0 }));
    const maps = Array.from({ length: 40 }, (_, i) =>
      chooseTopMap(theirs, votes, [], { viewerId: `visitor-${i}`, viewerOwnIds: [], phase: 1, seed: `device-${i}` } as TopOptions));
    for (const m of maps) expect(m.selected).toEqual(["a"]);
    for (const m of maps) expect(m).toEqual(maps[0]);
  });
});

describe("R1–R5: a viewer's zero-based turn", () => {
  const p = (id: string, authorId: string, phase: number, x = 0): TopProposal => ({ id, authorId, phase, createdAt: phase, kind: "point", shape: "square", widthM: 2, coords: [[x, 0, 0]], removal: false, geometryKey: id });
  const v = (proposalId: string, phase: number, userId = proposalId): TopVote => ({ proposalId, phase, userId, dir: 1 });
  it("turn zero excludes others, even their winning proposals; own proposals remain eligible", () => {
    const ps = [p("own", "me", 0), p("other", "them", 0, 10)];
    expect(chooseTopMap(ps, [v("own", 0), v("other", 0)], [], { viewerId: "me", phase: 0 }).selected).toEqual(["own"]);
    expect(chooseTopMap(ps, [v("own", 0), v("other", 0)], [], { viewerId: "new", phase: 0 }).selected).toEqual([]);
    expect(chooseTopMap(ps, [v("own", 0), v("other", 0)], [], { viewerId: "new", phase: 1 }).selected).toEqual(["other", "own"]);
  });
  it("ranks by votes up to the viewed turn, reconsidering earlier conflicts", () => {
    const ps = [p("a", "them", 0), p("b", "them", 0)];
    const vs = [v("a", 0), v("a", 1, "a2"), v("b", 0), v("b", 2, "b2"), v("b", 2, "b3")];
    expect(chooseTopMap(ps, vs, [], { viewerId: "me", phase: 1 }).selected).toEqual(["a"]);
    const later = chooseTopMap(ps, vs, [], { viewerId: "me", phase: 2 });
    expect(later.selected).toEqual(["b"]);
    expect(later.scores.b).toBe(3);
    expect(chooseTopMap([...ps].reverse(), [...vs].reverse(), [], { viewerId: "me", phase: 2 })).toEqual(later);
  });
});


it("a warm graph follows moved geometry, removal flags, candidate changes and threshold changes", () => {
  const overlaps = new OverlapTable();
  const a: TopProposal = { id: "a", authorId: "them", createdAt: 0, phase: 0, removal: false, kind: "point", shape: "square", widthM: 4, coords: [[0, 0, 0]], geometryKey: "a" };
  const b: TopProposal = { ...a, id: "b", createdAt: 1, geometryKey: "b" };
  const votes: TopVote[] = [{ userId: "u", proposalId: "a", dir: 1, phase: 0 }, { userId: "u", proposalId: "b", dir: 1, phase: 0 }];
  const steps: [TopProposal[], number][] = [
    [[a, b], .1], [[a, { ...b, removal: true }], .1], [[a, b], 1], [[a], .1],
    [[a, { ...b, kind: "line", coords: [[-10, 0, 0], [10, 0, 0]], geometryKey: "b as a path" }], .1], [[a, b], .1], // a path over an object, then an object again
    [[a, { ...b, coords: [[20, 0, 0]], geometryKey: "b moved" }], .1], [[b, a], .1],
  ];
  for (const [proposals, theta] of steps) {
    const options = { viewerId: "me", phase: 1, theta };
    expect(chooseTopMap(proposals, votes, [], { ...options, overlaps })).toEqual(chooseTopMap(proposals, votes, [], { ...options, overlaps: new OverlapTable() }));
  }
});

// Eric, 11/22 11:10: "a DOWNVOTED road removal still blocks a bike path from being placed": this morning's rules in the
// live app, and a downvoted proposal (its votes, all counted, below zero) never blocks a new placement at all.
describe("a downvoted proposal never blocks", () => {
  const line = (id: string, t: number, phase: number, removal: boolean, authorId: string, widthM: number, name: string): TopProposal =>
    ({ id, createdAt: t, phase, authorId, kind: "line", widthM, coords: [[-30, 0, 0], [30, 0, 0]], removal, name, geometryKey: id });
  const square = (id: string, t: number, phase: number, name: string): TopProposal =>
    ({ id, createdAt: t, phase, kind: "point", shape: "square", widthM: 6, coords: [[0, 0, 0]], removal: false, name, geometryKey: id });
  const v = (userId: string, proposalId: string, dir: 1 | -1, phase: number): TopVote => ({ userId, proposalId, dir, phase });

  it("lets a new bike lane on a downvoted road removal's strip onto the map, for its author at their turn", () => {
    // the removal's + is of turn 2, its two −s of turn 9; the bike lane is placed at turn 5 and its author looks at turn 6
    const props = [line("road-gone", 1, 2, true, "a", 8, "close it to cars"), line("lane", 2, 5, false, "eric", 2, "add bike lane")];
    const votes = [v("a", "road-gone", 1, 2), v("x", "road-gone", -1, 9), v("y", "road-gone", -1, 9), v("eric", "lane", 1, 5)];
    // a removal never competes with a path: both stand (the removal on ground nothing else holds)
    expect(chooseTopMap(props, votes, [], { viewerId: "eric", phase: 6 }).selected.sort()).toEqual(["lane", "road-gone"]);
    expect(chooseTopMap(props, votes, [], { viewerId: "someone", phase: 6 }).selected.sort()).toEqual(["lane", "road-gone"]);
    // and were removals to compete with paths again, the downvoted one would still yield
    const old = { removalsOnlyAmongThemselves: false };
    expect(chooseTopMap(props, votes, [], { viewerId: "eric", phase: 6, ...old }).selected).toEqual(["lane"]);
    expect(chooseTopMap(props, votes, [], { viewerId: "eric", phase: 6, ...old, downvotedBlock: true }).selected).toEqual(["road-gone"]); // the live bug
    // on the final tally the removal's −s all count: it scores −1 and only the lane shows
    expect(chooseTopMap(props, votes, [], { phases: "pool", phase: 9 }).selected).toEqual(["lane"]);
  });
  it("lets a new object onto a downvoted object's spot, though the turn counts the downvoted one's votes only up to it", () => {
    const props = [square("old", 1, 1, "add pergola"), square("new", 2, 5, "add lawn")];
    const votes = [v("a", "old", 1, 1), v("b", "old", 1, 1), v("x", "old", -1, 9), v("y", "old", -1, 9), v("z", "old", -1, 9), v("eric", "new", 1, 5)];
    expect(chooseTopMap(props, votes, [], { viewerId: "eric", phase: 6 }).selected).toEqual(["new"]);
    // stacked phases (the default without a viewer): the old one, placed in phase 1 on its two +s, no longer keeps the new one off
    expect(chooseTopMap(props, votes, []).selected).toEqual(["new"]);
    // the old rule, one option back: the downvoted one keeps it off
    expect(chooseTopMap(props, votes, [], { viewerId: "eric", phase: 6, downvotedBlock: true }).selected).toEqual(["old"]);
  });
  it("reads downvoted as below zero: one count per person, every turn; zero is not downvoted", () => {
    const props = [square("old", 1, 1, "add pergola"), square("new", 2, 5, "add lawn")];
    // + and − from two people: net zero, at the viewer's turn it still counts +1 and, being older, keeps its spot
    const even = [v("a", "old", 1, 1), v("x", "old", -1, 9), v("eric", "new", 1, 5)];
    expect(chooseTopMap(props, even, [], { viewerId: "eric", phase: 6 }).selected).toEqual(["old"]);
    // a person's two −s are one count: still zero
    const twice = [...even, v("x", "old", -1, 9)];
    expect(chooseTopMap(props, twice, [], { viewerId: "eric", phase: 6 }).selected).toEqual(["old"]);
  });
  it("still shows a downvoted proposal that keeps nothing off: it only yields, on free ground it stands as before", () => {
    const votes = [v("a", "old", 1, 1), v("x", "old", -1, 9), v("y", "old", -1, 9)];
    const alone = chooseTopMap([square("old", 1, 1, "add pergola")], votes, [], { viewerId: "eric", phase: 6 });
    expect(alone.selected).toEqual(["old"]);
    expect(alone.scores.old).toBe(1);
    // beside a new one it does not touch: both
    const apart = { ...square("new", 2, 5, "add lawn"), coords: [[40, 0, 0] as const], geometryKey: "new apart" };
    expect(chooseTopMap([square("old", 1, 1, "add pergola"), apart], [...votes, v("eric", "new", 1, 5)], [], { viewerId: "eric", phase: 6 }).selected.sort()).toEqual(["new", "old"]);
  });
});

it('ranks every sourced city component with its explicit implicit system support', async () => {
  const { default: area } = await import('../10-fetch-the-ground/areas/pere-marquette.json');
  const { submissionSchema } = await import('../40-vote-on-proposals/20-describe-a-submission');
  const { topMapSwitchesOf, areaOf } = await import('../20-show-the-ground/12-know-the-area');
  const { finalTurnOf } = await import('./25-find-the-final-turn');
  const rows = area.cityProposals.map(s => submissionSchema.parse({ ...s, authorId: 'system:ville-de-montreal', phase: 0,
    votes: [{ voterId: 'system:ville-de-montreal', dir: 1, phase: 0, systemSeed: { source: s.source } }] }));
  const input = topInputOf(rows, []);
  const top = chooseTopMap(input.proposals, input.votes, input.ghosts, { ...topMapSwitchesOf(areaOf('pere-marquette'), ''), viewerId: 'fresh-resident', phase: finalTurnOf(input.proposals, input.votes, input.ghosts) });
  expect(top.selected.sort()).toEqual(rows.map(s => s.id).sort());
  expect(rows.every(s => top.scores[s.id] === 1)).toBe(true);
});
