// Place greedily by cast votes; conflicting ties prefer pending linked votes, then a visitor/phase draw.
import type { ResolvedOptions } from "./05-define-the-contract";
import type { GhostEntry, VoteBook } from "./20-count-the-votes";

export interface Placement {
  /** Indices, in the order placed. */
  selected: number[];
  approximate: boolean;
  branchPoints: number;
}

interface Run {
  conflicts: readonly (readonly number[])[];
  book: VoteBook;
  opts: ResolvedOptions;
  branchPoints: number;
  approximate: boolean;
}

/** The top map on an abstract conflict graph: conflicts[i] lists what i conflicts with (both ways). */
export function chooseOnGraph(
  conflicts: readonly (readonly number[])[],
  book: VoteBook,
  phaseOf: readonly number[],
  k: number,
  opts: ResolvedOptions,
): Placement {
  const run: Run = { conflicts, book, opts, branchPoints: 0, approximate: false };
  const inS = new Uint8Array(conflicts.length);
  const selected: number[] = [];
  const all = phaseOf.map((_, i) => i);
  if (opts.phases === "pool") selected.push(...place(run, inS, all.filter((p) => phaseOf[p]! <= k), k));
  else {
    // Each phase on top of the last. A phase weighs its own proposals and the earlier ones not on the map yet: nobody
    // was for them then, and someone may be now (a + taken back and cast again later carries the later phase, and its
    // proposal was on no phase's map: the shepherd, 2026-11-20). What an earlier phase placed stays, so an earlier
    // proposal shut out by one of those is never weighed again. A phase is a step when a proposal is of it or a vote
    // was cast in it; in any other nothing can change.
    const byPhase = new Map<number, number[]>();
    for (const p of all) if (phaseOf[p]! <= k) (byPhase.get(phaseOf[p]!) ?? byPhase.set(phaseOf[p]!, []).get(phaseOf[p]!)!).push(p);
    const steps = new Set(byPhase.keys());
    for (const j of book.phases) if (j <= k) steps.add(j);
    /** The earlier phases' proposals still off the map, free of everything on it, and whose count can still change: a
     *  vote on it is of a later phase, or it has a joint vote that a member placed later may switch on. (One with
     *  neither stands at a count of zero or less for good, so leaving it out changes nothing.) Ascending. */
    let left: number[] = [];
    for (const j of [...steps].sort((a, b) => a - b)) {
      const own = byPhase.get(j) ?? EMPTY;
      const C = left.length ? merged(left, own) : own;
      selected.push(...place(run, inS, C, j));
      left = [];
      for (const p of C) {
        if (inS[p] || !(book.lastPhase[p]! > j || book.hasGhost(p))) continue;
        let free = true;
        for (const q of conflicts[p]!) if (inS[q]) { free = false; break; }
        if (free) left.push(p);
      }
    }
  }
  return { selected, approximate: run.approximate, branchPoints: run.branchPoints };
}

const EMPTY: readonly number[] = [];
/** Two ascending lists with nothing in common, as one. */
function merged(a: readonly number[], b: readonly number[]): number[] {
  const out: number[] = new Array(a.length + b.length);
  let i = 0, j = 0, n = 0;
  while (i < a.length && j < b.length) out[n++] = a[i]! < b[j]! ? a[i++]! : b[j++]!;
  while (i < a.length) out[n++] = a[i++]!;
  while (j < b.length) out[n++] = b[j++]!;
  return out;
}
/** Place(S, C, j): adds to inS and answers what it added, in order. C ascending. */
function place(run: Run, inS: Uint8Array, C: readonly number[], j: number): number[] {
  const { conflicts, book, opts } = run;
  const R: number[] = [];
  for (const p of C) {
    let free = true;
    for (const q of conflicts[p]!) if (inS[q]) (free = false);
    if (free) R.push(p);
  }
  if (!R.length) return [];
  const inR = new Int32Array(inS.length).fill(-1);
  for (let i = 0; i < R.length; i++) inR[R[i]!] = i;

  // the counts before anything here is placed: direct totals with the ghost votes already on, and the pending ones
  const base = new Int32Array(R.length);
  const pending: GhostEntry[] = [];
  const conditional = new Int32Array(R.length);
  /** Each pending entry's owner, as an index into R. */
  const pendingOwner: number[] = [];
  for (let i = 0; i < R.length; i++) {
    const before = pending.length;
    base[i] = book.count(R[i]!, j, opts.phaseVotes, inS, opts.ghosts, pending);
    conditional[i] = pending.length - before;
    for (let e = before; e < pending.length; e++) pendingOwner.push(i);
  }

  // what placing each candidate switches on (the pending entries whose joints hold it), and the parts
  const triggers: (number[] | undefined)[] = new Array(R.length);
  const parent = new Int32Array(R.length);
  for (let i = 0; i < R.length; i++) parent[i] = i;
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!;
    return i;
  };
  const union = (a: number, b: number) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb);
  };
  pending.forEach((e, ei) => {
    const owner = pendingOwner[ei]!;
    for (const k of e.joints) {
      for (const m of book.jointMembers[k]!) {
        const mi = inR[m]!;
        if (mi < 0 || m === e.owner) continue;
        const t = triggers[mi] ?? (triggers[mi] = []);
        if (t.includes(ei)) continue;
        t.push(ei);
        union(mi, owner);
      }
    }
  });
  const local: (readonly number[])[] = new Array(R.length);
  for (let i = 0; i < R.length; i++) {
    let out: number[] | null = null;
    for (const q of conflicts[R[i]!]!) {
      const qi = inR[q]!;
      if (qi >= 0) (out ??= []).push(qi), union(i, qi);
    }
    local[i] = out ?? EMPTY;
  }

  // the parts, each ascending, taken in the order of their first member (the root: union keeps the smallest);
  // unsplit, all of R is one part
  const added: number[] = [];
  const take = (i: number) => {
    inS[R[i]!] = 1;
    added.push(R[i]!);
  };
  if (!opts.split) {
    for (const i of solvePart(run, R.map((_, i) => i), local, base, pendingOwner, triggers, conditional, R, j)) take(i);
    return added;
  }
  const size = new Int32Array(R.length);
  for (let i = 0; i < R.length; i++) size[find(i)]!++;
  const lists = new Map<number, number[]>();
  for (let i = 0; i < R.length; i++) {
    const r = parent[i]!;
    if (size[r]! > 1) {
      const l = lists.get(r);
      if (l) l.push(i);
      else lists.set(r, [i]);
    }
  }
  for (let i = 0; i < R.length; i++) {
    if (parent[i] !== i) continue;
    // a part of one: placed when anyone is for it, nothing to weigh
    if (size[i] === 1) {
      if (base[i]! > 0 || (base[i] === 0 && conditional[i]! > 0)) take(i);
      continue;
    }
    const list = lists.get(i)!;
    for (const x of solvePart(run, list, local, base, pendingOwner, triggers, conditional, R, j)) take(x);
  }
  return added;
}

