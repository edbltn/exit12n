// Score each cluster by distinct people, rank by consensus, and merge the clusters whose
// top drawing is a point with those whose top drawing is a line into one ranking that gives
// each kind its fair share of the top slots.
//
// People, not submissions (City Edit docs/algorithms/07-counts.md: count
// distinct devices, never sums). Within a group each person is counted once,
// the way City Edit's PlaceSummary counts them: support if everything they did
// here was for (authoring a member counts as for), oppose if everything was
// against, both if some of each. score = max(0, support − opposeWeight · oppose);
// people on both sides are counted in `people` but move the score neither way.
//
// Strength is the cluster's consensus (its cells' agreed heat), then score, people, members, id.
//
// Fairness. Points and lines score on different scales (a line crowd spreads
// along a street, a point crowd piles on a corner), so a raw merge
// favours whichever kind clusters tighter. The "quota" merge instead fills
// rank k with the kind furthest behind its share of submissions (share·k −
// taken so far), like a largest-remainder seat allocation; ties go to the
// higher kindNormalizedScore, then raw score, then id. With an equal split the
// top K alternates; at 80/20 it holds 8 points per 2 lines. When one kind runs
// out, the other fills the remaining slots (City Edit's rankRouteProposals
// backfill).

import type { HotspotOptions, Kind, TypeTally } from "./05-define-the-contract";
import type { Item } from "./10-weigh-submissions";

export interface Tally {
  people: number;
  support: number;
  oppose: number;
  both: number;
  types: TypeTally[];
}

/** Per person, whether anything they did here was for (authoring a member, or an up-vote) and whether anything was against. */
function sidesByPerson(members: Item[]): Map<string, number> {
  const FOR = 1;
  const AGAINST = 2;
  const sides = new Map<string, number>();
  for (const m of members) {
    sides.set(m.sub.authorId, (sides.get(m.sub.authorId) ?? 0) | FOR);
    for (const [voter, dir] of m.voters) sides.set(voter, (sides.get(voter) ?? 0) | (dir > 0 ? FOR : AGAINST));
  }
  return sides;
}

/** City Edit's PlaceSummary counting: support = all for, oppose = all against, both = some of each. */
function count(sides: Map<string, number>) {
  let support = 0;
  let oppose = 0;
  let both = 0;
  for (const v of sides.values()) {
    if (v === 1) support++;
    else if (v === 2) oppose++;
    else if (v === 3) both++;
  }
  return { people: sides.size, support, oppose, both };
}

/** People and per-type rows over `members`; `leadTypeId`, when given, is put first (a cluster's own type). */
export function tally(members: Item[], leadTypeId?: string): Tally {
  const byType = new Map<string, Item[]>();
  for (const m of members) {
    const list = byType.get(m.sub.typeId);
    if (list) list.push(m);
    else byType.set(m.sub.typeId, [m]);
  }
  const types: TypeTally[] = [...byType].map(([typeId, ms]) => ({ typeId, submissions: ms.length, ...count(sidesByPerson(ms)) }));
  types.sort((a, b) => Number(b.typeId === leadTypeId) - Number(a.typeId === leadTypeId) || b.support - a.support || b.people - a.people || (a.typeId < b.typeId ? -1 : a.typeId > b.typeId ? 1 : 0));
  return { ...count(sidesByPerson(members)), types };
}

export function scoreOf(t: Tally, o: HotspotOptions): number {
  return Math.max(0, t.support - o.opposeWeight * t.oppose);
}

export interface Rankable {
  id: string;
  kind: Kind;
  score: number;
  consensus: number;
  people: number;
  members: number;
  kindNormalizedScore: number;
}

const byStrength = (a: Rankable, b: Rankable) =>
  b.consensus - a.consensus || b.score - a.score || b.people - a.people || b.members - a.members || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Sorts each kind, fills kindNormalizedScore, and merges. `shares` are submission counts per kind. */
export function rankFairly<T extends Rankable>(groups: T[], shares: Record<Kind, number>, o: HotspotOptions): T[] {
  const lists: Record<Kind, T[]> = { point: [], line: [] };
  for (const g of groups) lists[g.kind].push(g);
  for (const kind of ["point", "line"] as const) {
    lists[kind].sort(byStrength);
    const best = lists[kind][0]?.consensus ?? 0;
    for (const g of lists[kind]) g.kindNormalizedScore = best > 0 ? g.consensus / best : 0;
  }
  if (o.fairness === "score") return groups.slice().sort(byStrength);

  const total = shares.point + shares.line;
  const share: Record<Kind, number> = total > 0 ? { point: shares.point / total, line: shares.line / total } : { point: 0.5, line: 0.5 };
  const taken: Record<Kind, number> = { point: 0, line: 0 };
  const out: T[] = [];
  while (taken.point < lists.point.length || taken.line < lists.line.length) {
    const k = out.length + 1;
    const p = lists.point[taken.point];
    const l = lists.line[taken.line];
    let pick: Kind;
    if (!p) pick = "line";
    else if (!l) pick = "point";
    else {
      const dp = share.point * k - taken.point;
      const dl = share.line * k - taken.line;
      if (Math.abs(dp - dl) > 1e-9) pick = dp > dl ? "point" : "line";
      else if (p.kindNormalizedScore !== l.kindNormalizedScore) pick = p.kindNormalizedScore > l.kindNormalizedScore ? "point" : "line";
      else pick = byStrength(p, l) <= 0 ? "point" : "line";
    }
    out.push(lists[pick][taken[pick]++]!);
  }
  return out;
}
