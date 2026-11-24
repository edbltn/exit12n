// The colour key: the groups of the drawings on the map, in the groups' order, each its swatch (the group's own colour,
// 40-vote-on-proposals/13-serve-by-persona.ts) and its name ("Getting around", "Players": the neighbours the drawings help),
// so stacked votes and the heat can be read (Eric, 2026-11-23: colour by the person a thing helps, not by its object type).
// No new colours. The View window (proposal-list) places it; this module only builds it.
import { OTHER_COLOUR, OTHER_FAMILY, groupOfType } from "@vote-on-proposals/12-group-the-types";
import { serving } from "@vote-on-proposals/13-serve-by-persona";
import { hasSupport } from "@vote-on-proposals/20-describe-a-submission";
import { escapeHtml } from "./70-lay-out-the-chrome";

/** The groups' order: the data's, then Other (the unresolved create-your-own). */
const ORDER = [...serving.groups.map((g) => g.id), OTHER_FAMILY.id];
const LABEL = new Map([...serving.groups.map((g) => [g.id, g.label] as const), [OTHER_FAMILY.id, OTHER_FAMILY.label]]);
const COLOUR = new Map([...serving.groups.map((g) => [g.id, g.colour] as const), [OTHER_FAMILY.id, OTHER_COLOUR]]);

/** The groups of the drawings on the map (someone is for them), in the groups' order, each once. */
export function groupsInUse(submissions: readonly { typeId: string; votes: readonly { dir: number }[] }[]): string[] {
  const used = new Set(submissions.filter(hasSupport).map((s) => groupOfType(s.typeId).id));
  return ORDER.filter((id) => used.has(id));
}

export interface KeyRow { id: string; label: string; color: string }

/** The key's rows for some group ids: known ones only, in the groups' order, each once. */
export function groupKeyRows(groupIds: Iterable<string>): KeyRow[] {
  const wanted = new Set(groupIds);
  return ORDER.filter((id) => wanted.has(id)).map((id) => ({ id, label: LABEL.get(id) ?? id, color: COLOUR.get(id) ?? OTHER_COLOUR }));
}

/** The key's markup: a list, one row a group (`data-group`, a `.swatch` in its colour, the name), or a line saying
 *  nothing is on the map yet. */
export function groupKeyHtml(rows: readonly KeyRow[]): string {
  if (!rows.length) return `<p class="colour-key-empty muted">Nothing on the map yet</p>`;
  return `<ul class="colour-key-list">${rows.map((r) =>
    `<li data-group="${escapeHtml(r.id)}"><span class="swatch" style="background:${escapeHtml(r.color)}" aria-hidden="true"></span>${escapeHtml(r.label)}</li>`).join("")}</ul>`;
}

/** The colour key as an element, for the groups given (ids; `groupsInUse(app.state.submissions)` for those on the
 *  map). Rebuild it when the drawings change. */
export function groupKey(groups: Iterable<string>): HTMLElement {
  const box = document.createElement("div");
  box.className = "colour-key";
  box.id = "colour-key";
  box.innerHTML = groupKeyHtml(groupKeyRows(groups));
  return box;
}
