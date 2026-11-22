// How my vote shows on a selection (amendment 1, built as agent-bridge reads it; contract section 10). A joint vote is
// inherited and conditional, a different thing from a direct one, so what the panel shows depends on what is selected:
//   - one member alone is a proposal: it shows my direct vote or none, with a line to the group holding my conditional vote;
//   - two or more members all inside a joint I voted in (the whole joint or a subset) show my vote on each member I
//     voted on there, as conditional on the rest, in the smallest such joint;
//   - a selection wider than every joint I voted in shows none of those votes, and a line says how many I voted together on.
// A direct vote always shows as direct. Pure: the panel's views draw what this answers. Also the markup of two of the
// panel's views, the joint's and Mine's (plain rows on the panel's own background, no cards).
import { rowPin } from "./56-design-the-pins";
import { escapeHtml } from "@show-the-ground/70-lay-out-the-chrome";
import { proposalRow, sectionHtml, valueRow } from "@show-the-ground/78-build-a-pane";

/** The parts of a proposal this needs (a Submission has them). */
export interface MySub { id: string; votes: readonly { voterId: string; dir: number }[] }
/** The parts of a joint this needs (a Joint has them). */
export interface MyJoint { id: string; members: readonly string[]; votes: readonly { voterId: string; submissionId: string }[] }
/** The parts of the top map this needs. */
export interface MyTop { selected: readonly string[] }

export type MyMark =
  | { kind: "none" }
  | { kind: "direct"; dir: 1 | -1 }
  | { kind: "conditional"; jointId: string; groupSize: number; inherited: boolean };
export type MyNote =
  | { kind: "conditional-in"; jointId: string; groupSize: number; inherited: boolean; others: readonly string[] }
  | { kind: "together-on"; jointId: string; count: number }
  | null;

const NONE: MyMark = { kind: "none" };

export function myVotesIn(selection: readonly string[], subs: readonly MySub[], joints: readonly MyJoint[], me: string, top: MyTop | null): { marks: Record<string, MyMark>; note: MyNote } {
  const byId = new Map(subs.map((s) => [s.id, s]));
  const direct = (id: string): MyMark => {
    const v = byId.get(id)?.votes.find((x) => x.voterId === me && (x.dir === 1 || x.dir === -1));
    return v ? { kind: "direct", dir: v.dir as 1 | -1 } : NONE;
  };
  const marks: Record<string, MyMark> = {};
  for (const id of selection) marks[id] = direct(id);
  if (!selection.length) return { marks, note: null };

  // the joints I voted in, the smallest first (then by id, so the choice is stable)
  const mine = joints.filter((j) => j.votes.some((v) => v.voterId === me)).sort((a, b) => a.members.length - b.members.length || (a.id < b.id ? -1 : 1));
  const votedOn = (j: MyJoint, id: string) => j.votes.some((v) => v.voterId === me && v.submissionId === id);
  const inherited = (j: MyJoint, id: string) => !!top && j.members.some((m) => m !== id && top.selected.includes(m));
  const mark = (j: MyJoint, id: string): MyMark => ({ kind: "conditional", jointId: j.id, groupSize: j.members.length, inherited: inherited(j, id) });

  if (selection.length === 1) {
    const id = selection[0]!;
    const j = mine.find((x) => x.members.includes(id) && votedOn(x, id));
    return { marks, note: j ? { kind: "conditional-in", jointId: j.id, groupSize: j.members.length, inherited: inherited(j, id), others: j.members.filter((m) => m !== id) } : null };
  }

  const holder = mine.find((j) => selection.every((id) => j.members.includes(id)));
  if (holder) {
    for (const id of selection) if (marks[id]!.kind === "none" && votedOn(holder, id)) marks[id] = mark(holder, id);
    return { marks, note: null };
  }

  // wider than every joint I voted in: none of their votes show; a line names the biggest overlap, two or more
  let best: { j: MyJoint; count: number } | null = null;
  for (const j of mine) {
    const count = selection.filter((id) => j.members.includes(id)).length;
    if (count >= 2 && (!best || count > best.count)) best = { j, count };
  }
  return { marks, note: best ? { kind: "together-on", jointId: best.j.id, count: best.count } : null };
}

