import { describe, expect, it } from "vitest";
import type { ResolvedOptions, TopGhost, TopVote } from "./05-define-the-contract";
import { DEFAULT_TOP_OPTIONS } from "./05-define-the-contract";
import { VoteBook } from "./20-count-the-votes";
import { chooseOnGraph } from "./30-place-the-proposals";
import { rng } from "./check-it-works/05-make-random-maps";

interface Case {
  n: number;
  ids: string[];
  conflicts: number[][];
  phaseOf: number[];
  votes: TopVote[];
  ghosts: TopGhost[];
}

/** A random case: few users and mostly + votes, so ties are common; some joints with ghost votes. */
function randomCase(seed: number, n: number, opts: { phases?: number; density?: number; joints?: number } = {}): Case {
  const r = rng(seed);
  const ids = Array.from({ length: n }, (_, i) => `p${String(i).padStart(3, "0")}`);
  const conflicts: number[][] = ids.map(() => []);
  const density = opts.density ?? 0.3;
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) if (r() < density) (conflicts[a]!.push(b), conflicts[b]!.push(a));
  const phases = opts.phases ?? 1;
  const phaseOf = ids.map(() => 1 + Math.floor(r() * phases));
  const users = Array.from({ length: 6 }, (_, i) => `u${i}`);
  const votes: TopVote[] = [];
  for (let p = 0; p < n; p++) {
    for (const u of users) {
      const x = r();
      if (x < 0.25) votes.push({ userId: u, proposalId: ids[p]!, dir: 1, phase: 1 + Math.floor(r() * phases) });
      else if (x < 0.3) votes.push({ userId: u, proposalId: ids[p]!, dir: -1, phase: 1 + Math.floor(r() * phases) });
    }
  }
  const ghosts: TopGhost[] = [];
  for (let k = 0; k < (opts.joints ?? 2); k++) {
    const members = ids.filter(() => r() < 0.3);
    if (members.length < 2) continue;
    for (const u of users) if (r() < 0.5) for (const m of members) ghosts.push({ userId: u, proposalId: m, jointId: `j${k}`, members, phase: 1 + Math.floor(r() * phases) });
  }
  return { n, ids, conflicts, phaseOf, votes, ghosts };
}

/** The definition, by brute force: scores recomputed from the raw votes, every tie branched, no split, no memo.
 *  Today's rules on top of the 11/19 spec (Eric, 11/21): a proposal at zero with linked support still pending stays
 *  eligible, and a branch is worth the votes its map shows: each placed proposal's count with all its linked support
 *  (what a selected proposal displays), so pending support counts in the search, not as a separate rule. */
function reference(c: Case, k: number, o: ResolvedOptions): Set<number> {
  const counted = (ph: number, j: number) => (o.phaseVotes === "upto" ? ph <= j : ph === j);
  const conflict = (a: number, b: number) => c.conflicts[a]!.includes(b);
  const score = (p: number, S: Set<number>, j: number, all = false): number => {
    const id = c.ids[p]!;
    const direct = new Map<string, number>();
    for (const v of c.votes) if (v.proposalId === id && counted(v.phase, j)) direct.set(v.userId, (direct.get(v.userId) ?? 0) + v.dir);
    let s = 0;
    for (const d of direct.values()) s += Math.sign(d);
    const ghosted = new Set<string>();
    for (const g of c.ghosts) {
      const on = all || o.ghosts === "always" || g.members.some((m) => m !== id && S.has(c.ids.indexOf(m)));
      if (on && g.proposalId === id && counted(g.phase, j) && !direct.has(g.userId)) ghosted.add(g.userId);
    }
    return s + ghosted.size;
  };
  const place = (S0: Set<number>, C: number[], j: number): Set<number> => {
    const R0 = C.filter((p) => ![...S0].some((s) => conflict(p, s)));
    type Out = { S: Set<number>; added: number[] };
    const run = (S: Set<number>, R: number[], added: number[]): Out => {
      for (;;) {
        if (!R.length) return { S, added };
        const sc = R.map((p) => score(p, S, j));
        const top = Math.max(...sc);
        if (top < 0) return { S, added };
        const pending = (p: number) => score(p, S, j, true) - score(p, S, j);
        const T = R.filter((p, i) => sc[i] === top && (top > 0 || pending(p) > 0));
        if (!T.length) return { S, added };
        const lonely = T.filter((t) => !T.some((u) => u !== t && conflict(t, u)));
        let pick: number | null = null;
        if (T.length === 1) pick = T[0]!;
        else if (lonely.length === T.length) pick = T[0]!;
        else if (lonely.length) pick = lonely[0]!;
        if (pick !== null) {
          const p = pick;
          S = new Set(S).add(p);
          added = [...added, p];
          R = R.filter((q) => q !== p && !conflict(p, q));
          continue;
        }
        let best: Out | null = null;
        let bestV = -Infinity;
        for (const t of T) {
          const out = run(new Set(S).add(t), R.filter((q) => q !== t && !conflict(t, q)), [...added, t]);
          const v = out.added.reduce((s, p) => s + score(p, out.S, j, true), 0);
          if (v > bestV || (v === bestV && out.added.length > best!.added.length)) (best = out), (bestV = v);
        }
        return best!;
      }
    };
    return run(new Set(S0), R0, []).S;
  };
  const all = c.ids.map((_, i) => i).sort((a, b) => a - b);
  if (o.phases === "pool") return place(new Set(), all.filter((p) => c.phaseOf[p]! <= k), k);
  let S = new Set<number>();
  // each phase on top of the last: the phase's own proposals, and the earlier ones not on the map yet (nobody was for
  // them then; someone may be now), weighed with the votes of this phase
  for (let j = 1; j <= k; j++) { const on = S; S = place(S, all.filter((p) => c.phaseOf[p]! <= j && !on.has(p)), j); }
  return S;
}

