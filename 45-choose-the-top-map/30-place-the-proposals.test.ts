import { describe, expect, it } from "vitest";
import type { ResolvedOptions, TopGhost, TopVote } from "./05-define-the-contract";
import { DEFAULT_TOP_OPTIONS } from "./05-define-the-contract";
import { VoteBook } from "./20-count-the-votes";
import { chooseOnGraph, drawRank } from "./30-place-the-proposals";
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

/** Independent reference: recompute raw votes and pending support at every step, without incremental caches. */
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
        T.sort((a, b) => pending(b) - pending(a) || drawRank(o.seed, j, c.ids[a]!) - drawRank(o.seed, j, c.ids[b]!) || c.ids[a]!.localeCompare(c.ids[b]!));
        const p = T[0]!;
        S = new Set(S).add(p);
        added = [...added, p];
        R = R.filter(q => q !== p && !conflict(p, q));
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
  it("equals the raw-vote reference for N ≤ 10, under every switch", () => {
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

  it("equals the raw-vote reference on tie-heavy cases with many joints", () => {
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

  it("prefers conditional support without looking ahead to a later partner", () => {
    // X and A tie (2) and conflict; C and B tie (1) and conflict. g voted for {A, B} together, on A only. Branch X: A is
    // out, C and B are equal, C (earlier) wins: 3 votes. Branch A: placing B lifts A to 3, so B wins: 4 votes. The tie
    // between C and B looks the same in both branches unless A's state is part of what is remembered.
    const ids = ["X", "A", "C", "B"];
    const c: Case = {
      n: 4, ids, conflicts: [[1], [0], [3], [2]], phaseOf: [1, 1, 1, 1],
      votes: [["u1", "X"], ["u2", "X"], ["u3", "A"], ["u4", "A"], ["u5", "C"], ["u6", "B"]].map(([userId, proposalId]) => ({ userId: userId!, proposalId: proposalId!, dir: 1 as const, phase: 1 })),
      ghosts: [{ userId: "g", proposalId: "A", jointId: "j", members: ["A", "B"], phase: 1 }],
    };
    expect(run(c, 1).selected).toContain(1);
    expect(sorted(run(c, 1).selected)).toEqual(sorted(reference(c, 1, DEFAULT_TOP_OPTIONS)));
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
    expect(run(c, 1).selected).toHaveLength(2);
    expect(sorted(run(c, 1, { split: false }).selected)).toEqual(sorted(run(c, 1).selected));
  });

  it("needs no DFS budget on a dense grid and stays deterministic", () => {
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
    expect(a.approximate).toBe(false);
    expect(a.selected).toEqual(b.selected);
    expect(ms).toBeLessThan(2000);
    // still a valid top map: nothing selected conflicts, and everything left out conflicts with something selected
    const on = new Set(a.selected);
    for (const p of a.selected) for (const q of conflicts[p]!) expect(on.has(q)).toBe(false);
    for (let p = 0; p < n; p++) if (!on.has(p)) expect(conflicts[p]!.some((q) => on.has(q))).toBe(true);
    // a tiny budget too
    const tiny = run(c, 1, { budget: 3 });
    expect(tiny.approximate).toBe(false);
    expect(run(c, 1, { budget: 3 }).selected).toEqual(tiny.selected);
  });
});
