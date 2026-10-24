// A hotspot as plain data for the panel and the Tales prompt: who is here,
// what they asked for, and how much of the area's activity this hotspot holds.
// Prompt copy follows the City Edit shepherd's rules: plain literal phrases,
// distinct people (never vote sums), a vote type read as what people want.

import type { Hotspot, HotspotSummary, Submission } from "./05-define-the-contract";
import { DEFAULT_OPTIONS } from "./05-define-the-contract";
import { distToPolygonEdge, pointInPolygon, polylineLength, polylineNearPolygon } from "./07-measure-geometry";
import { weighSubmissions } from "./10-weigh-submissions";

export interface SummaryOptions {
  /** How a typeId reads in the votes line; defaults to the id with dashes as spaces ("street-tree" → "street tree"). */
  labelOf?: (typeId: string) => string;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function summarizeHotspot(h: Hotspot, subs: Submission[], opts: SummaryOptions = {}): HotspotSummary {
  const labelOf = opts.labelOf ?? ((t: string) => t.replace(/[-_]+/g, " "));
  const members = new Set(h.memberIds);
  const poly = h.footprint;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of poly) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }

  // N: submissions of either kind whose brush or stroke reaches into the footprint, cleaned
  // exactly as findHotspots cleans them (duplicates collapsed, unusable ones left out).
  const inArea = new Set<string>();
  for (const it of weighSubmissions(subs, DEFAULT_OPTIONS).items) {
    const id = it.sub.id;
    if (members.has(id)) {
      inArea.add(id);
      continue;
    }
    const path = it.painted ?? [[it.x, it.y, it.z]];
    let sx0 = Infinity;
    let sy0 = Infinity;
    let sx1 = -Infinity;
    let sy1 = -Infinity;
    for (const [x, y] of path) {
      sx0 = Math.min(sx0, x - it.half);
      sy0 = Math.min(sy0, y - it.half);
      sx1 = Math.max(sx1, x + it.half);
      sy1 = Math.max(sy1, y + it.half);
    }
    if (sx1 < minX || sx0 > maxX || sy1 < minY || sy0 > maxY) continue;
    const touches = it.painted
      ? polylineNearPolygon(it.painted, poly, it.half)
      : pointInPolygon(it.x, it.y, poly) || distToPolygonEdge(it.x, it.y, poly) <= it.half;
    if (touches) inArea.add(id);
  }

  const rep = h.representative;
  const typeParts = h.typeTally.map((t) => {
    const parts = [`${t.support} for`];
    if (t.oppose > 0) parts.push(`${t.oppose} against`);
    return `${labelOf(t.typeId)} ${parts.join(", ")}`;
  });
  const votesLine = `${plural(h.people, "person", "people")}: ${typeParts.join("; ")}`;

  return {
    hotspotId: h.id,
    kind: h.kind,
    rank: h.rank,
    submissionsHere: h.memberIds.length,
    submissionsInArea: inArea.size,
    people: h.people,
    support: h.support,
    oppose: h.oppose,
    both: h.both,
    types: h.typeTally.map((t) => ({ ...t })),
    leadingType: h.typeTally.length ? labelOf(h.typeTally[0]!.typeId) : "",
    otherTypes: h.typeTally.slice(1).filter((t) => t.people > 0).map((t) => [labelOf(t.typeId), t.people] as [string, number]),
    shape: {
      kind: h.kind,
      widthM: rep.widthM,
      ...(rep.shape ? { shape: rep.shape } : {}),
      ...(h.kind === "line" ? { lengthM: polylineLength(rep.coords) } : {}),
      center: h.center,
    },
    votesLine,
  };
}
