// A hotspot as plain data for the panel and the Tales prompt: its family and headline, who is
// here, what they asked for, and how many of the drawings allocated to the cluster are its own.
// Prompt copy follows the City Edit shepherd's rules: plain literal phrases, distinct people
// (never vote sums), a vote type read as what people want.

import type { Hotspot, HotspotSummary } from "./05-define-the-contract";
import { polylineLength } from "./07-measure-geometry";

export interface SummaryOptions {
  /** How a typeId reads in the votes line; defaults to the id with dashes as spaces ("street-tree" → "street tree"). */
  labelOf?: (typeId: string) => string;
  /** How a familyId reads; defaults to the id with dashes as spaces. */
  familyLabelOf?: (familyId: string) => string;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function summarizeHotspot(h: Hotspot, opts: SummaryOptions = {}): HotspotSummary {
  const labelOf = opts.labelOf ?? ((t: string) => t.replace(/[-_]+/g, " "));
  const familyLabelOf = opts.familyLabelOf ?? ((t: string) => t.replace(/[-_]+/g, " "));
  const rep = h.representative;
  const typeParts = h.typeTally.map((t) => {
    const parts = [`${t.support} for`];
    if (t.oppose > 0) parts.push(`${t.oppose} against`);
    return `${labelOf(t.typeId)} ${parts.join(", ")}`;
  });
  const votesLine = `${plural(h.people, "person", "people")}: ${typeParts.join("; ")}`;

  return {
    hotspotId: h.id,
    familyId: h.familyId,
    family: familyLabelOf(h.familyId),
    headline: `${labelOf(h.typeId)} ${h.topNet >= 0 ? "+" : ""}${h.topNet}`,
    kind: h.kind,
    rank: h.rank,
    submissionsHere: h.memberIds.length,
    submissionsInArea: h.allocatedIds.length,
    people: h.people,
    support: h.support,
    oppose: h.oppose,
    both: h.both,
    types: h.typeTally.map((t) => ({ ...t })),
    leadingType: labelOf(h.typeId),
    otherTypes: h.typeTally.filter((t) => t.typeId !== h.typeId && t.people > 0).map((t) => [labelOf(t.typeId), t.people] as [string, number]),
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
