// How my vote shows on a selection (amendment 1, built as agent-bridge reads it; contract section 10). A joint vote is
// inherited and conditional, a different thing from a direct one, so what the panel shows depends on what is selected:
//   - one member alone is a proposal: it shows my direct vote or none, with a line to the group holding my conditional vote;
//   - two or more members all inside a joint I voted in (the whole joint or a subset) show my vote on each member I
//     voted on there, as conditional on the rest, in the smallest such joint;
//   - a selection wider than every joint I voted in shows none of those votes, and a line says how many I voted together on.
// A direct vote always shows as direct. Pure: the panel's views draw what this answers. Also the markup of two of the
// panel's views, the joint's and Mine's (plain rows on the panel's own background, no cards).
import { escapeHtml } from "@show-the-ground/70-lay-out-the-chrome";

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
  | { kind: "conditional-in"; jointId: string; groupSize: number; inherited: boolean }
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
    return { marks, note: j ? { kind: "conditional-in", jointId: j.id, groupSize: j.members.length, inherited: inherited(j, id) } : null };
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
export function noteWords(note: MyNote): string {
  if (!note) return "";
  if (note.kind === "together-on") return `You voted together on ${note.count} of these`;
  return note.inherited ? `Inherited from your group of ${note.groupSize}` : `Your vote here is only cast if ${note.groupSize === 2 ? "the other proposal wins" : "another proposal in this group wins"}.`;
}

/** What a mark says in words (the vote row's label and a screen reader's). */
export function markWords(mark: MyMark): string {
  if (mark.kind === "direct") return mark.dir === 1 ? "You voted +" : "You voted −";
  if (mark.kind === "conditional") return `Your vote is only cast if ${mark.groupSize === 2 ? "the other proposal wins" : "another proposal in this group wins"}`;
  return "Not voted";
}

/** A mark as drawn: plus and minus. A conditional + carries a class and its words (a screen reader and the hover); only
 *  with the flag (`FEATURES.conditionalMarker`, off: Eric's plus and minus stand) is it drawn in a circle outline. */
export function markHtml(mark: MyMark, circle: boolean): string {
  if (mark.kind === "none") return "";
  if (mark.kind === "direct") return `<span class="mark direct" title="${markWords(mark)}" aria-label="${markWords(mark)}">${mark.dir === 1 ? "+" : "−"}</span>`;
  return `<span class="mark conditional${circle ? " circle" : ""}" title="${markWords(mark)}" aria-label="${markWords(mark)}">+</span>`;
}

const countOf = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");

/** "4 objects placed · phase 5": Mine's line. */
export function placedWords(placements: number, phase: number): string {
  return `${placements === 0 ? "No objects" : placements === 1 ? "1 object" : `${placements} objects`} placed · phase ${phase}`;
}

/** What Mine says of me from the live phase (`app.state.myPhase`): the placements are the phase less one, the lifetime count. */
export function placedOf(myPhase: number | undefined): { placements: number; phase: number } {
  const phase = Math.max(1, Math.floor(myPhase ?? 1));
  return { placements: phase - 1, phase };
}

export interface MemberRow { id: string; name: string; color: string; net: number; mark: MyMark }
const rowHtml = (r: MemberRow, circle: boolean, extra = "") =>
  `<li class="member-row" data-member="${escapeHtml(r.id)}"><button type="button" class="member-open" data-open="${escapeHtml(r.id)}" title="Open it"><span class="swatch" style="background:${escapeHtml(r.color)}" aria-hidden="true"></span><span class="name">${escapeHtml(r.name)}</span><span class="count">${countOf(r.net)}</span></button>${markHtml(r.mark, circle)}${extra}</li>`;

/** The joint view: the selection of two or more proposals as one thing. "Vote for all together" casts a conditional +
 *  on every member (a ghost: it counts once one of them is on the top map); a + on a member alone is the same for that
 *  member. A direct vote stays in each proposal's own view, one tap away. */
export function jointViewHtml(o: { rows: readonly MemberRow[]; note: MyNote; allVoted: boolean; circle: boolean }): string {
  const note = noteWords(o.note);
  const members = o.rows.map((r) => rowHtml(r, o.circle,
    `<button type="button" class="cond-toggle" data-cond="${escapeHtml(r.id)}" aria-pressed="${r.mark.kind === "conditional"}" title="${r.mark.kind === "conditional" ? "Take back your conditional +" : "Vote + on this one, conditional on the others"}" aria-label="Conditional + for ${escapeHtml(r.name)}">+</button>`)).join("");
  return `<div class="peek-keep joint-vote"><button type="button" class="primary" id="joint-all" aria-pressed="${o.allVoted}">${o.allVoted ? "Take back my votes" : "Vote for all together"}</button></div>`
    + (note ? `<p class="note" id="joint-note">${escapeHtml(note)}</p>` : "")
    + `<ul class="member-rows">${members}</ul>`
    + `<p class="caption" id="joint-help">Each vote here is only cast if another proposal in this group wins. Vote for all together to link them both ways; a proposal can show 0 votes until then.</p>`;
}

/** Mine: my phase, the proposals I voted for, and the sign-in row (`signIn`, markup, "" for none). */
export function mineViewHtml(o: { placements: number; phase: number; phases: boolean; rows: readonly MemberRow[]; signIn: string }): string {
  return (o.phases ? `<p class="mine-line" id="mine-line">${placedWords(o.placements, o.phase)}</p>` : "")
    + (o.rows.length ? `<ul class="member-rows" id="mine-rows">${o.rows.map((r) => rowHtml(r, false)).join("")}</ul>` : `<p class="empty">You have not voted for anything yet.</p>`)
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
