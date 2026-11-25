// The first visit's nine groups (Eric's workshop answer 54, 2026-11-24): "What brings you to the old Exit 12N ramp?", more
// than one may be picked, each of the fifty personas in one group (the sensitive one in none), so a tap gives a group and
// never one of the fifty. The words and the mapping are Eric's, kept in what-brings-you.json, which the API reads too (it
// keeps only these ids). Someone who skips is counted as Didn't say. Pure and area-neutral: the place is named by the caller.
import data from "./what-brings-you.json";

export interface NeighbourGroup { id: string; label: string; personas: string[] }

export const NEIGHBOUR_GROUPS: readonly NeighbourGroup[] = data.groups;
export const HELPER = data.helper;
export const SKIP = data.skip;
export const DIDNT_SAY = data.didntSay;
/** Exit 12N's place, where the area names none of its own. */
const EXIT12N_PLACE = "the old Exit 12N ramp";

/** The question, naming the place: Exit 12N's ramp, or an area's short name ("Riverside Park"). */
export function questionFor(place: string | null): string { return data.question.replace("{place}", place || EXIT12N_PLACE); }

/** Known ids, once each, in the groups' order; anything else is dropped. The same rule as clean_groups in 48. */
export function cleanGroups(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const picked = new Set(raw.filter((g): g is string => typeof g === "string"));
  return NEIGHBOUR_GROUPS.filter((g) => picked.has(g.id)).map((g) => g.id);
}

/** The personas of the groups picked, in the groups' order: who the Add menu puts first. */
export function personasOfGroups(groups: readonly string[]): string[] {
  const picked = new Set(groups);
  return NEIGHBOUR_GROUPS.filter((g) => picked.has(g.id)).flatMap((g) => g.personas);
}

/** What was picked, as one line ("I walk here, I bike here"), or Didn't say. */
export function groupsLine(groups: readonly string[]): string {
  const labels = cleanGroups(groups).map((id) => NEIGHBOUR_GROUPS.find((g) => g.id === id)!.label);
  return labels.length ? labels.join(", ") : DIDNT_SAY;
}
