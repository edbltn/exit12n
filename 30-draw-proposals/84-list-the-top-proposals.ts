// The top proposals: the ten most voted on the map, by their count (net votes; ties in placement order),
// a short ranked list a tap away (86 opens it, flies to the row tapped and opens its card), and the order the card's
// Next and Previous step through. Pure.
import { escapeHtml } from "@show-the-ground/70-lay-out-the-chrome";
import { hasSupport, netVotes as net } from "@vote-on-proposals/20-describe-a-submission";

export const TOP_N = 10;

interface Ranked { id: string; createdAt: number; votes: readonly { dir: number }[] }

/** Original placement order; ids settle equal timestamps independently of feed order. */
const placementOrder = (a: Ranked, b: Ranked) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Only the map's selected proposals, ranked by their displayed votes (linked support included).
 *  This orders the list without changing the map's selection or placement order. */
export function rankTopMapProposals<T extends Ranked>(subs: readonly T[], map: { selected: readonly string[]; scores: Readonly<Record<string, number>> }): T[] {
  const selected = new Set(map.selected);
  return subs.filter(s => selected.has(s.id))
    .sort((a, b) => (map.scores[b.id] ?? net(b)) - (map.scores[a.id] ?? net(a)) || placementOrder(a, b));
}

/** Select includes every proposal, even without support: direct votes for minus votes against, then placement.
 *  Conditional support is not a cast vote, and never changes this differential. No filtering or truncation. */
export function rankSelectProposals<T extends Ranked>(subs: readonly T[]): T[] {
  return [...subs].sort((a, b) => net(b) - net(a) || placementOrder(a, b));
}

/** The top `n` drawings someone is for (a drawing whose last + was taken back is off the map, and off this list). */
export function topProposals<T extends Ranked>(subs: readonly T[], n = TOP_N): T[] {
  return subs.filter(hasSupport)
    .sort((a, b) => net(b) - net(a) || placementOrder(a, b))
    .slice(0, n);
}

/** The id one step on (`dir` 1) or back (−1) from `current` in `ids`, round; from outside the list, its first or last. */
export function stepThrough(ids: readonly string[], current: string | null, dir: 1 | -1): string | null {
  if (!ids.length) return null;
  const at = current === null ? -1 : ids.indexOf(current);
  if (at < 0) return dir === 1 ? ids[0]! : ids[ids.length - 1]!;
  return ids[(at + dir + ids.length) % ids.length]!;
}

/** A count as the card and the list show it: "+3", "0", "−1". */
export const countWords = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");

/** The list's rows: rank, a swatch in the proposal's colour, its name and count; the one open now is marked. */
export function topListHtml(rows: readonly { id: string; name: string; net: number; color: string }[], current: string | null): string {
  if (!rows.length) return `<p class="empty">Nothing proposed yet. Add the first.</p>`;
  return `<ol class="top-rows">${rows.map((r, i) => `<li><button type="button" class="top-row" id="top-row-${i + 1}" data-id="${escapeHtml(r.id)}"${r.id === current ? ` aria-current="true"` : ""}>`
    + `<span class="rank">${i + 1}.</span><span class="swatch" style="background:${escapeHtml(r.color)}" aria-hidden="true"></span>`
    + `<span class="name">${escapeHtml(r.name)}</span><span class="count">${countWords(r.net)}</span></button></li>`).join("")}</ol>`;
}

/** A count with its inherited joint votes: "+5, 2 inherited". */
export function inheritedWords(net: number, inherited: number): string {
  return inherited > 0 ? `${countWords(net)}, ${inherited} inherited` : countWords(net);
}

/** The Top view: the phase stepper (only with phases on and more than one phase), the top map's proposals in the order
 *  placed, each with its count, and Show all (the map shows every proposal, as before the top map). Plain rows. */
export function topViewHtml(o: { rows: readonly { id: string; name: string; net: number; inherited: number; color: string }[]; current: string | null; phase: number; maxPhase: number; admin?: boolean; phases: boolean; approximate: boolean; showAll: boolean }): string {
  const stepper = o.admin && o.phases && o.maxPhase > 0
    ? `<div class="phase-stepper peek-keep" role="group" aria-label="Turn"><button type="button" class="textbtn step" id="phase-prev" title="The turn before" aria-label="Earlier turn"${o.phase <= 0 ? " disabled" : ""}>‹</button>`
      + `<span class="phase-words" id="phase-words" aria-live="polite">Turn ${o.phase} of ${o.maxPhase}</span>`
      + `<button type="button" class="textbtn step" id="phase-next" title="The turn after" aria-label="Later turn"${o.phase >= o.maxPhase ? " disabled" : ""}>›</button></div>` : "";
  const list = o.rows.length
    ? `<ol class="top-rows">${o.rows.map((r, i) => `<li><button type="button" class="top-row" id="top-row-${i + 1}" data-id="${escapeHtml(r.id)}"${r.id === o.current ? ` aria-current="true"` : ""}>`
      + `<span class="rank">${i + 1}.</span><span class="swatch" style="background:${escapeHtml(r.color)}" aria-hidden="true"></span>`
      + `<span class="name">${escapeHtml(r.name)}</span><span class="count">${inheritedWords(r.net, r.inherited)}</span></button></li>`).join("")}</ol>`
    : `<p class="empty">Nothing proposed yet. Add the first.</p>`;
  return stepper + list
    + (o.approximate ? `<p class="caption" id="top-approximate">This is an approximate top map: there were too many close calls to try them all.</p>` : "")
    + (o.admin ? `<div class="top-foot"><button type="button" class="textbtn" id="top-show-all" aria-pressed="${o.showAll}" title="Show every proposal on the map, not only the top map">Show all</button></div>` : "");
}
