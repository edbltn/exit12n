// Step 2: who counts for what. eff(u, p | S, j) is u's counted direct vote on p, if any; else +1 if u has a counted
// ghost vote on p and either ghosts are `always` or another member of that ghost's joint is in S; else 0. A vote is
// counted for phase j when its phase is ≤ j (`upto`) or = j (`exact`). One count per user per proposal: several direct
// votes sum to their sign, several ghost votes (through any number of joints) are one +1, and a counted direct vote,
// either way, beats every ghost vote. score(p | S, j) = Σ over users of eff.
//
// The book is built once per run, in O(V + G): votes bucketed by proposal, then sorted by user within each.

import type { GhostRule, PhaseVotes, TopGhost, TopVote } from "./05-define-the-contract";

/** A user's counted ghost votes on one proposal: which joints they came through. Pending until one is switched on. */
export interface GhostEntry {
  owner: number;
  joints: number[];
}

/** A proposal's count at a phase before the selection is known: its direct total and its ghost entries. */
export interface Tally {
  direct: number;
  ghosts: GhostEntry[];
}

/** Rows grouped by proposal: proposal p's rows are from[p] up to from[p + 1], sorted by user. */
interface Buckets {
  from: Int32Array;
  user: string[];
  a: Int32Array; // dir for votes, joint index for ghosts
  phase: Int32Array;
}

const NOBODY: ArrayLike<number> = [];
const counted = (phase: number, j: number, mode: PhaseVotes) => (mode === "upto" ? phase <= j : phase === j);
const phaseOf = (ph: unknown) => (typeof ph === "number" && ph >= 0 ? Math.floor(ph) : 0);

export class VoteBook {
  readonly n: number;
  /** Joint index → its members' proposal indices (known ones only), ascending. */
  readonly jointMembers: number[][] = [];
  private direct: Buckets;
  private ghost: Buckets;
  private hasPlus: Uint8Array;
  /** Every phase a counted vote was cast in, plain or joint, ascending: the phases at which a count can change. */
  readonly phases: number[];
  /** The last phase any vote on p, plain or joint, was cast in (0: none): past it p's own votes change no more. */
  readonly lastPhase: Int32Array;

  /** ids: the proposals, in the order their indices follow. Votes on other ids are ignored. */
  constructor(readonly ids: readonly string[], votes: readonly TopVote[], ghosts: readonly TopGhost[], index?: ReadonlyMap<string, number>) {
    this.n = ids.length;
    if (!index) {
      const m = new Map<string, number>();
      ids.forEach((id, i) => m.set(id, i));
      index = m;
    }
    this.hasPlus = new Uint8Array(this.n);

    const nv = votes.length;
    const dP = new Int32Array(nv), dU: string[] = new Array(nv), dA = new Int32Array(nv), dPh = new Int32Array(nv);
    let nd = 0;
    // the feed's votes come grouped by proposal (topInputOf): one lookup per run of them
    let lastId: string | null = null;
    let lastP: number | undefined;
    for (let i = 0; i < nv; i++) {
      const v = votes[i]!;
      const p = v.proposalId === lastId ? lastP : (lastP = index.get((lastId = v.proposalId)));
      if (p === undefined || (v.dir !== 1 && v.dir !== -1)) continue;
      dP[nd] = p;
      dU[nd] = v.userId;
      dA[nd] = v.dir;
      dPh[nd++] = phaseOf(v.phase);
      if (v.dir === 1) this.hasPlus[p] = 1;
    }
    this.direct = bucket(this.n, nd, dP, dU, dA, dPh);

    // joints: ids interned in sorted order, so their indices do not depend on the input order
    const jointIndex = new Map<string, number>();
    for (const g of ghosts) jointIndex.set(g.jointId, 0);
    const jointIds = [...jointIndex.keys()].sort();
    jointIds.forEach((id, k) => jointIndex.set(id, k));
    const members: number[][] = jointIds.map(() => []);
    const lastMembers: (readonly string[] | null)[] = jointIds.map(() => null);
    const add = (k: number, q: number) => {
      if (!members[k]!.includes(q)) members[k]!.push(q);
    };
    const ng = ghosts.length;
    const gP = new Int32Array(ng), gU: string[] = new Array(ng), gA = new Int32Array(ng), gPh = new Int32Array(ng);
    let nk = 0;
    for (let i = 0; i < ng; i++) {
      const g = ghosts[i]!;
      const k = jointIndex.get(g.jointId)!;
      if (lastMembers[k] !== g.members) {
        lastMembers[k] = g.members;
        for (const m of g.members) {
          const q = index.get(m);
          if (q !== undefined) add(k, q);
        }
      }
      const p = index.get(g.proposalId);
      if (p === undefined) continue;
      add(k, p);
      gP[nk] = p;
      gU[nk] = g.userId;
      gA[nk] = k;
      gPh[nk++] = phaseOf(g.phase);
      this.hasPlus[p] = 1;
    }
    for (const s of members) this.jointMembers.push(s.sort((a, b) => a - b));
    this.ghost = bucket(this.n, nk, gP, gU, gA, gPh);
    const last = (this.lastPhase = new Int32Array(this.n));
    let top = 0;
    for (let i = 0; i < nd; i++) { const ph = dPh[i]!; if (ph > last[dP[i]!]!) last[dP[i]!] = ph; if (ph > top) top = ph; }
    for (let i = 0; i < nk; i++) { const ph = gPh[i]!; if (ph > last[gP[i]!]!) last[gP[i]!] = ph; if (ph > top) top = ph; }
    const seen = new Uint8Array(top + 1);
    for (let i = 0; i < nd; i++) seen[dPh[i]!] = 1;
    for (let i = 0; i < nk; i++) seen[gPh[i]!] = 1;
    this.phases = [];
    for (let ph = 1; ph <= top; ph++) if (seen[ph]) this.phases.push(ph);
  }