const run = (c: Case, k: number, o: Partial<ResolvedOptions> = {}) => {
  const opts = { ...DEFAULT_TOP_OPTIONS, ...o };
  return chooseOnGraph(c.conflicts, new VoteBook(c.ids, c.votes, c.ghosts), c.phaseOf, k, opts);
};
const sorted = (s: Iterable<number>) => [...s].sort((a, b) => a - b);

describe("placing on a conflict graph", () => {
  it("equals the exhaustive search for N ≤ 10, under every switch", () => {
    let branched = 0;
    for (let seed = 1; seed <= 300; seed++) {
      const n = 3 + (seed % 8);
      const c = randomCase(seed, n, { phases: 1 + (seed % 3) });
      const k = Math.max(...c.phaseOf);
      for (const phaseVotes of ["upto", "exact"] as const)
        for (const ghosts of ["after", "always"] as const)
          for (const phases of ["stack", "pool"] as const) {
            const o = { ...DEFAULT_TOP_OPTIONS, phaseVotes, ghosts, phases };
            const got = run(c, k, o);
            expect(got.approximate).toBe(false);
            branched += got.branchPoints;
            expect(sorted(got.selected), `seed ${seed} ${phaseVotes} ${ghosts} ${phases}`).toEqual(sorted(reference(c, k, o)));
          }
    }
    expect(branched).toBeGreaterThan(100); // the cases really do tie
  });

  it("equals the exhaustive search on tie-heavy cases with many joints", () => {
    // one + per proposal from its own author, so nearly everything ties; joints so placed members gain ghost votes
    for (let seed = 5000; seed < 7000; seed++) {
      const c = randomCase(seed, 5 + (seed % 6), { density: 0.45, joints: 4 });
      c.votes = c.ids.map((id, i) => ({ userId: `a${i}`, proposalId: id, dir: 1 as const, phase: 1 }));
      c.phaseOf = c.ids.map(() => 1);
      c.ghosts = c.ghosts.map((g) => ({ ...g, phase: 1 }));
      const o = DEFAULT_TOP_OPTIONS;
      expect(sorted(run(c, 1, o).selected), `seed ${seed}`).toEqual(sorted(reference(c, 1, o)));
    }
  });

  const named = (ids: string[], conflicts: number[][], votes: [string, string][], ghosts: TopGhost[] = []): Case => ({
    n: ids.length, ids, conflicts, phaseOf: ids.map(() => 1), ghosts,
    votes: votes.map(([userId, proposalId]) => ({ userId, proposalId, dir: 1 as const, phase: 1 })),
  });

  it("searches a tie through its cascade: placing A lifts B over C's score, and B leaves room for D", () => {
    // X and A tie (3) and conflict. C (2) conflicts with B and D; g voted for {A, B} together, on B only, so B is 1
    // until A is in. Branch X: C goes in and shuts out B and D, 5 votes. Branch A: B rises to 2 and ties with C; B's
    // branch lets D in too: A 3 + B 2 + D 1 = 6. The earlier X loses to A.
    const c = named(["X", "A", "C", "B", "D"], [[1], [0], [3, 4], [2], [2]],
      [["u1", "X"], ["u2", "X"], ["u9", "X"], ["u3", "A"], ["u4", "A"], ["u10", "A"], ["u5", "C"], ["u6", "C"], ["u7", "B"], ["u8", "D"]],
      [{ userId: "g", proposalId: "B", jointId: "j", members: ["A", "B"], phase: 1 }]);
    expect(sorted(reference(c, 1, DEFAULT_TOP_OPTIONS))).toEqual([1, 3, 4]);
    expect(sorted(run(c, 1).selected)).toEqual([1, 3, 4]);
    expect(run(c, 1).branchPoints).toBeGreaterThanOrEqual(2);
  });

  it("takes pending linked support into the tie: a conflicting tie goes to the one whose map shows more votes", () => {
    // P and Q tie on cast votes (2) and conflict; g's vote on P is linked with Z, which Y (3) shuts out, so it never
    // switches on in the ranking. Placed, P shows 3 (2 + g's linked vote), Q 2: the map with P shows more.
    const c = named(["Q", "P", "Y", "Z"], [[1], [0], [3], [2]],
      [["u1", "Q"], ["u2", "Q"], ["u3", "P"], ["u4", "P"], ["u5", "Y"], ["u6", "Y"], ["u7", "Y"], ["u8", "Z"]],
      [{ userId: "g", proposalId: "P", jointId: "j", members: ["P", "Z"], phase: 1 }, { userId: "g", proposalId: "Z", jointId: "j", members: ["P", "Z"], phase: 1 }]);
    expect(sorted(run(c, 1).selected)).toEqual([1, 2]);
    expect(sorted(reference(c, 1, DEFAULT_TOP_OPTIONS))).toEqual([1, 2]);
  });

  it("weighs pending support against the rest of the map, not before it: more votes placed elsewhere win the tie", () => {
    // P (2, and 1 linked vote pending) and Q (2) tie and conflict; P also shuts out R and S (1 each). Branch P shows
    // 3 votes, branch Q shows 2 + 1 + 1 = 4. The 13:00 rule (pending support first) would have taken P.
    const c = named(["P", "Q", "R", "S", "Z", "Y"], [[1, 2, 3], [0], [0], [0], [5], [4]],
      [["u1", "P"], ["u2", "P"], ["u3", "Q"], ["u4", "Q"], ["u5", "R"], ["u6", "S"], ["u7", "Y"], ["u8", "Y"], ["u9", "Y"]],
      [{ userId: "g", proposalId: "P", jointId: "j", members: ["P", "Z"], phase: 1 }, { userId: "g", proposalId: "Z", jointId: "j", members: ["P", "Z"], phase: 1 }]);
    expect(sorted(run(c, 1).selected)).toEqual([1, 2, 3, 5]);
    expect(sorted(reference(c, 1, DEFAULT_TOP_OPTIONS))).toEqual([1, 2, 3, 5]);
  });

  it("never lets pending support beat cast votes: it only weighs inside a tie", () => {
    // X (2 cast) against Y (1 cast and 3 linked votes pending, their partner shut out): X has the higher score
    const c = named(["X", "Y", "W", "Z"], [[1], [0], [3], [2]],
      [["u1", "X"], ["u2", "X"], ["u3", "Y"], ["u4", "W"], ["u5", "W"]],
      ["g1", "g2", "g3"].flatMap((userId) => ["Y", "Z"].map((proposalId) => ({ userId, proposalId, jointId: "j", members: ["Y", "Z"], phase: 1 }))));
    expect(sorted(run(c, 1).selected)).toEqual([0, 2]);
  });

  it("keeps a zero-vote proposal with pending linked support eligible, and leaves an unsupported one out", () => {
    // A and B have no cast votes; h's vote is linked on {A, C}; C (1) conflicts with D (2), so C is out and h's vote
    // on A never switches on. A still goes in (its map shows h's vote); B, with nothing, does not.
    const c = named(["A", "B", "C", "D"], [[], [], [3], [2]], [["u1", "C"], ["u2", "D"], ["u3", "D"]],
      [{ userId: "h", proposalId: "A", jointId: "j", members: ["A", "C"], phase: 1 }, { userId: "h", proposalId: "C", jointId: "j", members: ["A", "C"], phase: 1 }]);
    expect(sorted(run(c, 1).selected)).toEqual([0, 3]);
    expect(sorted(reference(c, 1, DEFAULT_TOP_OPTIONS))).toEqual([0, 3]);
  });

  it("equals the exhaustive search on parts big enough for the score buckets (24 members and more)", () => {
    let big = 0;
    for (let seed = 9000; seed < 9060; seed++) {
      const c = randomCase(seed, 26 + (seed % 20), { density: 0.07, joints: 3 });
      for (const ghosts of ["after", "always"] as const) {
        const o = { ...DEFAULT_TOP_OPTIONS, ghosts, phases: "pool" as const };
        const got = run(c, 1, o);
        big += got.branchPoints;
        expect(sorted(got.selected), `seed ${seed} ${ghosts}`).toEqual(sorted(reference(c, 1, o)));
        expect(sorted(run(c, 1, { ...o, split: false }).selected), `seed ${seed} ${ghosts} unsplit`).toEqual(sorted(got.selected));
      }
    }
    expect(big).toBeGreaterThan(20);
  });

  it("gives the same answer split into unlinked parts as unsplit", () => {
    for (let seed = 1000; seed < 1150; seed++) {
      const c = randomCase(seed, 14 + (seed % 10), { density: 0.08, joints: seed % 3 });
      for (const ghosts of ["after", "always"] as const) {
        const a = run(c, 1, { ghosts, split: true });
        const b = run(c, 1, { ghosts, split: false });
        expect(sorted(a.selected), `seed ${seed}`).toEqual(sorted(b.selected));
      }
    }
  });

  it("splits for real: unlinked parts never branch together", () => {
    // two separate pairs, each a tie that conflicts: split, each pair branches once; unsplit, the four tie at once
    const c: Case = { n: 4, ids: ["a", "b", "c", "d"], conflicts: [[1], [0], [3], [2]], phaseOf: [1, 1, 1, 1], ghosts: [],
      votes: ["a", "b", "c", "d"].map((id) => ({ userId: "u", proposalId: id, dir: 1 as const, phase: 1 })) };
    expect(run(c, 1).branchPoints).toBe(2);
    expect(sorted(run(c, 1).selected)).toEqual([0, 2]);
    expect(sorted(run(c, 1, { split: false }).selected)).toEqual([0, 2]);
  });

  it("falls back past the budget, says so, and is deterministic", () => {
    // a 12 × 12 grid of tied proposals, each conflicting with its four neighbours: far more states than the budget
    const side = 12;
    const n = side * side;
    const conflicts: number[][] = Array.from({ length: n }, (_, i) => {
      const x = i % side, y = Math.floor(i / side), out: number[] = [];
      if (x > 0) out.push(i - 1);
      if (x < side - 1) out.push(i + 1);
      if (y > 0) out.push(i - side);
      if (y < side - 1) out.push(i + side);
      return out;
    });
    const ids = Array.from({ length: n }, (_, i) => `g${String(i).padStart(3, "0")}`);
    const c: Case = { n, ids, conflicts, phaseOf: ids.map(() => 1), ghosts: [], votes: ids.map((id) => ({ userId: "u", proposalId: id, dir: 1 as const, phase: 1 })) };
    const t0 = performance.now();
    const a = run(c, 1);
    const ms = performance.now() - t0;
    const b = run(c, 1);
    expect(a.approximate).toBe(true);
    expect(a.selected).toEqual(b.selected);
    expect(ms).toBeLessThan(2000);
    // still a valid top map: nothing selected conflicts, and everything left out conflicts with something selected
    const on = new Set(a.selected);
    for (const p of a.selected) for (const q of conflicts[p]!) expect(on.has(q)).toBe(false);
    for (let p = 0; p < n; p++) if (!on.has(p)) expect(conflicts[p]!.some((q) => on.has(q))).toBe(true);
    // a tiny budget too
    const tiny = run(c, 1, { budget: 3 });
    expect(tiny.approximate).toBe(true);
    expect(run(c, 1, { budget: 3 }).selected).toEqual(tiny.selected);
  });
});
