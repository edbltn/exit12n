// The colour key: the families of the drawings on the map, in the families' order, each its swatch (the family's
// own colour, 40-vote-on-proposals/12-group-the-types.ts) and its label, so stacked votes and the heat can be read.
// No new colours. The View window (proposal-list) places it; this module only builds it.
import { FAMILIES, OTHER_FAMILY, familyColor, familyOf } from "@vote-on-proposals/12-group-the-types";
import { hasSupport } from "@vote-on-proposals/20-describe-a-submission";
import { escapeHtml } from "./70-lay-out-the-chrome";

/** The families' order: the table's, then Other. */
const ORDER = [...FAMILIES.map((f) => f.id), OTHER_FAMILY.id];
const LABEL = new Map([...FAMILIES, OTHER_FAMILY].map((f) => [f.id, f.label]));

/** The families of the drawings on the map (someone is for them), in the families' order, each once. */
export function familiesInUse(submissions: readonly { typeId: string; votes: readonly { dir: number }[] }[]): string[] {
  const used = new Set(submissions.filter(hasSupport).map((s) => familyOf(s.typeId).id));
  return ORDER.filter((id) => used.has(id));
}

export interface KeyRow { id: string; label: string; color: string }

/** The key's rows for some family ids: known ones only, in the families' order, each once. */
export function familyKeyRows(familyIds: Iterable<string>): KeyRow[] {
  const wanted = new Set(familyIds);
  return ORDER.filter((id) => wanted.has(id)).map((id) => ({ id, label: LABEL.get(id) ?? id, color: familyColor(id) }));
}

/** The key's markup: a list, one row a family (`data-family`, a `.swatch` in its colour, the label), or a line saying
 *  nothing is on the map yet. */
export function familyKeyHtml(rows: readonly KeyRow[]): string {
  if (!rows.length) return `<p class="colour-key-empty muted">Nothing on the map yet</p>`;
  return `<ul class="colour-key-list">${rows.map((r) =>
    `<li data-family="${escapeHtml(r.id)}"><span class="swatch" style="background:${escapeHtml(r.color)}" aria-hidden="true"></span>${escapeHtml(r.label)}</li>`).join("")}</ul>`;
}

/** The colour key as an element, for the families given (ids; `familiesInUse(app.state.submissions)` for those on the
 *  map). Rebuild it when the drawings change. */
export function familyKey(families: Iterable<string>): HTMLElement {
  const box = document.createElement("div");
  box.className = "colour-key";
  box.id = "colour-key";
  box.innerHTML = familyKeyHtml(familyKeyRows(families));
  return box;
}
