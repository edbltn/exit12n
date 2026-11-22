// The top proposals: the ten most voted on the map, by their count (net votes; ties in placement order),
// a short ranked list a tap away (86 opens it, flies to the row tapped and opens its card), and the order the card's
// Next and Previous step through. Pure.
import { rowPin } from "./56-design-the-pins";
import { escapeHtml } from "@show-the-ground/70-lay-out-the-chrome";
import { PANE_ICONS, proposalRow, sectionHtml, switchRow, valueRow } from "@show-the-ground/78-build-a-pane";
import { hasSupport, netVotes as net } from "@vote-on-proposals/20-describe-a-submission";

export const TOP_N = 10;

/** Top proposals takes the All proposals list's slot from the menu, which parks it hidden: the slot's own hidden state is
 *  what keeps the list (and each row's Hide eye) from showing, so taking it is also showing it. */
export function seatTheListSlot(host: { appendChild(e: never): unknown }, slot: { hidden: boolean }): void {
  host.appendChild(slot as never);
  slot.hidden = false;
}
/** On a phone the Top sheet is as tall as this many rows and the note under them; the rest of the ten are reached by
 *  scrolling inside the list (Eric, 11/21: "show fewer top proposals on mobile too"; the five is the shepherd's reading
 *  of "fewer", so change it here: 61 publishes it as --top-rows and 79 sizes the list by it). A desk keeps all ten. */
export const PHONE_TOP_ROWS = 5;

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

/** A count with its linked votes: "+5, 2 linked". */
export function inheritedWords(net: number, inherited: number): string {
  return inherited > 0 ? `${countWords(net)}, ${inherited} linked` : countWords(net);
}

/** The word the page shows for a phase (under the hood it is a phase; Eric, 2026-11-21: "maybe there's a better way to
 *  communicate in the UI. Turn?"). "Turn" it is (x12-votes, 2026-11-21); this is the one place the views here take it from. */
export const PHASE_WORD = "turn";
/** The number of the first phase: a newcomer, who has placed nothing, is at 0 (R1). */
export const PHASE_FIRST = 0;
const Phase = () => PHASE_WORD.charAt(0).toUpperCase() + PHASE_WORD.slice(1);

/** The one quiet line a visitor gets about phases (R8: no control moves between them): where they are, and that placing
 *  is what shows more. */
export function whereWords(phase: number): string {
  return `You are at ${PHASE_WORD} ${phase}. Each thing you place shows you more of what others proposed.`;
}
/** What an empty list says. With phases a newcomer sees only their own objects (R3), so placing is the way in. */
export function emptyListWords(phases: boolean): string {
  return phases ? "Nothing here yet. Place something to see what others proposed." : "Nothing proposed yet. Add the first.";
}

/** The admin's turn stepper, a row of the account view's Admin section (Eric, 2026-11-21: it is "just my account panel if
 *  it's me"): "Turn 3 of 5" and a button each way, each disabled at its end. Nothing with one turn. */
export function phaseStepperRow(o: { phase: number; maxPhase: number }): string {
  if (o.maxPhase <= PHASE_FIRST) return "";
  return valueRow({ key: "", valueHtml: `<span class="pane-stepper" role="group" aria-label="${Phase()}"><button type="button" class="icon-btn" id="phase-prev" title="The ${PHASE_WORD} before" aria-label="Earlier ${PHASE_WORD}"${o.phase <= PHASE_FIRST ? " disabled" : ""}>${PANE_ICONS.prev}</button>`
    + `<span class="phase-words" id="phase-words" aria-live="polite">${Phase()} ${o.phase} of ${o.maxPhase}</span>`
    + `<button type="button" class="icon-btn" id="phase-next" title="The ${PHASE_WORD} after" aria-label="Later ${PHASE_WORD}"${o.phase >= o.maxPhase ? " disabled" : ""}>${PANE_ICONS.next}</button></span>` });
}

/** The Top view, in the panes' one system (78): one section with no label (the title says it), the top map's proposals
 *  in the order placed, each a proposal row with its rank and count, then one quiet line: what to do when the list is
 *  empty, else where the visitor is (with phases on), with the caveat when the result is approximate. The admin's
 *  turn stepper and Show every proposal (R8) are the account view's, not this view's. */
export function topViewHtml(o: { rows: readonly { id: string; name: string; net: number; inherited: number; color: string; typeId?: string }[]; current: string | null; phase: number; maxPhase: number; phases: boolean; approximate: boolean; admin?: boolean }): string {
  const list = o.rows.map((r, i) => proposalRow({ id: `top-row-${i + 1}`, cls: "top-row", attrs: `data-id="${escapeHtml(r.id)}"`, rank: i + 1, color: r.color, pinHtml: r.typeId ? rowPin(r.typeId) : undefined, name: r.name, count: inheritedWords(r.net, r.inherited), current: r.id === o.current }));
  const approximate = o.approximate ? "This is an approximate top map: there were too many close calls to try them all." : "";
  const where = o.phases && !o.admin ? whereWords(o.phase) : "";
  const hint = !o.rows.length ? emptyListWords(o.phases) : [where, approximate].filter(Boolean).join(" ") || null;
  return sectionHtml({ id: "top-rows", rows: list.length ? [`<div class="top-scroll">${list.join("")}</div>`] : [], hint, hintId: !o.rows.length ? "top-empty" : where ? "top-where" : "top-approximate" });
}