/** An avalanche hash prevents adjacent ids or similar visitor seeds from favouring one candidate. */
export function drawRank(seed: string, phase: number, id: string): number {
  let h = 2166136261;
  const key = `${seed.length}:${seed}|${phase}|${id}`;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35); return (h ^ (h >>> 16)) >>> 0;
}

/** One independent part, with incremental cascades and one pending count per person/proposal. */
function solvePart(
  run: Run, members: number[], rConf: readonly (readonly number[])[], rBase: Int32Array,
  pendingOwner: readonly number[], triggers: readonly (number[] | undefined)[],
  conditional: Int32Array, R: readonly number[], phase: number,
): number[] {
  const alive = new Uint8Array(R.length);
  for (const i of members) alive[i] = 1;
  let remaining = members.length;
  const buckets = new Map<number, number[]>();
  let top = -Infinity;
  const addScore = (i: number) => {
    const score = rBase[i]!;
    if (score < 0 || (score === 0 && conditional[i] === 0)) return;
    let bucket = buckets.get(score);
    if (!bucket) buckets.set(score, bucket = []);
    let lo = 0, hi = bucket.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (bucket[mid]! < i) lo = mid + 1; else hi = mid; }
    bucket.splice(lo, 0, i);
    if (score > top) top = score;
  };
  for (const i of members) addScore(i);
  const remove = (i: number) => {
    if (!alive[i]) return;
    alive[i] = 0; remaining--;
  };
  const on = new Uint8Array(pendingOwner.length);
  const inTie = new Int32Array(R.length);
  let round = 0;
  const tied: number[] = [];
  const added: number[] = [];
  const rank = new Map<number, number>();
  const draw = (i: number) => {
    let r = rank.get(i);
    if (r === undefined) rank.set(i, r = drawRank(run.opts.seed, phase, run.book.ids[R[i]!]!));
    return r;
  };
  while (remaining) {
    if (top < 0) break;
    tied.length = 0;
    for (const i of buckets.get(top) ?? EMPTY) if (alive[i] && rBase[i] === top) tied.push(i);
    if (!tied.length) { top--; continue; }
    let pick = tied[0]!;
    if (tied.length > 1) {
      round++;
      for (const i of tied) inTie[i] = round;
      let lonely: number | undefined;
      for (const i of tied) {
        let conflict = false;
        for (const q of rConf[i]!) if (inTie[q] === round) { conflict = true; break; }
        if (!conflict) { lonely = i; break; }
      }
      if (lonely !== undefined) pick = lonely;
      else {
        run.branchPoints++;
        for (const i of tied) {
          if (conditional[i]! > conditional[pick]! ||
              (conditional[i] === conditional[pick] && (draw(i) < draw(pick) ||
                (draw(i) === draw(pick) && run.book.ids[R[i]!]! < run.book.ids[R[pick]!]!)))) pick = i;
        }
      }
    }
    remove(pick);
    for (const q of rConf[pick]!) remove(q);
    added.push(pick);
    for (const e of triggers[pick] ?? EMPTY) if (!on[e]) {
      on[e] = 1;
      const owner = pendingOwner[e]!;
      rBase[owner]!++; conditional[owner]!--;
      if (alive[owner]) addScore(owner);
    }
  }
  return added;
}
