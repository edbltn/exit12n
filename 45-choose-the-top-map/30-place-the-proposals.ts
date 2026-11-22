// Step 3: place the proposals, phase by phase (plan section 5, Place(S, C, j)). Stacked, phase j's candidates C are its
// own proposals and the earlier ones still off the map that nothing on it shuts out.
//
// 1. R = the candidates that conflict with nothing already selected.
// 2. Split R into the parts of its conflict graph that no joint links, and solve each alone (exact: neither scores nor
//    validity cross an unlinked part).
// 3. T = the eligible candidates with the highest score; stop when none is eligible. Eligible: a score above zero, or
//    zero with linked (joint) support still pending (Eric, 11/21: a linked proposal can sit at 0 until a partner wins).
// 4. One in T, or none of T conflicting: place the first by order. Some of T conflicting with none of T: place the
//    first of those. Then back to 3.
// 5. Every member of T conflicts with another: branch on each, in order. Keep the branch with the most votes placed,
//    then the most proposals, then the earlier one. Votes placed: what the map then shows for each proposal this Place
//    added, its count with all its linked support (a selected proposal displays every linked vote it holds, Eric
//    11/21 13:00), so the cascades decide what gets placed and the pending support of what is placed is in the sum. This
//    is where "prefer pending linked support" lives now (Eric, 11/21 16:53: the DFS again, not the visitor draw).
// Placing p removes it and its conflicts from R and switches on, for every joint holding p, the other members' ghost
// votes (under `after`). A tie is weighed only over its region (what a conflict or a pending joint vote still connects
// to it), and the state inside a Place is a function of what it has placed, so the search memoises on that set as the
// region sees it: its members, their scores and their switches. It expands at most `budget` branch points per run;
// past that every open branch point takes the member with the fewest conflicts left in R (then order) and the result
// is flagged approximate.
//
// Proposals are indices in canonical order (createdAt, then id), so "by order" is "lowest index". Nothing about the
// visitor enters: the same proposals, votes and turn give every visitor the same map.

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
  nodes: number;
  /** Members scanned by the tie search (its scans, regions and copies): the second half of the budget. */
  work: number;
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
  /** Proposals that yield (downvoted, 05's DOWNVOTED_PROPOSALS_BLOCK off): left out of the choice, then placed last, at
   *  the phase shown, wherever nothing placed shuts them out. */
  last?: Uint8Array | null,
): Placement {
  const run: Run = { conflicts, book, opts, nodes: 0, work: 0, branchPoints: 0, approximate: false };
  const inS = new Uint8Array(conflicts.length);
  const selected: number[] = [];
  const all = phaseOf.map((_, i) => i).filter((i) => !last?.[i]);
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
  if (last) selected.push(...place(run, inS, phaseOf.map((_, i) => i).filter((i) => last[i] && phaseOf[i]! <= k), k));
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
/** Members the tie search may scan per budgeted branch point. A branch point over a big region costs far more than one
 *  over a pair, so the budget caps the work as well as the count: past either, the fallback, flagged approximate. */
const WORK_PER_NODE = 200;
/** A part, or a tie's region, this large gets the score buckets rather than a scan per step. */
const QUEUE_FROM = 24;
const spent = (run: Run) => run.nodes >= run.opts.budget || run.work >= run.opts.budget * WORK_PER_NODE;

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
  /** How many of each candidate's linked votes are still pending: placed, it shows base + these. */
  const conditional = new Int32Array(R.length);
  /** Each pending entry's owner, as an index into R. */
  const pendingOwner: number[] = [];
  for (let i = 0; i < R.length; i++) {
    const before = pending.length;
    base[i] = book.count(R[i]!, j, opts.phaseVotes, inS, opts.ghosts, pending);
    conditional[i] = pending.length - before;
    for (let e = before; e < pending.length; e++) pendingOwner.push(i);
  }
  const eligible = (i: number) => base[i]! > 0 || (base[i] === 0 && conditional[i]! > 0);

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
  const scratch: Scratch = { toLocal: new Int32Array(R.length), entryIds: new Int32Array(pending.length).fill(-1) };
  const take = (i: number) => {
    inS[R[i]!] = 1;
    added.push(R[i]!);
  };
  if (!opts.split) {
    for (const i of solvePart(run, R.map((_, i) => i), local, base, conditional, pendingOwner, triggers, scratch)) take(i);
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
    // a part of one: placed when it is eligible, nothing to weigh
    if (size[i] === 1) {
      if (eligible(i)) take(i);
      continue;
    }
    const list = lists.get(i)!;
    if (list.length === 2 && !triggers[list[0]!] && !triggers[list[1]!]) {
      // a conflicting pair and no joint between them: the higher score; on a tie, a branch point whose two branches
      // each place one proposal, so the one showing more votes (its pending linked support) wins, then the earlier
      // (what solvePart decides, without its machinery)
      const a = list[0]!, b = list[1]!;
      if (!eligible(a) || !eligible(b)) {
        if (eligible(a)) take(a);
        else if (eligible(b)) take(b);
        continue;
      }
      if (base[a] !== base[b]) {
        take(base[a]! > base[b]! ? a : b);
        continue;
      }
      // past the budget the fallback takes the earlier (each has one conflict): flagged when that is not the answer
      if (!spent(run)) (run.nodes++, run.branchPoints++, take(conditional[b]! > conditional[a]! ? b : a));
      else {
        if (conditional[b]! > conditional[a]!) run.approximate = true;
        take(a);
      }
      continue;
    }
    for (const x of solvePart(run, list, local, base, conditional, pendingOwner, triggers, scratch)) take(x);
  }
  return added;
}

