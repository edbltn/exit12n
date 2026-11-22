// Step 4: the invariant, checked from outside. Given what a view draws, which pairs of it collide by the top map's own
// rule (more than theta of the smaller footprint shared; never a path against an object, a removal only against a removal, never two of one name). The final map and
// the editor's Top proposals must give an empty list (Eric, 11/21 18:38: "Proposals that overlap / collide should be
// tiebroken"); the unit tests assert it, and a check in check-it-works/ can call it on what a page drew.
//
//   import { collisionsAmongSubmissions } from "@choose-the-top-map/40-find-the-collisions";
//   const pairs = collisionsAmongSubmissions(submissions, top.selected);   // [] when the map is sound
//
// With theta 0 it lists every pair that overlaps at all, largest share first: what the 10 % rule still lets stand.

import { DEFAULT_TOP_OPTIONS, conflictRulesOf, mayCompete, type TopOptions, type TopProposal } from "./05-define-the-contract";
import { OverlapTable, conflicts } from "./10-measure-the-overlaps";
import { topInputOf, type FeedSubmission } from "./00-choose-the-top-map";

export interface Collision {
  /** The two ids, the earlier proposal first (createdAt, then id). */
  a: string;
  b: string;
  /** Plan-view area they share, in m². */
  overlapM2: number;
  /** That area over the smaller footprint's. */
  share: number;
}

export interface CollisionOptions {
  /** Default the top map's (0.10). 0 lists every pair that overlaps at all. */
  theta?: number;
  /** Default the top map's (removals compete). */
  removalsExempt?: TopOptions["removalsExempt"];
  /** Default the top map's (a path and an object never collide). */
  pathsAndObjectsCompete?: TopOptions["pathsAndObjectsCompete"];
  /** Default the top map's (a removal collides with removals only). */
  removalsOnlyAmongThemselves?: TopOptions["removalsOnlyAmongThemselves"];
  /** Default the top map's (two proposals with one name never collide). */
  sameNamesCompete?: TopOptions["sameNamesCompete"];
  /** A warm table to measure with (default a fresh one, so the check does not lean on the chooser's cache). */
  overlaps?: OverlapTable;
}

/** The pairs among the drawn proposals that collide, largest share first, then by the ids. */
export function collisionsAmong(drawn: readonly TopProposal[], opts: CollisionOptions = {}): Collision[] {
  const theta = opts.theta ?? DEFAULT_TOP_OPTIONS.theta;
  const rules = conflictRulesOf(opts);
  const table = opts.overlaps ?? new OverlapTable();
  table.sync(drawn);
  const byId = new Map(drawn.map((p) => [p.id, p]));
  const before = (a: TopProposal, b: TopProposal) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const out: Collision[] = [];
  for (const p of drawn) {
    for (const [qid, m2] of table.neighbours(p.id)) {
      const q = byId.get(qid);
      if (!q || before(p, q) >= 0) continue; // each pair once, from its earlier member
      if (!mayCompete(p, q, rules)) continue;
      const ap = table.area(p.id), aq = table.area(q.id);
      if (!(m2 > 0) || (theta > 0 && !conflicts(m2, ap, aq, theta))) continue;
      out.push({ a: p.id, b: q.id, overlapM2: m2, share: m2 / Math.min(ap, aq) });
    }
  }
  return out.sort((x, y) => y.share - x.share || (x.a < y.a ? -1 : x.a > y.a ? 1 : x.b < y.b ? -1 : x.b > y.b ? 1 : 0));
}

/** The same, from the feed: the submissions with these ids (what a view draws), read as the top map reads them. */
export function collisionsAmongSubmissions(subs: readonly FeedSubmission[], ids: Iterable<string>, opts: CollisionOptions = {}): Collision[] {
  const want = new Set(ids);
  return collisionsAmong(topInputOf(subs.filter((s) => want.has(s.id)), []).proposals, opts);
}
