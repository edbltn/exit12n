// The entry point: weigh → paint heat → group points and lines → score →
// rank fairly → hotspots. Pure and deterministic: the same submissions in any
// order give byte-identical output.

import type { Hotspot, HotspotOptions, HotspotResult, Kind, Submission, XYZ } from "./05-define-the-contract";
import { DEFAULT_OPTIONS } from "./05-define-the-contract";
import { groupLines } from "./40-group-lines";
import { groupPoints } from "./30-group-points";
import { hashId, hyp } from "./07-measure-geometry";
import { paintHeat } from "./20-paint-heat";
import { rankFairly, scoreOf, tally } from "./50-rank-fairly";
import { type Item, weighSubmissions } from "./10-weigh-submissions";

/** The earliest member (createdAt, then id) anchors the hotspot's identity. */
function anchorOf(members: Item[]): Item {
  return members.reduce((a, b) => (b.sub.createdAt < a.sub.createdAt || (b.sub.createdAt === a.sub.createdAt && b.sub.id < a.sub.id) ? b : a));
}

/** Arc-length midpoint of a polyline. */
function midpoint(p: XYZ[]): XYZ {
  if (p.length === 1) return [p[0]![0], p[0]![1], p[0]![2]];
  const lens = [0];
  for (let i = 1; i < p.length; i++) lens.push(lens[i - 1]! + hyp(p[i]![0] - p[i - 1]![0], p[i]![1] - p[i - 1]![1]));
  const half = lens[lens.length - 1]! / 2;
  let i = 1;
  while (i < p.length - 1 && lens[i]! < half) i++;
  const seg = lens[i]! - lens[i - 1]!;
  const f = seg > 0 ? (half - lens[i - 1]!) / seg : 0;
  const a = p[i - 1]!;
  const b = p[i]!;
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

export function findHotspots(subs: Submission[], opts: Partial<HotspotOptions> = {}): HotspotResult {
  const o: HotspotOptions = { ...DEFAULT_OPTIONS, ...opts };
  const { items, skippedIds, duplicateIds } = weighSubmissions(subs, o);
  const heat = paintHeat(items, o);
  const points = items.filter((it) => it.sub.kind === "point");
  const lines = items.filter((it) => it.sub.kind === "line");

  type Draft = Omit<Hotspot, "rank"> & { members: number };
  const drafts: Draft[] = [];
  const add = (kind: Kind, members: Item[], representative: Hotspot["representative"], footprint: Hotspot["footprint"]) => {
    const t = tally(members);
    if (t.people < o.minPeople) return;
    const anchor = anchorOf(members);
    drafts.push({
      id: `hs-${kind[0]}-${hashId(anchor.sub.id)}`,
      kind,
      score: scoreOf(t, o),
      kindNormalizedScore: 0,
      anchorId: anchor.sub.id,
      representative,
      center: midpoint(representative.coords),
      footprint,
      memberIds: members.map((m) => m.sub.id).sort(),
      typeTally: t.types,
      people: t.people,
      support: t.support,
      oppose: t.oppose,
      both: t.both,
      members: members.length,
    });
  };
  for (const g of groupPoints(points, o)) add("point", g.members, g.representative, g.footprint);
  for (const g of groupLines(lines, o)) add("line", g.members, g.representative, g.footprint);

  const ranked = rankFairly(drafts, { point: points.length, line: lines.length }, o);
  const hotspots: Hotspot[] = ranked.slice(0, o.limit).map(({ members: _members, ...d }, i) => ({ ...d, rank: i + 1 }));
  return { hotspots, heat, skippedIds, duplicateIds };
}