/** Per Place, reused by its parts: R-index → part-local index, and pending entry → part-local entry (-1: none). */
interface Scratch {
  toLocal: Int32Array;
  entryIds: Int32Array;
}

interface State {
  placed: Uint8Array;
  alive: Uint8Array;
  score: Int32Array;
  on: Uint8Array;
}

interface Outcome {
  value: number;
  count: number;
  /** Placed from the branch point on, in order (part-local indices). */
  adds: number[];
}

/** One part of R: greedy with cascades, branching on ties. Answers R-indices in the order placed. */
function solvePart(
  run: Run,
  members: number[],
  rConf: readonly (readonly number[])[],
  rBase: Int32Array,
  rConditional: Int32Array,
  pendingOwner: readonly number[],
  rTriggers: readonly (number[] | undefined)[],
  scratch: Scratch,
): number[] {
  const m = members.length;
  const { toLocal, entryIds } = scratch;
  for (let i = 0; i < m; i++) toLocal[members[i]!] = i;
  const conf: number[][] = new Array(m);
  for (let i = 0; i < m; i++) {
    const rc = rConf[members[i]!]!;
    const c: number[] = new Array(rc.length);
    for (let k = 0; k < rc.length; k++) c[k] = toLocal[rc[k]!]!;
    conf[i] = c;
  }
  // the part's pending entries, renumbered, and each one's owner (in this part: it was united with its triggers);
  // entryIds is -1 everywhere between parts
  const owner: number[] = [];
  const seen: number[] = [];
  const triggers: number[][] = new Array(m);
  for (let i = 0; i < m; i++) {
    const rt = rTriggers[members[i]!];
    if (!rt) { triggers[i] = EMPTY as number[]; continue; }
    const t: number[] = new Array(rt.length);
    for (let k = 0; k < rt.length; k++) {
      const ei = rt[k]!;
      let e = entryIds[ei]!;
      if (e < 0) (entryIds[ei] = e = owner.length), owner.push(toLocal[pendingOwner[ei]!]!), seen.push(ei);
      t[k] = e;
    }
    triggers[i] = t;
  }
  for (const ei of seen) entryIds[ei] = -1;
  // links: who can raise whose score while an entry is still off, both ways, as [member, entry] pairs, for the regions
  // (made at the first tie: most parts never have one)
  let links: number[][] | null = null;
  const linksOf = (): number[][] => {
    if (links) return links;
    const l: number[][] = members.map(() => []);
    triggers.forEach((es, x) => {
      for (const e of es) {
        const o = owner[e]!;
        l[x]!.push(o, e);
        l[o]!.push(x, e);
      }
    });
    return (links = l);
  };

  // placed, a member shows its count with all its linked support; still pending at a score s, it has this many
  const shows = Int32Array.from(members, (r) => rBase[r]! + rConditional[r]!);
  const pendingAt = (s: State, x: number) => shows[x]! - s.score[x]!;

  const memo = new Map<string, Outcome>();
  const mark = new Uint8Array(m);
  const all = members.map((_, i) => i);

  /** Place p in s; `lifted` hears of every alive member whose score its joints raised. */
  const put = (s: State, p: number, lifted?: (x: number) => void) => {
    s.placed[p] = 1;
    s.alive[p] = 0;
    for (const q of conf[p]!) s.alive[q] = 0;
    for (const e of triggers[p]!) {
      if (!s.on[e]) {
        s.on[e] = 1;
        const o = owner[e]!;
        s.score[o]!++;
        if (lifted && s.alive[o]) lifted(o);
      }
    }
  };
  const eligibleIn = (s: State, x: number) => { const v = s.score[x]!; return v > 0 || (v === 0 && pendingAt(s, x) > 0); };
  /** T without rescanning the scope at every step: its eligible members bucketed by score, each bucket ascending.
   *  Scores only rise and members only leave, so a stale entry (out, or lifted to a higher bucket) is dropped when its
   *  bucket is next read. The whole part uses it, and so does a tie's region when it is large (QUEUE_FROM members);
   *  a small region is scanned. */
  const queueOf = (s: State, scope: readonly number[]) => {
    // a lifted member is always in the scope (it was linked to what lifted it when the region was taken); kept exact
    const inScope = scope === all ? null : new Uint8Array(m);
    if (inScope) for (const x of scope) inScope[x] = 1;
    const buckets = new Map<number, number[]>();
    let cur = -1;
    const add = (x: number) => {
      if ((inScope && !inScope[x]) || !eligibleIn(s, x)) return;
      const v = s.score[x]!;
      let l = buckets.get(v);
      if (!l) buckets.set(v, (l = []));
      // the first fill comes in ascending order: an append; a lift lands in the middle
      if (!l.length || l[l.length - 1]! < x) l.push(x);
      else {
        let lo = 0, hi = l.length;
        while (lo < hi) { const mid = (lo + hi) >>> 1; if (l[mid]! < x) lo = mid + 1; else hi = mid; }
        l.splice(lo, 0, x);
      }
      if (v > cur) cur = v;
    };
    for (const x of scope) add(x);
    const fill = (T: number[]) => {
      T.length = 0;
      for (; cur >= 0; cur--) {
        const l = buckets.get(cur);
        if (!l) continue;
        if (scope !== all) run.work += l.length;
        let w = 0;
        for (const x of l) if (s.alive[x] && s.score[x] === cur) (l[w++] = x), T.push(x);
        l.length = w;
        if (T.length) return;
      }
    };
    return { add, fill };
  };
  const clone = (s: State): State => (run.work += m, { placed: s.placed.slice(), alive: s.alive.slice(), score: s.score.slice(), on: s.on.slice() });
  const fallback = (s: State, T: number[]): number => {
    let best = T[0]!;
    let bestN = Infinity;
    for (const t of T) {
      let n = 0;
      for (const q of conf[t]!) if (s.alive[q]) n++;
      if (n < bestN) (best = t), (bestN = n);
    }
    return best;
  };
  /** The region of the tie: everything still alive that a conflict or a joint connects to its first member. Nothing
   *  outside it can change what happens inside, so the branches are weighed on it alone (the split, again, exact). */
  const regionOf = (s: State, from: number): number[] => {
    if (!run.opts.split) return all;
    const links = linksOf();
    const out = [from];
    mark[from] = 1;
    for (let h = 0; h < out.length; h++) {
      const x = out[h]!;
      for (const q of conf[x]!) if (s.alive[q] && !mark[q]) (mark[q] = 1), out.push(q);
      const l = links[x]!;
      for (let i = 0; i < l.length; i += 2) {
        const q = l[i]!;
        if (s.alive[q] && !mark[q] && !s.on[l[i + 1]!]) (mark[q] = 1), out.push(q);
      }
    }
    for (const x of out) mark[x] = 0;
    return out.sort((a, b) => a - b);
  };
  /** What the region's outcome depends on, and nothing more: its members (alive or not), their scores, and for each
   *  entry they switch on whether it is on already and, if not, whether its owner is placed, alive or out. So the same
   *  local situation reached through different placements is one memo entry. (The state inside a Place is a function
   *  of what it placed; this is that, as the region sees it.) */
  const keyOf = (s: State, scope: number[]) => {
    let k = "";
    for (const x of scope) {
      k += x + (s.alive[x] ? ":" : "d") + s.score[x];
      const ts = triggers[x]!;
      if (ts.length) {
        k += "/";
        // an entry still off lifts its owner if a region member is placed: whether that owner is placed (its score
        // is in the votes placed), alive or out decides what the lift is worth
        for (const e of ts) k += s.on[e] ? "1" : s.placed[owner[e]!] ? "p" : s.alive[owner[e]!] ? "a" : "0";
      }
      k += ",";
    }
    return k;
  };

  /** Run steps 3 to 5 on the alive members inside scope, placing into s; answers what it placed, in order. */
  const solve = (s: State, scope: number[], queue?: ReturnType<typeof queueOf>, outermost = false): number[] => {
    const adds: number[] = [];
    const T: number[] = [];
    const lifted = queue?.add;
    for (;;) {
      // T: the eligible alive members in scope with the top score, ascending (one pass, or the queue's top bucket)
      if (queue) queue.fill(T);
      else {
        let top = -1;
        T.length = 0;
        if (scope !== all) run.work += scope.length;
        for (const i of scope) {
          if (!s.alive[i] || !eligibleIn(s, i)) continue;
          const v = s.score[i]!;
          if (v > top) (top = v), (T.length = 0), T.push(i);
          else if (v === top) T.push(i);
        }
      }
      if (!T.length) return adds;
      let pick = -1;
      if (T.length === 1) pick = T[0]!;
      else {
        // step 4: the first of T that conflicts with none of T (T[0] when none conflict at all)
        for (const t of T) mark[t] = 1;
        for (const t of T) {
          let clash = false;
          for (const q of conf[t]!) if (mark[q]) { clash = true; break; }
          if (!clash) { pick = t; break; }
        }
        for (const t of T) mark[t] = 0;
      }
      if (pick >= 0) {
        put(s, pick, lifted);
        adds.push(pick);
        continue;
      }
      // step 5: every member of T conflicts with another member of T
      const region = regionOf(s, T[0]!);
      for (const x of region) mark[x] = 1;
      const Tin = T.filter((t) => mark[t] === 1);
      for (const x of region) mark[x] = 0;
      // the outermost pass never meets a region twice (what a tie leaves of its region can no longer tie), so only the
      // branches remember
      const key = outermost ? "" : keyOf(s, region);
      let best = outermost ? undefined : memo.get(key);
      run.work += region.length;
      if (!best && spent(run)) {
        run.approximate = true;
        const f = fallback(s, Tin);
        put(s, f, lifted);
        adds.push(f);
        continue;
      }
      if (!best) {
        run.nodes++;
        run.branchPoints++;
        let b: Outcome | null = null;
        const tried = new Set<number>();
        const tryOne = (t: number) => {
          tried.add(t);
          const c = clone(s);
          put(c, t);
          const rest = solve(c, region, region.length >= QUEUE_FROM ? queueOf(c, region) : undefined);
          // votes placed: what the map shows for every placed member (outside the region the same in every branch)
          let value = 0, count = 0;
          for (let i = 0; i < m; i++) if (c.placed[i]) (value += shows[i]!), count++;
          if (!b || value > b.value || (value === b.value && count > b.count)) b = { value, count, adds: [t, ...rest] };
        };
        for (const t of Tin) {
          if (b && spent(run)) {
            // out of budget with this branch point still open: make sure the fallback's branch is among those weighed
            run.approximate = true;
            const f = fallback(s, Tin);
            if (!tried.has(f)) tryOne(f);
            break;
          }
          tryOne(t);
        }
        best = b as unknown as Outcome;
        if (!outermost) memo.set(key, best);
      }
      for (const p of best.adds) put(s, p, lifted), adds.push(p);
    }
  };

  const start: State = {
    placed: new Uint8Array(m),
    alive: new Uint8Array(m).fill(1),
    score: Int32Array.from(members, (r) => rBase[r]!),
    on: new Uint8Array(owner.length),
  };
  return solve(start, all, m >= QUEUE_FROM ? queueOf(start, all) : undefined, true).map((i) => members[i]!);
}