/** The line under the vote row for a note; empty for none. */
export function noteWords(note: MyNote, nameOf?: (id: string) => string | undefined): string {
  if (!note) return "";
  if (note.kind === "together-on") return `You voted together on ${note.count} of these`;
  const name = note.others.length === 1 ? nameOf?.(note.others[0]!) : undefined;
  return name ? `Linked to ${name}: counts if it wins` : note.others.length === 1 ? "Linked to the other proposal: counts if it wins" : `Linked to ${note.others.length} others: counts if one of them wins`;
}

/** What a mark says in words (the vote row's label and a screen reader's). */
export function markWords(mark: MyMark): string {
  if (mark.kind === "direct") return mark.dir === 1 ? "You voted +" : "You voted −";
  if (mark.kind === "conditional") return mark.groupSize === 2 ? "Linked to the other proposal: counts if it wins" : `Linked to ${mark.groupSize - 1} others: counts if one of them wins`;
  return "Not voted";
}

/** A mark as drawn in a list's row, after the proposal's count: a word (for, against, linked), since a lone + or −
 *  beside "+11" said nothing to a stranger (the panes' system, 2026-11-21). A conditional vote carries a class and its
 *  words (a screen reader and the hover); with the flag (`FEATURES.conditionalMarker`, on for Exit 12N since the pins
 *  of 2026-11-21) the pin's own mark for it, a + in a circle's outline, stands before the word, so the two agree. */
const COND_RING = `<svg class="cond-ring" viewBox="0 0 14 14" width="14" height="14" aria-hidden="true"><circle cx="7" cy="7" r="6" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M7 4v6M4 7h6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`;
export function markHtml(mark: MyMark, circle: boolean, linked = 1): string {
  if (mark.kind === "none") return "";
  if (mark.kind === "direct") return `<span class="mark direct" title="${markWords(mark)}" aria-label="${markWords(mark)}">${mark.dir === 1 ? "for" : "against"}</span>`;
  const words = `${linked === 1 ? "1 linked vote" : `${linked} linked votes`}. ${markWords(mark)}`;   // the number of linked votes behind the mark (Eric, 11/21: "(+) 1 linked")
  return `<span class="mark conditional${circle ? " circle" : ""}" title="${words}" aria-label="${words}">${circle ? COND_RING : ""}${linked} linked</span>`;
}

const countOf = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");

/** "4 objects placed · phase 5": Mine's line. */
export function placedWords(placements: number, phase: number): string {
  return `${placements === 0 ? "No objects" : placements === 1 ? "1 object" : `${placements} objects`} placed · turn ${phase}`;
}

/** What Mine says of me from the live phase (`app.state.myPhase`): the placements are the phase less one, the lifetime count. */
export function placedOf(myPhase: number | undefined): { placements: number; phase: number } {
  const phase = Math.max(0, Math.floor(myPhase ?? 0));
  return { placements: phase, phase };
}

export interface MemberRow { id: string; name: string; color: string; net: number; mark: MyMark; typeId?: string; linked?: number }
/** One of my proposals, or one of the selected, as the system's proposal row (78): a button that opens it, its swatch,
 *  name and count, my mark after the count, and at most one small control after the row. */
const rowHtml = (r: MemberRow, circle: boolean, actionHtml = "") =>
  proposalRow({ cls: "member-open", attrs: `data-open="${escapeHtml(r.id)}" data-member="${escapeHtml(r.id)}" title="Open it"`, color: r.color, pinHtml: r.typeId ? rowPin(r.typeId) : undefined, name: r.name, count: countOf(r.net), markHtml: markHtml(r.mark, circle, r.linked), actionHtml });

/** The joint view: the selection of two or more proposals as one thing, in the panes' system. The view's one primary
 *  action, "Vote for all together", casts a conditional + on every member (a ghost: it counts once one of them is on the
 *  top map); then a note when there is one; then "Selected", each member a proposal row whose one small control is the
 *  switch for my conditional + on that member alone, and a last row, their total. A direct vote stays in each proposal's own view, one tap away. */