  /** Whether p has a joint vote at all: its count can then rise when another member of the joint is placed. */
  hasGhost(p: number): boolean { return this.ghost.from[p + 1]! > this.ghost.from[p]!; }

  /** Whether anyone is for p: its votes in every phase, joint votes counted, come to more than zero. */
  someoneIsFor(p: number): boolean {
    return this.hasPlus[p] === 1 && this.score(p, NOBODY, Infinity, "upto", "always").score > 0;
  }

  /** Whether p is downvoted (05, DOWNVOTED_PROPOSALS_BLOCK): its direct votes, every phase counted, one count per user
   *  (a user's votes sum to their sign), come to below zero. Joint votes are not counted. No allocation. */
  downvoted(p: number): boolean {
    const d = this.direct;
    const end = d.from[p + 1]!;
    let total = 0;
    for (let i = d.from[p]!; i < end;) {
      const u = d.user[i];
      let sum = 0;
      for (; i < end && d.user[i] === u; i++) sum += d.a[i]!;
      total += Math.sign(sum);
    }
    return total < 0;
  }

  /** p's direct total and its pending ghost entries at phase j. */
  tally(p: number, j: number, mode: PhaseVotes): Tally {
    const d = this.direct;
    const g = this.ghost;
    let total = 0;
    const ghosts: GhostEntry[] = [];
    // both buckets are sorted by user: walk them together
    let i = d.from[p]!;
    let k = g.from[p]!;
    const iEnd = d.from[p + 1]!, kEnd = g.from[p + 1]!;
    while (i < iEnd || k < kEnd) {
      const du = i < iEnd ? d.user[i]! : null, gu = k < kEnd ? g.user[k]! : null;
      const u = du === null ? gu! : gu === null || du < gu ? du : gu;
      let any = false;
      let sum = 0;
      for (; i < iEnd && d.user[i] === u; i++) {
        if (counted(d.phase[i]!, j, mode)) (any = true), (sum += d.a[i]!);
      }
      let joints: number[] | null = null;
      for (; k < kEnd && g.user[k] === u; k++) {
        if (!counted(g.phase[k]!, j, mode)) continue;
        if (!joints) joints = [];
        if (!joints.includes(g.a[k]!)) joints.push(g.a[k]!);
      }
      if (any) total += Math.sign(sum);
      else if (joints) ghosts.push({ owner: p, joints });
    }
    return { direct: total, ghosts };
  }