export function jointViewHtml(o: { rows: readonly MemberRow[]; note: MyNote; allVoted: boolean; circle: boolean }): string {
  const note = noteWords(o.note);
  const members = o.rows.map((r) => {
    const on = r.mark.kind === "conditional" || (r.mark.kind === "direct" && r.mark.dir === 1);   // a vote I already cast, of either kind, shows toggled (Eric, 2026-11-21)
    return rowHtml(r, o.circle,
      `<button type="button" class="icon-btn cond-toggle" data-cond="${escapeHtml(r.id)}" aria-pressed="${on}" title="${on ? "Take your vote back" : "Vote for it, linked: it counts if another of these wins"}" aria-label="Your vote for ${escapeHtml(r.name)}"><span class="sw"></span></button>`);
  });
  return `<div class="pane-actions peek-keep" id="joint-vote"><button type="button" class="btn primary wide" id="joint-all" aria-pressed="${o.allVoted}">${o.allVoted ? "Take back my votes" : "Vote for all together"}</button></div>`
    + (note ? `<p class="pane-hint" id="joint-note">${escapeHtml(note)}</p>` : "")
    + sectionHtml({ label: "Selected", id: "joint-members", rows: [...members, jointTotalHtml(o.rows)], hint: JOINT_HELP, hintId: "joint-help" });
}

/** The whole, under the members: their counts summed (a phone's sheet shows the members and this at a glance, 2026-11-21). */
export const jointTotal = (rows: readonly { net: number }[]): number => rows.reduce((n, r) => n + r.net, 0);
const jointTotalHtml = (rows: readonly MemberRow[]) => valueRow({ key: "Total", id: "joint-total", valueHtml: countOf(jointTotal(rows)) });

/** What I have on one member of a joint: my direct vote (+1, −1 or none), my linked vote in any of the joints given (the
 *  ones holding the whole selection), and whether the switch reads on (a + of either kind; a − does not). */
export interface ToggleState { direct: 1 | -1 | 0; linked: boolean; on: boolean }
export function toggleState(me: string, sub: MySub | undefined, joints: readonly MyJoint[]): ToggleState {
  const v = sub?.votes.find((x) => x.voterId === me && (x.dir === 1 || x.dir === -1));
  const direct = v ? (v.dir as 1 | -1) : 0;
  const linked = !!sub && joints.some((j) => j.votes.some((x) => x.voterId === me && x.submissionId === sub.id));
  return { direct, linked, on: direct === 1 || linked };
}
/** What pressing a member's switch writes, in order: "unvote" takes my direct vote back, "unlink" my linked vote in this
 *  joint, "link" casts the linked vote (counts if another member wins). On takes back whatever is there, whichever kind;
 *  off casts a linked vote, never a direct one, after clearing a − (a − and a linked + do not stand together). */
export type ToggleStep = "unvote" | "unlink" | "link";
export function togglePlan(s: ToggleState): ToggleStep[] {
  if (s.on) return [...(s.direct === 1 ? ["unvote" as const] : []), ...(s.linked ? ["unlink" as const] : [])];
  return [...(s.direct === -1 ? ["unvote" as const] : []), "link"];
}
/** What a linked vote is, under the selected. */
const JOINT_HELP = "Each vote here is linked: it counts only if another of these proposals wins. Vote for all together to link them both ways; a proposal can show 0 votes until then.";

/** Mine: what I placed and the phase I am in (one line), then "My votes", the proposals I voted for, each with how I
 *  voted, or what to do when there are none (a newcomer at turn 0 sees nothing of anyone else's yet, R3: placing comes
 *  first); and the sign-in row (`signIn`, markup, "" for none). */
export function mineViewHtml(o: { placements: number; phase: number; phases: boolean; rows: readonly MemberRow[]; signIn: string }): string {
  return (o.phases ? `<p class="pane-lead peek-keep" id="mine-line">${placedWords(o.placements, o.phase)}</p>` : "")
    + sectionHtml({ label: o.rows.length ? `My votes · ${o.rows.length}` : "My votes", id: "mine-rows", rows: o.rows.map((r) => rowHtml(r, false)), hint: o.rows.length ? null : o.phases && o.phase <= 0 ? "Nothing yet. Place something to see what others proposed, then tap one to vote." : "Nothing yet. Tap a proposal on the map to vote.", hintId: "mine-empty" })
    + o.signIn;
}

/** The line under the bar while "Select several" is on (Eric, 2026-11-20: the mode was a dotted box nobody could read;
 *  in it a one-finger drag draws a box instead of moving the map): what the mode does, for the hand that uses it. */
export function groupModeWords(touch: boolean): string {
  return `Selecting several: ${touch ? "tap" : "click"} proposals, or drag a box.`;
}
/** The line's markup: its words and Done, which ends the mode. */
export function groupModeHtml(touch: boolean): string {
  return `<span id="group-mode-words">${groupModeWords(touch)}</span> <button type="button" class="textbtn" id="group-mode-done">Done</button>`;
}