  /** p's count at phase j before this round places anything: its direct total plus the ghost votes already on under
   *  inS, with the ghost entries still pending pushed onto `pending` (owner p). Allocates only for pending entries. */
  count(p: number, j: number, mode: PhaseVotes, inS: ArrayLike<number>, rule: GhostRule, pending: GhostEntry[]): number {
    const d = this.direct;
    const g = this.ghost;
    let total = 0;
    let i = d.from[p]!;
    let k = g.from[p]!;
    const iEnd = d.from[p + 1]!, kEnd = g.from[p + 1]!;
    while (i < iEnd || k < kEnd) {
      const du = i < iEnd ? d.user[i]! : null, gu = k < kEnd ? g.user[k]! : null;
      const u = du === null ? gu! : gu === null || du < gu ? du : gu;
      let any = false;
      let sum = 0;
      for (; i < iEnd && d.user[i] === u; i++) {
        if (counted(d.phase[i]!, j, mode)) (any = true), (sum += d.a[i]!);
      }
      const k0 = k;
      let ghosted = false;
      let on = false;
      for (; k < kEnd && g.user[k] === u; k++) {
        if (any || !counted(g.phase[k]!, j, mode)) continue;
        ghosted = true;
        if (on) continue;
        if (rule === "always") on = true;
        else for (const m of this.jointMembers[g.a[k]!]!) if (m !== p && inS[m]) on = true;
      }
      if (any) total += Math.sign(sum);
      else if (on) total++;
      else if (ghosted) {
        const joints: number[] = [];
        for (let q = k0; q < k; q++) if (counted(g.phase[q]!, j, mode) && !joints.includes(g.a[q]!)) joints.push(g.a[q]!);
        pending.push({ owner: p, joints });
      }
    }
    return total;
  }

  /** Whether a ghost entry counts given the selection: always, or another member of one of its joints is selected. */
  isOn(e: GhostEntry, inS: ArrayLike<number>, rule: GhostRule): boolean {
    if (rule === "always") return true;
    for (const k of e.joints) for (const m of this.jointMembers[k]!) if (m !== e.owner && inS[m]) return true;
    return false;
  }

  /** score(p | S, j) and how much of it is inherited. Walks the same rows as tally, without allocating. */
  score(p: number, inS: ArrayLike<number>, j: number, mode: PhaseVotes, rule: GhostRule): { score: number; inherited: number } {
    const d = this.direct;
    const g = this.ghost;
    let score = 0;
    let inherited = 0;
    let i = d.from[p]!;
    let k = g.from[p]!;
    const iEnd = d.from[p + 1]!, kEnd = g.from[p + 1]!;
    while (i < iEnd || k < kEnd) {
      const du = i < iEnd ? d.user[i]! : null, gu = k < kEnd ? g.user[k]! : null;
      const u = du === null ? gu! : gu === null || du < gu ? du : gu;
      let any = false;
      let sum = 0;
      for (; i < iEnd && d.user[i] === u; i++) {
        if (counted(d.phase[i]!, j, mode)) (any = true), (sum += d.a[i]!);
      }
      let on = false;
      for (; k < kEnd && g.user[k] === u; k++) {
        if (on || any || !counted(g.phase[k]!, j, mode)) continue;
        if (rule === "always") on = true;
        else for (const m of this.jointMembers[g.a[k]!]!) if (m !== p && inS[m]) on = true;
      }
      if (any) score += Math.sign(sum);
      else if (on) (score++, inherited++);
    }
    return { score, inherited };
  }
}

/** Rows (proposal, user, a, phase) → per proposal, sorted by user: a counting sort, then insertion within each slice. */
function bucket(n: number, rows: number, P: Int32Array, U: string[], A: Int32Array, Ph: Int32Array): Buckets {
  const count = new Int32Array(n + 1);
  for (let r = 0; r < rows; r++) count[P[r]! + 1]!++;
  for (let p = 0; p < n; p++) count[p + 1]! += count[p]!;
  const user: string[] = new Array(rows), a = new Int32Array(rows), phase = new Int32Array(rows);
  const at = count.slice(0, n);
  for (let r = 0; r < rows; r++) {
    const p = P[r]!, u = U[r]!;
    const lo = count[p]!;
    let k = at[p]!++;
    while (k > lo && user[k - 1]! > u) {
      user[k] = user[k - 1]!;
      a[k] = a[k - 1]!;
      phase[k] = phase[k - 1]!;
      k--;
    }
    user[k] = u;
    a[k] = A[r]!;
    phase[k] = Ph[r]!;
  }
  return { from: count, user, a, phase };
}
