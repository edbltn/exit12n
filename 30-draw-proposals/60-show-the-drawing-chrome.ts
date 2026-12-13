// The drawing chrome, one menu at a time. Two tools in the toolbar: Add ▾, a button of fixed
// width naming what is armed ("Add : Bench", the name cut with an ellipsis), and Select. Add
// drops a plate below it, the Add menu: a search field over the presets' tree
// (59-group-the-presets: the six groups of neighbours, each with a swatch of its colour, the people in a group, the types
// each person is served by, with their pictures; objects and paths together). Wide, the tree is three columns and hovering a group
// shows what it holds in the next; under 900 px it is a sheet whose groups open in place at a
// tap. Searching flattens it to the matching types, then (unless one is exactly what was typed)
// offers the typed words in quotes · Add as object and · Add as path: a small grey create-your-own
// named as typed; the arrows walk it (Right opens, Left closes), Enter picks, Escape or a click
// elsewhere closes it, and the last group used opens next time. An Object arms Place, a Path arms
// Draw path. The selection has one panel in the
// rail, on one grid (a 56 px label column, 32 px controls, three type sizes, rows 8 px apart and
// groups 12): its picture and name (a name field for create-your-own of mine), by whom and its
// size as a caption under the name (the usage tip is said once in the status line); its type from the same
// tree and a place's shape or a line's width (a place's size and angle are the selection box's on
// the map; a line's width a slider from 0.1 m), and the note, mine to edit; at the foot the same
// Cast buttons on every drawing, mine or not (Eric, 2026-11-04: + is my upvote, already pressed on
// what I placed, − my downvote; pressing the other one switches my vote, pressing the pressed one
// takes it back; on mine, with no + left the drawing is hidden, never deleted, and a notice offers
// Undo; "Show again" on a hidden one of mine puts the + back; there is no Delete)
// and who is for it by name (a change to someone else's is saved as my own version). A drawing
// whose save failed says "not saved yet" in its card, and one notice beside the status line counts
// them ("2 drawings not saved yet") until they are saved. A thing that is there (65),
// selected, has the same card by the same code (cardHtml): "Here today" and its name, no note,
// type or shape, the same Cast row with + to keep it and − to remove it (each a vote on its
// removal, 40's voteOnThing), "For keeping it: n · Against keeping it: m", and who is for and
// against by name; nothing else (Eric, 2026-11-01: Remove and Move were redundant with − and +; a
// move-<kind> is still in the data, made by no button of this card).
// Since 2026-11-10 (mobile-minimal) the card leads with what a visitor needs: the name, one line of what it is, the
// vote (a big − and + with the count between them), Share, Details and ‹ › through the top proposals (86 sets them;
// a swipe across the card steps too); everything else above sits behind Details, closed on a phone.
// It renders from the tool's state and calls the tool.
import { Vector2, Vector3 } from "three";
import type { App } from "@show-the-ground/05-keep-the-app-state";
import type { Ground } from "@show-the-ground/00-show-the-ground";
import { PHONE, escapeHtml, renderKeepingFocus } from "@show-the-ground/70-lay-out-the-chrome";
import { mountDropdown, type Dropdown } from "@show-the-ground/65-drop-a-menu";
import { CUSTOM_TYPE_ID, MENU_IS_LIMITED, TYPES_BY_ID, WIDTH_LIMITS, isFixedSize, isOneSize, nameOf, sizeLimitsOf, type Kind, type Shape } from "@vote-on-proposals/10-define-proposal-types";
import { changeOf, hasSupport, lengthOf, netVotes, type Submission, type Vote } from "@vote-on-proposals/20-describe-a-submission";
import { listNames, shortName } from "@vote-on-proposals/35-name-the-voter";
import { polylineLength } from "./10-route-over-the-surface";
import { type DrawingTool, type Mode } from "./40-keep-the-drawing-state";
import type { PresetPictures } from "./58-picture-the-presets";
import { findNode, pathTo, presetTree, presetsOfKind, searchPresets, stepPresets, suggestedStyle, type PresetKey, type PresetNode } from "./59-group-the-presets";
import { pieceOf, thingName, type Thing } from "./65-pick-what-is-there";
import { countWords } from "./84-list-the-top-proposals";
import { openAddAt } from "./47-tell-a-tap";
import { sourcesLine } from "./66-find-the-park-things";
import { PhotoClient, photoRowHtml, takesPhoto } from "./88-attach-a-photo";
import { AREA, FEATURES } from "@show-the-ground/12-know-the-area";
import { clickOrTap, forTheHand } from "@show-the-ground/76-word-it-for-the-hand";
import { identifyTheVoter } from "@vote-on-proposals/30-identify-the-voter";
import { groupOfType } from "@vote-on-proposals/12-group-the-types";
import { RAISE_THE_SHEET, detailsNeedTheSheetOpen, holdSheetHeight } from "@show-the-ground/79-hold-the-sheet";
import { onAPhone, pointerNow, watchTheLayout } from "@show-the-ground/63-choose-the-layout";
import { askAreYouSure } from "@show-the-ground/82-ask-are-you-sure";
import { PANE_ICONS, dressRow, proposalRow, sectionHtml, switchRow, valueRow, voteHtml } from "@show-the-ground/78-build-a-pane";
import { modeButtonsHtml, pressWay, type Way } from "@show-the-ground/66-choose-how-to-select";
/** Whether this page's catalogue has paths (Riverside's has none). The Add menu's words are one set for every app
 *  (Eric, 11/24: the same menus everywhere); only this noun follows the catalogue. */
const HAS_PATHS = !MENU_IS_LIMITED;
/** How long the notice after a withdrawal shows its Undo shortcut: how long it is on screen, not a limit on Undo (the bar's
 *  Undo, #undo-action, brings it back whenever it is the step to undo). */
const NOTICE_MS = 5000;

const NARROW = PHONE;
/** How this page draws a card: the panes' system where the area has the panel (Exit 12N), the plate of before elsewhere. */
const CARD_STYLE: CardStyle = FEATURES.panel ? "pane" : "card";
/** A preset's name for the toolbar: without the leading "Add" ("Draw path : Bus lane"). */
const shortLabel = (label: string) => { const s = label.replace(/^add (an? )?/i, ""); return s.charAt(0).toUpperCase() + s.slice(1); };
const TREE = presetTree();
/** Where the Add menu's last open groups are kept between visits. */
const OPEN_KEY = "exit12n.add-menu.open";
/** What a first visit shows (Eric, 2026-11-23, "keep it short on a phone"): on a phone the sheet's first level (the people,
 *  and the types that stand on their own), every person shut, the search above them; on a desk the first person open, so
 *  their types stand in the column beside it. */
const firstShown = (): string[] => { const first = TREE.find((n) => !n.typeId); return window.matchMedia(NARROW).matches || !first ? [] : [first.key]; };
/** Whether the menu is one level (twelve types or fewer: Riverside's). */
const FLAT = TREE.every((n) => !!n.typeId);
const keptOpen = (): string[] => {
  try { const v = JSON.parse(localStorage.getItem(OPEN_KEY) ?? "null") as unknown; return Array.isArray(v) && v.every((k) => typeof k === "string" && findNode(TREE, k)) ? v as string[] : firstShown(); } catch { return firstShown(); }
};
const rowId = (n: PresetNode) => (n.suggest ? `preset-suggest-${n.key.slice(2)}` : n.typeId ? `preset-${n.typeId}` : `group-${n.key.replace(/:/g, "-")}`);
/** Whether a type row is an object or a path (Eric, 11/24: "icons showing whether an item is an object or a path"). */
const kindIcon = (kind: Kind | undefined) => (kind ? `<span class="kind-icon" data-kind="${kind}" role="img" aria-label="${kind === "line" ? "a path" : "an object"}" title="${kind === "line" ? "A path" : "An object"}">${kind === "line" ? PANE_ICONS.path : PANE_ICONS.object}</span>` : "");
const swatch = (n: PresetNode) => (n.colour ? `<span class="swatch" style="background:${n.colour}" aria-hidden="true"></span>` : "");

/** Whether the drawing shortcuts (Backspace, Delete, Escape) apply with the focus where it is: on the page itself
 *  or the canvas, never in a text field, a button or anything editable (Backspace there edits text, as it should). */
export function shortcutsApplyTo(target: { tagName?: string; isContentEditable?: boolean } | null): boolean {
  if (!target) return true;
  const tag = target.tagName?.toUpperCase();
  return (tag === "BODY" || tag === "CANVAS") && !target.isContentEditable;
}
/** Which of Undo and Redo a key press asks for: Cmd/Ctrl+Z undo, Cmd/Ctrl+Shift+Z or Cmd/Ctrl+Y redo; null for any
 *  other key (Alt held is never one). */
export function undoKeyOf(ev: { key: string; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }): "undo" | "redo" | null {
  if (!(ev.ctrlKey || ev.metaKey) || ev.altKey) return null;
  const k = ev.key.toLowerCase();
  if (k === "z") return ev.shiftKey ? "redo" : "undo";
  if (k === "y" && !ev.shiftKey) return "redo";
  return null;
}
/** Whether Undo and Redo's keys apply with the focus where it is: as the other shortcuts (the page or the canvas), and
 *  also on a button (the card's +, the Undo button itself: Cmd/Ctrl+Z means nothing to a button), never in a text
 *  field, where it undoes the typing, as it should. */
export function undoKeysApplyTo(target: { tagName?: string; isContentEditable?: boolean } | null): boolean {
  return shortcutsApplyTo(target) || (target?.tagName?.toUpperCase() === "BUTTON" && !target.isContentEditable);
}
/** What the notice says when my + on mine is taken back (`dir` 0) or switched to my − (`dir` −1), said before the store
 *  answers (from the drawing as it stands and my vote on it): Hidden when no + but mine is on it, else what becomes
 *  of my +. */
export function withdrawWordsBefore(s: Pick<Submission, "votes" | "conditionalVotes">, myVote: -1 | 0 | 1, dir: 0 | -1 = 0): string {
  if (!(s.conditionalVotes ?? 0) && s.votes.filter((v) => v.dir === 1).length - (myVote === 1 ? 1 : 0) <= 0) return "Hidden: your + is gone";
  return dir === -1 ? "Your + is now a −" : "Your + is taken back";
}
/** Show a notice, then wait for the write it announces: the notice is up before the store answers, and a refusal takes
 *  it down again (and is passed on). */
export async function noticeFirst<T>(words: string, show: (words: string) => void, clear: () => void, write: () => Promise<T>): Promise<T> {
  show(words);
  try { return await write(); } catch (e) { clear(); throw e; }
}
/** The standing notice: the drawings not saved yet, and that the votes API is not answering (the memory store is
 *  the buffer then); empty when everything is saved through the API. */
export function noticeText(storeKind: "api" | "memory", unsaved: number): string {
  const n = unsaved === 1 ? "1 proposal not saved yet" : `${unsaved} proposals not saved yet`;
  // nothing the visitor did is waiting: nothing is said (never "Offline")
  if (!unsaved) return "";
  return storeKind === "memory" ? `${n} · ${unsaved === 1 ? "it" : "they"} will be sent when the server is back` : `${n} · trying again`;
}

/** What a card in the rail shows. The proposal card and the here-today card are this one shape, drawn by cardHtml
 *  (every string is markup, already escaped): first what a visitor needs (the name, one line of what it is, the vote
 *  with the count between − and +, Share, Details and the steps through the top proposals), then, behind Details,
 *  everything else (mobile-minimal, 2026-11-10). */
export interface CardView {
  /** The 28 px picture, or "" (an empty square keeps the title's edge). */
  icon: string;
  eyebrow: string;
  /** The name: a line, or the create-your-own name field. */
  name: string;
  /** One line of what it is, under the name (the author's note, else the type's description), or "". */
  line: string;
  /** The caption under the name: by whom and the size ("By Maya · 0.9 m radius, square"), or "". */
  meta: string;
  /** The shaping rows (type, shape or width; 60's `fieldRow`), or "". */
  fields: string;
  /** The size rows (Width and Length sliders), kept outside Details so a phone shows them, or "". */
  size?: string;
  /** The Note row, or "" for none (a thing that is there has no note; nor has someone else's drawing without one). */
  note: string;
  /** A row over the Cast row (hidden, "Show again"), or "". */
  hint: string;
  /** What editing this drawing will do, visible even in the phone’s collapsed sheet. */
  editHint?: string;
  /** A Copy button in the header (a drawing's card: place another like it). */
  copy?: boolean;
  /** Its group, a datum: the swatch and the group's name in the pane's quiet line. */
  group?: { label: string; color: string };
  /** The Cast row: − and +, then the net and the tally's parts ("1&nbsp;for · 0&nbsp;against"), right-aligned. */
  cast: { downPressed: boolean; downDisabled: boolean; downTitle: string; downAria: string; upPressed: boolean; upTitle: string; upAria: string; net: number; tally: string };
  /** Who is for and who against, by name ("" for nobody), with their words ("For", "For keeping it"). */
  names: { forWord: string; supporters: string; againstWord: string; opponents: string };
  /** "Other proposals": the other proposals at this spot (the cluster's, and those whose footprints overlap), as markup, or "". */
  others?: string;
  /** The card's own actions: Share (a drawing with a link), Previous and Next (through the top proposals), and whether
   *  Details is open. */
  nav?: CardNav;
}
/** What a press on the card's + or − does for a drawing: cast (`dir` the vote to write), withdraw (take my + back, or turn
 *  it into my −: the drawing is mine and carries my +, or is not saved yet), or ask first. Taking the + off an object I
 *  placed takes the object off the map with it, so + asks "Remove your vote?" before it does (Eric, 2026-11-21); the −
 *  and everyone else's presses are as they were. */
export type Press = { do: "cast"; dir: 1 | -1 | 0 } | { do: "withdraw"; dir: 0 | -1 } | { do: "ask" };
export function castPress(which: "up" | "down", f: { mine: boolean; myVote: -1 | 0 | 1; provisional: boolean }): Press {
  const carries = f.mine && (f.myVote === 1 || f.provisional);
  if (which === "up") return carries ? { do: "ask" } : { do: "cast", dir: f.myVote === 1 ? 0 : 1 };
  return carries ? { do: "withdraw", dir: f.provisional ? 0 : -1 } : { do: "cast", dir: f.myVote === -1 ? 0 : -1 };
}
/** The line under "Remove your vote?": what taking the + back does to the object, as the notice after it says (and
 *  withdrawWordsBefore decides): hidden with it while no one else is for it, dropped if it is not saved yet, kept with
 *  only my + gone otherwise; Undo (the bar's too, whenever) puts it back. */
export function removeVoteLine(s: Pick<Submission, "votes" | "conditionalVotes">, myVote: -1 | 0 | 1, provisional: boolean): string {
  const undo = `Undo brings it back.`;
  if (provisional) return `It is not saved yet, so it is dropped. ${undo}`;
  return withdrawWordsBefore(s, myVote).startsWith("Hidden") ? `The object you placed is hidden with it. ${undo}` : "Your + is taken back. The object stays, as others are for it.";
}
/** Which of the card's actions show, and whether Details is open (closed on a phone at first, open on a desk). */
export interface CardNav { share: boolean; steps: boolean; detailsOpen: boolean }
const NO_NAV: CardNav = { share: false, steps: false, detailsOpen: true };
/** One of the other proposals at a selected drawing's spot (Eric, 2026-11-04: the cluster's others belong in the
 *  proposal's card). */
export interface OtherHere { id: string; name: string; net: number; color: string }
/** The "Other proposals" rows: each a button that selects that drawing; "" when there is none. */
export function othersHereHtml(others: readonly OtherHere[], as: CardStyle = "card"): string {
  if (!others.length) return "";
  if (as === "pane") return sectionHtml({ label: "Other proposals here", id: "others-here", rows: others.map((o) => proposalRow({ cls: "other", attrs: `data-id="${escapeHtml(o.id)}" title="Open it"`, color: o.color, name: o.name, count: `${o.net > 0 ? "+" : ""}${o.net}` })) });
  const rows = others.map((o) => `<button type="button" class="row other" data-id="${escapeHtml(o.id)}" title="Select it"><span class="swatch" style="background:${escapeHtml(o.color)}"></span><span class="name">${escapeHtml(o.name)}</span><span class="n net">${o.net > 0 ? "+" : ""}${o.net}</span></button>`).join("");
  return `<div class="group others-here" id="others-here"><div class="eyebrow">Other proposals</div><div class="rows list">${rows}</div></div>`;
}
const nb = (s: string) => s.replace(/ /g, "&nbsp;");
/** Who voted one way, by name (35-name-the-voter.ts fills the names in): "Amber Capybara, Maya and 2 more". */
const namedVoters = (votes: readonly Vote[], dir: 1 | -1) => listNames(votes.filter((v) => v.dir === dir && v.name).map((v) => shortName(v.name!)));
/** One row of the card's grid: a 56 px label cell (a caption; a `<label>` when `forId` names its field) and a control
 *  cell that runs to the card's right edge. */
export function fieldRow(label: string, control: string, opts: { forId?: string; attrs?: string; cls?: string } = {}): string {
  const cell = opts.forId ? `<label class="label" for="${opts.forId}">${label}</label>` : `<span class="label">${label}</span>`;
  return `<div class="field${opts.cls ? ` ${opts.cls}` : ""}"${opts.attrs ? ` ${opts.attrs}` : ""}>${cell}<div class="control">${control}</div></div>`;
}
/** How a card is drawn: "card", the plate of before (an area without the panel: Riverside), or "pane", the panes' one
 *  system (78: the window's header names it, so it has no head; value rows, sections, the vote, a row of buttons). */
export type CardStyle = "card" | "pane";
/** The same row in the panes' system: a value row, its label the field's own where `forId` names one. */
function paneFieldRow(label: string, control: string, opts: { forId?: string; attrs?: string; cls?: string } = {}): string {
  return valueRow({ key: label, valueHtml: control, forId: opts.forId, attrs: opts.attrs, cls: opts.cls });
}
/** The row builder a style draws its fields with. */
const rowFor = (as: CardStyle): typeof fieldRow => (as === "pane" ? paneFieldRow : fieldRow);
/** A card: the head (picture, name, its one line, ×), the hidden row on a hidden one of mine, the vote (a big − and +
 *  with the count between them; my vote shows pressed, filled in its colour), the actions (‹, Share, Details, ›), then
 *  Details: the eyebrow, the by-whom-and-size caption, the tally, the shaping rows, the note, Copy, who is for and
 *  against, and the other proposals here. */
export function cardHtml(v: CardView): string {
  const c = v.cast, nav = v.nav ?? NO_NAV;
  const people = [
    v.names.supporters ? `<div class="caption" id="supporters">${v.names.forWord}: ${escapeHtml(v.names.supporters)}</div>` : "",
    v.names.opponents ? `<div class="caption" id="opponents">${v.names.againstWord}: ${escapeHtml(v.names.opponents)}</div>` : "",
    v.others ?? "",
  ].join("");
  const vote = `<div class="vote" id="cast" role="group" aria-label="Your vote">
        <button type="button" class="down" id="cast-down" aria-pressed="${c.downPressed}" ${c.downDisabled ? "disabled" : ""} title="${c.downTitle}" aria-label="${c.downAria}">−</button>
        <span class="count" id="cast-count" aria-live="polite" title="${c.tally.replace(/&nbsp;/g, " ")}">${countWords(c.net)}</span>
        <button type="button" class="up" id="cast-up" aria-pressed="${c.upPressed}" title="${c.upTitle}" aria-label="${c.upAria}">+</button>
      </div>`;
  const actions = `<div class="card-actions">`
    + (nav.steps ? `<button type="button" class="textbtn step" id="card-prev" title="The proposal before it in the top list" aria-label="Previous proposal">‹</button>` : "")
    + (nav.share ? `<button type="button" class="textbtn" id="share" title="Share a link to it">Share</button>` : "")
    + `<button type="button" class="textbtn" id="card-details-button" aria-expanded="${nav.detailsOpen}" aria-controls="card-details">Details</button>`
    + (nav.steps ? `<button type="button" class="textbtn step" id="card-next" title="The next proposal in the top list" aria-label="Next proposal">›</button>` : "")
    + `</div>`;
  return `
      <div class="head">
        ${v.icon || `<span class="preset-icon" aria-hidden="true"></span>`}
        <div class="title">${v.name}${v.line ? `<div class="what">${v.line}</div>` : ""}</div>
        <button type="button" class="close" id="close" title="Close" aria-label="Close the selection">×</button>
      </div><!-- /head -->
      ${v.editHint ? `<div class="caption peek-keep">${escapeHtml(v.editHint)}</div>` : ""}
      ${v.hint ? `<div class="group">${v.hint}</div>` : ""}
      ${vote}
      ${actions}
      ${v.size ? `<div class="group" id="card-size">${v.size}</div>` : ""}
      <div class="card-details" id="card-details"${nav.detailsOpen ? "" : " hidden"}>
      <div class="group"><div class="eyebrow">${v.eyebrow}</div>${v.meta ? `<div class="meta">${v.meta}</div>` : ""}<div class="tally">${c.tally}</div></div>
      ${v.fields ? `<div class="group">${v.fields}</div>` : ""}
      ${v.note ? `<div class="group">${v.note}</div>` : ""}
      ${v.copy ? `<div class="group"><button type="button" class="textbtn copy" id="copy" title="Place another like it: the next click on the map puts down a copy of yours (Escape cancels)">Copy</button></div>` : ""}
      ${people ? `<div class="people">${people}</div>` : ""}
      </div>`;
}
/** The same view in the panes' one system (Eric, 2026-11-21): no head (the window's header carries the name) and no
 *  close of its own. In order: one sentence of what it is; a quiet line (its group's swatch and name, what kind of
 *  thing it is when that says something, by whom and how big); a hidden row or the area's help when there is one; the
 *  vote (− count +, its tally beside it), the view's primary action; on the same line Share, Copy and Details, the same button as − and + (a row of its own only for Previous and Next); and behind
 *  Details the sections What it is (the name of a create-your-own, the shaping fields, the note), People (who is for and
 *  against) and Other proposals here. A phone keeps the vote at the sheet's foot (79's order), so it never moves. */
export function paneCardHtml(v: CardView): string {
  const c = v.cast, nav = v.nav ?? NO_NAV;
  const nameField = /^<input /.test(v.name) ? v.name : "";
  // "Proposal" and "Route proposal" say nothing the sentence above them has not; "Here today" and "hidden" do
  const kind = v.eyebrow.replace(/^(Route proposal|Proposal)( · )?/, "");
  const group = v.group ? `<span class="swatch" style="background:${escapeHtml(v.group.color)}" aria-hidden="true"></span>${escapeHtml(v.group.label)}` : "";
  const meta = [group, kind, v.meta].filter(Boolean).join(" · ");
  const help = /<div class="caption help" id="area-help">([\s\S]*?)<\/div>/.exec(v.hint);
  const hidden = help ? v.hint.replace(help[0], "") : v.hint;
  const people = sectionHtml({ label: "People", id: "card-people", rows: [
    v.names.supporters ? valueRow({ key: v.names.forWord, valueHtml: escapeHtml(v.names.supporters), id: "supporters" }) : "",
    v.names.opponents ? valueRow({ key: v.names.againstWord, valueHtml: escapeHtml(v.names.opponents), id: "opponents" }) : "",
  ] });
  // with nothing behind it (a thing that is there, nobody yet for or against), Details is not drawn
  const details = sectionHtml({ label: "What it is", id: "card-fields", rows: [nameField ? paneFieldRow("Name", nameField) : "", v.fields, v.note] }) + people + (v.others ?? "");
  const vote = voteHtml({
    id: "cast", cls: "peek-keep",
    down: { id: "cast-down", pressed: c.downPressed, disabled: c.downDisabled, title: c.downTitle, aria: c.downAria },
    up: { id: "cast-up", pressed: c.upPressed, title: c.upTitle, aria: c.upAria },
    count: { id: "cast-count", text: countWords(c.net), title: c.tally.replace(/&nbsp;/g, " ") },
    tally: { id: "cast-tally", html: c.tally },
    more: [
      ...(nav.share ? [{ id: "share", icon: PANE_ICONS.link, title: "Share a link to it", aria: "Share a link to it" }] : []),
      ...(v.copy ? [{ id: "copy", icon: PANE_ICONS.copy, title: "Copy: place another like it; the next click on the map puts down a copy of yours (Escape cancels)", aria: "Copy: place another like it" }] : []),
      ...(details ? [{ id: "card-details-button", icon: PANE_ICONS.chevron, title: "Details", aria: "Details", attrs: `aria-expanded="${nav.detailsOpen}" aria-controls="card-details"` }] : []),
    ],
  });
  const actions = nav.steps
    ? `<div class="pane-actions" id="card-actions">`
      + `<button type="button" class="btn step" id="card-prev" title="The proposal before it in the top list" aria-label="Previous proposal">${PANE_ICONS.prev}</button>`
      + `<button type="button" class="btn step" id="card-next" title="The next proposal in the top list" aria-label="Next proposal">${PANE_ICONS.next}</button>`
      + `</div>`
    : "";
  return (v.line ? `<p class="pane-lead peek-keep" id="card-what">${v.line}</p>` : "")
    + (meta ? `<p class="pane-hint peek-keep" id="card-meta">${meta}</p>` : "")
    + (v.editHint ? `<p class="pane-hint peek-keep" id="card-edit-hint">${escapeHtml(v.editHint)}</p>` : "")
    + (help ? `<p class="pane-hint" id="area-help">${help[1]}</p>` : "")
    + sectionHtml({ id: "card-hidden", rows: [hidden] })
    + vote + actions
    + sectionHtml({ id: "card-size", rows: [v.size ?? ""] })
    + (details ? `<div class="pane-part card-details" id="card-details"${nav.detailsOpen ? "" : " hidden"}>${details}</div>` : "");
}
/** The here-today card of a thing that is there: "Here today", its name, the Cast row (its removal's votes read as keep
 *  (−) and remove (+); my vote as the card shows it, `myVote`: +1 keep, −1 remove), the tally and who is for and against. */
/** A park facility's or building's caption: where it stands and what it is paved or built of. */
function parkMeta(t: Thing): string {
  const bits = t.kind === "building" ? [t.use, t.builtYear ? `built ${t.builtYear}` : null, t.heightM ? `${t.heightM.toFixed(0)} m tall` : null] : [t.place, t.surface?.toLowerCase()];
  return bits.filter(Boolean).join(" · ");
}
/** The card's Type and Source rows for a thing the park's file found (66): what it is, and which sources show it. */
function parkFields(t: Thing, as: CardStyle = "card"): string {
  const fieldRow = rowFor(as);
  if (!t.sources) return "";
  const type = t.kind === "building" ? t.use ?? "Building" : t.label[0]!.toUpperCase() + t.label.slice(1);
  return fieldRow("Type", `<span class="grow" id="thing-type">${escapeHtml(type)}</span>`) + fieldRow("From", `<span class="grow" id="thing-source">${escapeHtml(sourcesLine(t))}</span>`);
}
export function thingCardHtml(t: Thing, removal: Submission | null, myVote: -1 | 0 | 1, icon: string, nav: CardNav = NO_NAV, as: CardStyle = "card"): string {
  const votes = removal?.votes ?? [];
  const keep = votes.filter((v) => v.dir === -1).length, remove = votes.length - keep;
  const road = t.kind === "road";
  return (as === "pane" ? paneCardHtml : cardHtml)({
    icon, eyebrow: "Here today", name: `<div class="name">${escapeHtml(thingName(t, { part: false }))}</div>`, meta: escapeHtml(pieceOf(t) ?? parkMeta(t)), fields: parkFields(t, as), note: "", hint: "",
    line: road ? "Here today: + keeps it open, − closes it to cars" : "Here today: + keeps it, − removes it", nav: { ...nav, share: false },
    cast: {
      downPressed: myVote === -1, downDisabled: false, downTitle: road ? "Close it to cars" : "Remove it", downAria: `${road ? "Vote to close it to cars" : "Vote to remove it"}, ${remove} so far`,
      upPressed: myVote === 1, upTitle: road ? "Keep it open" : "Keep it", upAria: `${road ? "Vote to keep it open" : "Vote to keep it"}, ${keep} so far`,
      net: keep - remove, tally: `${nb(`For: ${keep}`)} · ${nb(`Against: ${remove}`)}`, // "For"/"Against", not "keeping it" (Eric, 11/4)
    },
    names: { forWord: "For", supporters: namedVoters(votes, -1), againstWord: "Against", opponents: namedVoters(votes, 1) },
  });
}

/** What the card needs to know of a drawing besides the drawing itself (the tool's answers, and the type switcher's
 *  state). */
export interface CardFacts {
  mine: boolean; editable: boolean; shapeable: boolean; myVote: -1 | 0 | 1; provisional: boolean; unsaved: boolean;
  displayedScore?: number; inherited?: number; othersVoted?: boolean;
  unsavedWhy?: string | null;
  /** The type switcher's tree shown, and which of its people is open. */
  typesShown?: boolean; popupOpen?: string | null;
  /** The other proposals at this spot, for the "Other proposals" rows. */
  others?: readonly OtherHere[];
  /** A type that takes a photo (a ponding report): its photo's address if it has one, whether I may add one, and one on its way. */
  photo?: { url: string | null; canAdd: boolean; busy: boolean };
}
/** One line of help an area gives a type (its file's `help`): the tree reports carry the caveat about where trees can go. */
export function helpFor(typeId: string): string | null {
  return /^tree-/.test(typeId) ? AREA?.help?.tree ?? null : null;
}
/** The panel's type: a button that shows the same tree under it (the people who serve a type of the selection's kind, in their
 *  groups' colours, then their types; a tap opens a person), the selection's own person open at first. */
function typeSwitcher(s: Submission, f: CardFacts, icon: (typeId: string) => string, as: CardStyle = "card"): string {
  const fieldRow = rowFor(as);
  const people = presetsOfKind(TREE, s.kind);
  const label = escapeHtml(TYPES_BY_ID.get(s.typeId)?.label ?? s.typeId);
  const rows = (nodes: PresetNode[]): string => nodes.map((n) => n.typeId
    ? `<button type="button" class="row type ${n.typeId === s.typeId ? "active" : ""}" data-type="${n.typeId}">${icon(n.typeId)}<span class="name">${escapeHtml(n.label)}</span></button>`
    : `<button type="button" class="row group ${f.popupOpen === n.key ? "open" : ""}" data-key="${n.key}" aria-expanded="${f.popupOpen === n.key}">${swatch(n)}<span class="name">${escapeHtml(n.label)}</span><span class="more" aria-hidden="true">›</span></button>${f.popupOpen === n.key ? `<div class="kids">${rows(n.children)}</div>` : ""}`).join("");
  return fieldRow("Type", `<button type="button" class="type-button" id="pop-type" aria-expanded="${!!f.typesShown}"><span class="name">${label}</span>${PANE_ICONS.down}</button>`)
    + (f.typesShown ? `<div class="${as === "pane" ? "pane-part " : ""}type-tree" id="pop-types">${rows(people)}</div>` : "");
}
/** The values a size slider can take: from `min` to `max`, 0.1 m apart under 5 m and 0.5 m apart above, the last one the
 *  maximum itself. The slider moves over these by index (its own step is 1), so the arrow keys take one stop each. */
export function sizeStops(min: number, max: number): number[] {
  const out: number[] = [];
  for (let v = min; v < max - 1e-9; v = Math.round((v + (v < 5 - 1e-9 ? 0.1 : 0.5)) * 10) / 10) out.push(v);
  out.push(max);
  return out;
}
/** A size slider (the line Width's look) with its value beside it in metres; the value is a number field, so tapping it
 *  types an exact size. The slider's index runs over `sizeStops`; `data-min` and `data-max` are the type's own limits. */
function sizeSlider(id: string, label: string, v: number, lim: { min: number; max: number }): string {
  const stops = sizeStops(lim.min, lim.max);
  let at = 0;
  stops.forEach((s, i) => { if (Math.abs(s - v) < Math.abs(stops[at]! - v)) at = i; });
  return `<input id="${id}" class="size" type="range" min="0" max="${stops.length - 1}" step="1" value="${at}" data-min="${lim.min}" data-max="${lim.max}" aria-label="${label} in metres" aria-valuetext="${v.toFixed(1)} m">`
    + `<span class="qty"><input id="${id}-n" type="number" inputmode="decimal" min="${lim.min}" max="${lim.max}" step="0.1" value="${v.toFixed(1)}" aria-label="${label} in metres, exact">&nbsp;m</span>`;
}
/** The shaping rows: its type, and a place's shape (two equal halves) or a line's width (a slider from 0.1 m, its value
 *  at the right); a place's size and angle are the selection box's on the map, with its own readouts. On someone
 *  else's drawing a change is saved as my own version. */
export function shapeFields(s: Submission, f: CardFacts, icon: (typeId: string) => string = () => "", as: CardStyle = "card"): string {
  const fieldRow = rowFor(as);
  if (s.kind === "line") {
    const lim = sizeLimitsOf(s.typeId, "line"); // the type's own smallest and largest (10's proposal-sizes.json)
    return typeSwitcher(s, f, icon, as) + fieldRow("Width", `<input id="pop-wn" type="range" min="${lim.min}" max="${lim.max}" step="0.1" value="${+s.widthM.toFixed(1)}"><output id="pop-wn-out" for="pop-wn" class="qty">${s.widthM.toFixed(1)}&nbsp;m</output>`, { forId: "pop-wn" });
  }
  // a fixed-size object (a fountain, a bench, a bin) has no shape or size to change (Eric, 2026-11-16); nor has a type
  // with one size (a signal pole)
  if (isFixedSize(s.typeId) || isOneSize(s.typeId)) return typeSwitcher(s, f, icon, as);
  // a square's width (W, across its turned frame) and length (L, along it): different, it is a rectangle (Eric, 2026-11-04)
  // a side goes from the kind's smallest (a bench's depth is its shorter side) to the type's largest
  return typeSwitcher(s, f, icon, as) + fieldRow("Shape", `<span class="segs"><button type="button" class="seg" id="pop-circle" role="radio" aria-checked="${s.shape !== "square"}">${PANE_ICONS.circle}Circle</button><button type="button" class="seg" id="pop-square" role="radio" aria-checked="${s.shape === "square"}">${PANE_ICONS.square}Square</button></span>`,
    { attrs: `role="radiogroup" aria-label="Shape"` });
}
/** The size rows of an object (not a drawn path, which has its one Width): a Width and a Length slider, the same for every
 *  type that may be sized, each from the kind's smallest to the type's largest. A square's two are its own sides; a circle
 *  has one size, so its two sliders move together (a circle is as long as it is wide). "" for a fixed-size object. */
export function sizeFields(s: Submission, as: CardStyle = "card"): string {
  if (s.kind !== "point" || isFixedSize(s.typeId) || isOneSize(s.typeId)) return "";
  const fieldRow = rowFor(as);
  const lim = { min: WIDTH_LIMITS.point.min, max: sizeLimitsOf(s.typeId, "point").max };
  const l = s.shape === "square" ? lengthOf(s) : s.widthM;
  return fieldRow("Width", sizeSlider("pop-w", "Width", s.widthM, lim), { forId: "pop-w" }) + fieldRow("Length", sizeSlider("pop-l", "Length", l, lim), { forId: "pop-l" });
}
/** The selection's card for a drawing (cardHtml): the eyebrow (what it is, not saved yet, hidden), its name, by whom and
 *  its size as one caption, the shaping rows when it may be shaped, the Note row (mine to edit; someone else's only when
 *  there is one), the Hidden row with Show again on a hidden one of mine, the Cast row and who is for and against. */
/** The card's one line: the author's note (its first line), else what the type is; a change to what's there says what
 *  it would do. Plain text (the caller escapes it). */
export function oneLineOf(sel: Pick<Submission, "typeId" | "authorName">): string {
  // never the author's note: it shows behind Details only (Eric, 2026-11-16: a spoken description is the note, and it appears when he taps Details)
  const change = changeOf(sel.typeId);
  if (change) return change.action === "remove" ? (change.kind === "road" ? "Proposed: close this road to cars" : "Proposed: remove what is here today") : "Proposed: move what is here today";
  if (sel.typeId === CUSTOM_TYPE_ID) return sel.authorName ? `Proposed by ${sel.authorName}` : "Someone's own idea";
  return TYPES_BY_ID.get(sel.typeId)?.description.replace(/\.$/, "") ?? "";
}
/** How many characters of a proposal's note the proposal view shows before it cuts the rest (Eric, 11/21: it wraps, up to about 500). */
export const NOTE_SHOWN_CHARS = 500;
/** The note as the proposal view shows it: whole up to NOTE_SHOWN_CHARS, else cut at the last word boundary within that with an ellipsis
 *  (a single word longer than the limit is cut hard). Plain text (the caller escapes it). */
export function noteShown(note: string): string {
  if (note.length <= NOTE_SHOWN_CHARS) return note;
  const head = note.slice(0, NOTE_SHOWN_CHARS), edge = /\s/.test(note[NOTE_SHOWN_CHARS] ?? "") ? head.length : head.search(/\s\S*$/);
  return `${(edge > 0 ? head.slice(0, edge) : head).trimEnd()}…`;
}
export function proposalCardHtml(sel: Submission, f: CardFacts, icon: (typeId: string) => string = () => "", nav: CardNav = NO_NAV, as: CardStyle = "card"): string {
  const fieldRow = rowFor(as);
  const { mine, editable, myVote, provisional, unsaved } = f;
  const up = sel.votes.filter((v) => v.dir === 1).length, dn = sel.votes.length - up;
  // a change to what's there (a removal or a move) keeps the thing's type and size; a + on a removal is against keeping it
  const change = changeOf(sel.typeId), removal = change?.action === "remove";
  const size = sel.kind === "line" ? `${nb(`${polylineLength(sel.coords).toFixed(0)} m`)} long, ${nb(`${sel.widthM.toFixed(1)} m`)} wide` : sel.shape === "square" && Math.abs(lengthOf(sel) - sel.widthM) >= 0.05 ? `${nb(`${sel.widthM.toFixed(1)} × ${lengthOf(sel).toFixed(1)} m`)} rectangle` : `${nb(`${(sel.widthM / 2).toFixed(1)} m`)} radius, ${sel.shape === "square" ? "square" : "circle"}`;
  const custom = sel.typeId === CUSTOM_TYPE_ID && editable;
  const note = editable
    ? fieldRow("Note", `<textarea id="note" rows="2" maxlength="500" placeholder="What goes here, and why?">${escapeHtml(sel.note ?? "")}</textarea>`, { forId: "note", cls: "note" })
    : sel.note ? fieldRow("Note", `<div class="description"${sel.note.length > NOTE_SHOWN_CHARS ? ` title="${escapeHtml(sel.note)}"` : ""}>${escapeHtml(noteShown(sel.note))}</div>`, { cls: "note" }) : "";
  const group = groupOfType(sel.typeId);
  return (as === "pane" ? paneCardHtml : cardHtml)({
    icon: icon(sel.typeId),
    group: { label: group.label, color: group.color },
    eyebrow: `${change ? `Here today · ${removal ? "removal" : "move"}` : sel.kind === "line" ? "Route proposal" : "Proposal"}${!unsaved && !provisional && !hasSupport(sel) ? " · hidden (no +)" : ""}`,
    // a drawing whose save failed says so where it shows, under its name
    line: `${unsaved ? `<span id="unsaved" title="${escapeHtml(f.unsavedWhy ?? "")}">not saved yet</span> · ` : ""}${escapeHtml(oneLineOf(sel))}`,
    nav: { ...nav, share: nav.share && !provisional },
    name: custom ? `<input id="pop-name" class="name" maxlength="60" aria-label="Name" placeholder="What is it?" value="${escapeHtml(sel.label ?? "")}">` : `<div class="name">${escapeHtml(nameOf(sel))}</div>`,
    meta: `${sel.authorName ? `By ${escapeHtml(sel.authorName)} · ` : ""}${size}`,
    fields: (f.shapeable && !change ? shapeFields(sel, f, icon, as) : "") + (f.photo ? photoRowHtml(f.photo) : ""),
    size: f.shapeable && !change ? sizeFields(sel, as) : "",
    note,
    copy: !change && !provisional,
    editHint: f.othersVoted && mine ? "Others have voted on this, so your changes make a new proposal." : undefined,
    hint: (helpFor(sel.typeId) ? `<div class="caption help" id="area-help">${escapeHtml(helpFor(sel.typeId)!)}</div>` : "") + (mine && !provisional && !hasSupport(sel) ? fieldRow("Hidden", `<span class="grow">No + is left on it</span><button type="button" class="textbtn" id="show-again">Show again</button>`, { attrs: `id="hidden-hint"` }) : ""),
    // + is my upvote and − my downvote on every drawing, mine too (Eric, 2026-11-04); the pressed one takes my vote back
    // (on mine, with no + left it is hidden, Undo brings it back); one of mine not saved yet is dropped by its −
    cast: {
      downPressed: !provisional && myVote === -1, downDisabled: false,
      downTitle: provisional ? "Drop it (it is not saved yet)" : myVote === -1 ? "Take your vote back" : removal ? "Keep it" : "Vote against",
      downAria: `${provisional ? "Drop it, it is not saved yet" : myVote === -1 ? "Take your vote back" : removal ? "Vote to keep it" : "Vote against"}, ${dn} so far`,
      upPressed: myVote === 1, upTitle: myVote === 1 ? "Take your vote back" : removal ? "Remove it" : "Vote for",
      upAria: `${myVote === 1 ? "Take your vote back" : removal ? "Vote to remove it" : "Vote for"}, ${up} so far`,
      net: f.displayedScore ?? netVotes(sel),
      tally: (removal ? `${nb(`Against keeping it: ${up}`)} · ${nb(`For keeping it: ${dn}`)}` : `${up}&nbsp;for · ${dn}&nbsp;against`) + (f.inherited ? ` · ${f.inherited} linked` : ""),
    },
    others: othersHereHtml(f.others ?? [], as),
    names: provisional ? { forWord: "", supporters: "", againstWord: "", opponents: "" }
      : { forWord: removal ? "Against keeping it" : "For", supporters: namedVoters(sel.votes, 1), againstWord: removal ? "For keeping it" : "Against", opponents: namedVoters(sel.votes, -1) },
  });
}
/** One row of the list a click opens where several proposals lie under it: its swatch (in the proposal's colour; none
 *  for a thing that is there), its type, its author, its net; a thing that is there says "Here today". */
export interface PickItem { id: string; colour: string | null; type: string; author: string | null; net: number; hereToday?: boolean }
/** The list at the pointer of everything under a click, in the order given (the nearest or topmost first). */
export function pickListHtml(items: readonly PickItem[]): string {
  const rows = items.map((it) => `<button type="button" class="row" role="menuitem" data-id="${escapeHtml(it.id)}">${it.colour ? `<span class="swatch" style="background:${escapeHtml(it.colour)}" aria-hidden="true"></span>` : `<span class="swatch here" aria-hidden="true"></span>`}<span class="name">${escapeHtml(it.type)}</span><span class="who">${it.hereToday ? "Here today" : escapeHtml(it.author ?? "")}</span><span class="n">${it.hereToday ? "" : `${it.net > 0 ? "+" : it.net < 0 ? "−" : ""}${Math.abs(it.net)}`}</span></button>`).join("");
  return `<div class="eyebrow" id="pick-title">${items.length} here</div><div role="menu" aria-labelledby="pick-title">${rows}</div>`;
}

/** The usage tip a first selection says once per page view in the status line (the box and the line's handles), and
 *  that the card no longer carries. */
export function selectionTip(kind: Submission["kind"]): string {
  return kind === "line" ? "Drag the line to bend it; drag an end to extend it" : "The box moves it; its corners size it and its knob turns it";
}

export class DrawingChrome {
  private readonly presets = Object.assign(document.createElement("div"), { className: "presets", id: "presets" });
  private dropdown!: Dropdown;
  private readonly card = Object.assign(document.createElement("div"), { className: "plate card", id: "draw-card" });
  /** One line beside the status line: the drawings not saved yet, and Undo after a + is taken back, for as long as it shows. */
  private readonly notice = Object.assign(document.createElement("div"), { className: "plate status notice", id: "draw-notice" });
  private undo: { words: string; timer: ReturnType<typeof setTimeout>; entry?: unknown } | null = null;
  /** The notice as last rendered (it is redrawn only when its words change, so its buttons stay put under a click). */
  private noticeHtml = "";
  private search = "";
  /** The row the arrow keys have reached in the Add menu (a group's or a type's key), and the groups open in it. */
  private active: string | null = null;
  /** The search's rows as last shown (its matches, then the suggestions), for the arrows and Enter. */
  private hits: PresetNode[] = [];
  private open: string[] = keptOpen();
  private popupFor: string | null = null;
  /** The panel's type switcher: shown or not, and which of its people is open. */
  private typesShown = false;
  private popupOpen: string | null = null;
  /** The selection the card's Details state belongs to. */
  private navFor: string | null = null;
  /** The selection's usage tip has been said in the status line (once per page view), and the status line now. */
  private tipSaid = false;
  private statusNow: { level: string; text: string } = { level: "info", text: "" };
  /** The list a click opens where several proposals lie under it (00 fills it), and what choosing a row does. */
  private readonly pickList = Object.assign(document.createElement("div"), { className: "plate pick-list", id: "pick-list" });
  private onPickRow: ((id: string) => void) | null = null;
  /** The card's Copy: 00 arms the placement of a copy of the drawing. */
  onCopy: ((s: Submission) => void) | null = null;
  /** The one line shown while a copy is being placed ("Placing a copy of Bench. Tap on the map to put it down."), or null. While
   *  it is, the chrome looks as it did before the Copy was tapped: no armed Add, no "Place here", no Add window. */
  copyLine: string | null = null;
  onCancelCopy: (() => void) | null = null;
  /** The one line a path chosen at a tap shows while it waits for its second waypoint ("Tap to place the second waypoint"),
   *  with its Cancel; null when none waits (00 sets it). */
  private promptLine: { text: string; cancel: () => void } | null = null;
  setPromptLine(line: { text: string; cancel: () => void } | null): void {
    if ((line?.text ?? null) === (this.promptLine?.text ?? null)) { this.promptLine = line; return; }
    this.promptLine = line;
    this.renderNotice();
  }
  /** Add opened by a tap on the map (47): what is chosen there is handed here, to go down at the tapped point, instead of
   *  arming a click. Null once the menu closes without a choice. */
  private chosenAt: ((kind: "point" | "line") => void) | null = null;
  setCopyLine(line: string | null): void {
    if (line === this.copyLine) return;
    this.copyLine = line;
    if (line && this.app.state.menu === "presets") this.app.setMenu(null);
    this.renderTools();
    this.renderNotice();
  }
  /** "Place here" (an area with its own menu): place the armed type at the phone's position (00 sets it). */
  onHere: (() => void) | null = null;
  /** The card's Share, and its Previous and Next (a swipe across it too): the proposals' visits (86) set them. */
  onShare: ((s: Submission) => void) | null = null;
  onStep: ((dir: 1 | -1) => void) | null = null;
  /** Details open or closed by its button for the selection shown; null: as the screen has it (closed on a phone). */
  private detailsOpen: boolean | null = null;
  /** The photos on ponding reports (88): which drawings have one; and the drawing a photo is on its way for. */
  private readonly photos = new PhotoClient(() => identifyTheVoter().id);
  private photoBusy: string | null = null;
  /** With the one bar: grab and the pointer in its second row (66), and the slot on the map's line for "Place here". */
  private selectSlot: HTMLElement | null = null;
  private severalSlot: HTMLElement | null = null;
  private hereSlot: HTMLElement | null = null;

  constructor(private readonly app: App, private readonly ground: Ground, private readonly tool: DrawingTool, private readonly act: (p: Promise<unknown>, what: string) => void,
    private readonly pictures: PresetPictures) {
    app.on("top-map", () => { if (this.tool.selected()) this.renderCard(); });
    document.body.append(this.presets);
    // the Add menu is the dropdown (65) that What shows is too: its plate, its place under the button, its close by a press
    // outside and by Escape; this step draws what is in it as it opens
    this.dropdown = mountDropdown(app, { name: "presets", el: this.presets, buttonId: "tool-add", onOpen: () => this.renderPresets() });
    // closed without a choice: a tap's Add hands nothing on (the next opening is the button's unless a tap opens it again)
    app.on("menu", (m) => { if (m !== "presets") this.chosenAt = null; });
    const bar = ground.controls.bar;
    if (bar) {
      this.selectSlot = Object.assign(document.createElement("span"), { id: "tool-select-slot" });
      bar.place("grab", this.selectSlot);
      this.selectSlot.addEventListener("click", (e) => { if ((e.target as HTMLElement).closest("#tool-select")) this.chooseWay("grab"); });
      if (FEATURES.multiSelect) {
        this.severalSlot = Object.assign(document.createElement("span"), { id: "select-several-slot" });
        bar.place("pointer", this.severalSlot);
        this.severalSlot.addEventListener("click", (e) => { if ((e.target as HTMLElement).closest("#dock-select-several")) this.chooseWay("pointer"); });
        app.on("group-mode", () => this.renderTools());
      }
      if (CARD_STYLE === "pane") {
        // the bar's + has no word: the menu says it, as the first row of Make (it opens the same list)
        const addRow = Object.assign(document.createElement("button"), { type: "button", id: "menu-add" });
        dressRow(addRow, "go", { label: "Add a proposal" });
        addRow.addEventListener("click", () => document.getElementById("tool-add")?.click());
        bar.row("add", addRow);
      }
      this.hereSlot = Object.assign(document.createElement("span"), { id: "tool-here-slot" });
      bar.line.prepend(this.hereSlot);
    }
    ground.rail.appendChild(this.card);
    // the drawing's card is a window (70's windows), on top of the stack, there while something is selected; opening, it
    // minimises the others and closing brings them back
    ground.controls.windows.register("drawing", "Proposal", this.card, { present: false, modal: true, order: 1 });
    // the one bar: this line stands in the strip under the bar with the status line, the newest first (20/81)
    if (ground.controls.bar) ground.controls.bar.strip.adopt("draw-notice", this.notice); else (document.getElementById("chrome") ?? document.body).appendChild(this.notice);
    this.presets.hidden = true;
    this.notice.hidden = true;
    this.pickList.hidden = true;
    this.pickList.setAttribute("role", "dialog");
    this.pickList.setAttribute("aria-label", "Proposals here");
    document.body.append(this.pickList);
    this.swipeSteps();
    // the photos the API holds, once, for the ponding reports on the map (only a page whose area has a type that takes one asks)
    if (takesPhoto("ponding-after-rain")) this.photos.refresh().then(() => { if (this.tool.selected()) this.renderCard(); }, (e: unknown) => app.report(e, "Photos"));
    // a press anywhere else, or the wheel, closes the list (the map under it has moved on)
    document.addEventListener("pointerdown", (e) => { if (!this.pickList.hidden && !this.pickList.contains(e.target as Node)) this.closePickList(); }, { capture: true });
    window.addEventListener("wheel", () => { if (!this.pickList.hidden) this.closePickList(); }, { capture: true, passive: true });
    this.pickList.addEventListener("keydown", (e) => this.onPickKey(e));
    app.on("status", (s) => { this.statusNow = s; });
    // a picture arrived: swap it in where City Edit's icon stood
    pictures.onChange = () => { this.renderTools(); this.renderList(); this.renderCard(); };
    // (a click elsewhere closes the Add menu: the dropdown's, 65)
    // a window dragged across the breakpoint, an iPad turned or split (63): the list is the other layout's, Details is as that
    // layout has it unless the visitor chose, and a phone's sheet holds its height again
    watchTheLayout((now, was) => {
      if (now.layout !== was.layout) {
        // (a field in Details being typed in keeps Details open, whatever the new layout's habit: the field must not go)
        if (this.card.querySelector(".card-details")?.contains(document.activeElement)) this.detailsOpen = true;
        this.renderList();
        if (this.tool.selected()) this.renderCard();
        this.placePresets();
      }
      this.holdTheSheet();
    });
    window.addEventListener("resize", () => { this.holdTheSheet(); this.placePresets(); });   // the held height is a share of the window's, and Add's list keeps to the screen: both follow it
    // the notice's Undo is the history's undo of the withdrawal: once another action (or ↶) takes the top, it goes
    tool.history.onChange(() => {
      const u = this.undo;
      if (u?.entry && tool.history.top() !== u.entry) { clearTimeout(u.timer); this.undo = null; this.renderNotice(); }
    });
  }
  /** A finger drawn across the card, sideways and far enough, steps to the next proposal (leftwards) or back. */
  private swipeSteps(): void {
    let from: { x: number; y: number; id: number } | null = null;
    // a swipe that starts on a control is that control's (a slide off + must not vote and step at once)
    this.card.addEventListener("pointerdown", (e) => { from = e.pointerType === "mouse" || (e.target as HTMLElement).closest("button, input, textarea, a, .type-tree") ? null : { x: e.clientX, y: e.clientY, id: e.pointerId }; });
    this.card.addEventListener("pointerup", (e) => {
      const f = from; from = null;
      if (!f || f.id !== e.pointerId || !this.onStep) return;
      const dx = e.clientX - f.x, dy = e.clientY - f.y;
      if (Math.abs(dx) > 60 && Math.abs(dx) > 2 * Math.abs(dy)) this.onStep(dx < 0 ? 1 : -1);
    });
    this.card.addEventListener("pointercancel", () => { from = null; });
  }
  /** The card's actions as they show now. */
  private nav(): CardNav {
    // with the panel its ‹ › are the history's, so the card's own steps through the top list go (a swipe still steps)
    return { share: !!this.onShare, steps: !!this.onStep && !FEATURES.panel, detailsOpen: this.detailsOpen ?? !window.matchMedia(NARROW).matches };
  }
  /** The sheet's height when Details was opened on a phone (what the sheet then holds), or 0 where it was never seen closed. */
  private closedSheet = 0;
  /** A phone's sheet keeps its height while Details is open (79-hold-the-sheet): the closed height, or 45% of the window's
   *  where that is more. Called when Details is pressed, and again when the window is resized or changes layout. */
  private holdTheSheet(): void {
    const rail = this.card.closest<HTMLElement>("#rail");
    if (rail) holdSheetHeight(rail, this.nav().detailsOpen, onAPhone(), Math.round(window.innerHeight * 0.45), this.closedSheet);
  }
  /** Details, Share, Previous and Next: the same on a drawing's card and a thing's. */
  private bindNav(sel: Submission | null): void {
    this.card.querySelector("#card-details-button")?.addEventListener("click", () => {
      const rail = this.card.closest<HTMLElement>("#rail");   // a phone's sheet keeps its closed height while Details scrolls inside it
      this.detailsOpen = !this.nav().detailsOpen;
      if (rail && detailsNeedTheSheetOpen(rail.dataset.detent, this.detailsOpen, onAPhone())) rail.dispatchEvent(new Event(RAISE_THE_SHEET));   // in peek the details would be display: none
      this.closedSheet = this.detailsOpen && rail && onAPhone() ? rail.offsetHeight : 0;   // (after the raise: the open sheet's height is the one held)
      this.holdTheSheet();
      this.renderCard();
    });
    if (sel) this.card.querySelector("#share")?.addEventListener("click", () => this.onShare?.(sel));
    this.card.querySelector("#card-prev")?.addEventListener("click", () => this.onStep?.(-1));
    this.card.querySelector("#card-next")?.addEventListener("click", () => this.onStep?.(1));
  }
  private icon(typeId: string, cls = "preset-icon"): string {
    return `<img class="${cls}" src="${this.pictures.url(typeId)}" width="20" height="20" alt="" aria-hidden="true">`;
  }

  render(): void {
    this.renderTools();
    this.renderPresets();
    this.renderCard();
    this.renderNotice();
  }

  // ── the list of what lies under a click, where several do ──────────────
  get pickListOpen(): boolean { return !this.pickList.hidden; }
  /** Open the list at a client pixel (kept on the screen), its rows in the order given; choosing one calls `onPick`
   *  with its id and closes the list. The first row takes the focus, so the arrows, Enter and Escape work at once. */
  openPickList(at: { x: number; y: number }, items: readonly PickItem[], onPick: (id: string) => void): void {
    this.pickList.innerHTML = pickListHtml(items);
    this.onPickRow = onPick;
    this.pickList.hidden = false;
    const w = this.pickList.offsetWidth, h = this.pickList.offsetHeight, m = 8;
    this.pickList.style.left = `${Math.max(m, Math.min(at.x + 4, window.innerWidth - w - m))}px`;
    this.pickList.style.top = `${Math.max(m, Math.min(at.y + 4, window.innerHeight - h - m))}px`;
    this.pickList.querySelectorAll<HTMLButtonElement>("[data-id]").forEach((b) => b.addEventListener("click", () => {
      const pick = this.onPickRow;
      this.closePickList();
      pick?.(b.dataset.id!);
    }));
    this.pickList.querySelector<HTMLButtonElement>("[data-id]")?.focus({ preventScroll: true });
  }
  closePickList(): void {
    if (this.pickList.hidden) return;
    const hadFocus = this.pickList.contains(document.activeElement);
    this.pickList.hidden = true;
    this.pickList.innerHTML = "";
    this.onPickRow = null;
    if (hadFocus) this.ground.canvas.focus({ preventScroll: true });
  }
  /** Up and Down walk the rows (round), Escape closes the list; Enter and Space press the row, as buttons do. */
  private onPickKey(e: KeyboardEvent): void {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); this.closePickList(); return; }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const rows = [...this.pickList.querySelectorAll<HTMLButtonElement>("[data-id]")];
    const at = rows.indexOf(document.activeElement as HTMLButtonElement);
    rows[(at + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length]?.focus();
  }

  // ── the notice: not saved yet, and Undo ────────────────────────────────
  private renderNotice(): void {
    const standing = noticeText(this.app.state.storeKind, this.tool.unsavedDrawings().length);
    // while a copy is placed the notice is that one line, with its way out on the same line, and nothing else
    const parts = this.copyLine ? [`<span id="copy-words">${escapeHtml(this.copyLine)}</span> <button type="button" class="textbtn" id="copy-cancel">Cancel</button>`]
      : this.promptLine ? [`<span id="prompt-words">${escapeHtml(this.promptLine.text)}</span> <button type="button" class="textbtn" id="prompt-cancel">Cancel</button>`] : [
      this.undo ? `<span id="undo-words">${escapeHtml(this.undo.words)}.</span> <button type="button" class="textbtn" id="undo">Undo</button>` : "",
      standing ? `<span id="unsaved-words">${escapeHtml(standing)}</span>${this.tool.unsavedDrawings().length ? ` <button type="button" class="textbtn" id="retry-saves">Try now</button>` : ""}` : "",
    ].filter(Boolean);
    this.notice.hidden = !parts.length;
    const html = parts.length ? `<span role="status" aria-live="polite">${parts.join(" · ")}</span>` : "";
    if (html === this.noticeHtml) return;
    this.noticeHtml = html;
    if (!html) { this.notice.innerHTML = ""; return; }
    this.notice.dataset.level = standing && !this.undo && !this.copyLine && !this.promptLine ? "error" : "info";
    renderKeepingFocus(this.notice, html);
    this.notice.querySelector("#copy-cancel")?.addEventListener("click", () => this.onCancelCopy?.());
    this.notice.querySelector("#prompt-cancel")?.addEventListener("click", () => this.promptLine?.cancel());
    this.notice.querySelector("#undo")?.addEventListener("click", () => this.act(this.undoWithdraw(), "Putting your + back"));
    this.notice.querySelector("#retry-saves")?.addEventListener("click", () => this.act(this.tool.retrySaves(), "Saving the proposals"));
  }
  /** Take my + back from the selection of mine (`dir` 0: the "+" pressed again, Backspace, Delete) or switch it to my −
   *  (`dir` −1: the "−" while my + is on it): the tool hides it at once when no + is left (or drops one not saved yet),
   *  and the notice offers Undo as a shortcut for NOTICE_MS from then (the bar's Undo does the same afterwards), before the store answers (the tool writes the Undo's + after
   *  the withdrawal); a refusal takes the notice down (the tool puts the drawing back). */
  async withdrawSelected(dir: 0 | -1 = 0): Promise<void> {
    const sel = this.tool.selected();
    if (!sel || !this.tool.editable(sel)) return;
    const words = this.tool.isProvisional(sel) ? "Dropped (it was not saved yet)" : withdrawWordsBefore(sel, this.tool.myVoteOn(sel), dir);
    let shown: { words: string; timer: ReturnType<typeof setTimeout> } | null = null;
    await noticeFirst(words, (w) => {
      if (this.undo) clearTimeout(this.undo.timer);
      shown = this.undo = { words: w, timer: setTimeout(() => { if (this.undo === shown) { this.undo = null; this.renderNotice(); } }, NOTICE_MS) };
      this.renderNotice();
    }, () => {
      if (shown && this.undo === shown) { clearTimeout(shown.timer); this.undo = null; this.renderNotice(); }
    }, () => {
      const out = this.tool.withdrawSelected(dir);
      // the entry the withdrawal just put on the history (none while a replay runs)
      const entry = this.tool.history.top();
      if (shown) (shown as { entry?: unknown }).entry = entry;
      return out;
    });
  }
  private async undoWithdraw(): Promise<void> {
    if (this.undo) { clearTimeout(this.undo.timer); this.undo = null; }
    const done = await this.tool.undoWithdraw();
    this.renderNotice();
    if (!done) this.app.status("Something was done after it: the bar's Undo goes back through the steps in order", "info");
  }

  // ── the toolbar's tools: Add ▾ and Select ──────────────────────────────
  private renderTools(): void {
    const t = this.tool;
    const armed = TYPES_BY_ID.get(t.style.typeId);
    const adding = !this.copyLine && (t.mode === "place" || t.mode === "path"); // a copy under way leaves the tools as they were
    const own = adding ? t.style.label?.trim() : "";
    const named = adding && armed && (own || (t.mode === "place" ? armed.kind === "point" : armed.kind === "line"));
    const open = this.app.state.menu === "presets";
    const add = `<button type="button" class="tool add ${adding || open ? "active" : ""}" id="tool-add" aria-haspopup="tree" aria-expanded="${open}" aria-controls="presets" aria-pressed="${adding}"
        title="Add a proposal: an object to place${HAS_PATHS ? " or a path to draw" : ""}">
        <span class="glyph" aria-hidden="true">${PANE_ICONS.plus}</span><span class="word">Add</span><span class="armed">${named && armed ? `: ${this.icon(armed.id)}<span class="hint">${escapeHtml(own ? `“${own}”` : shortLabel(armed.label))}</span>` : ""}</span><span class="caret" aria-hidden="true">▾</span></button>`;
    const select = `<button type="button" class="tool ${t.mode === "select" ? "active" : ""}" id="tool-select" data-mode="select" aria-pressed="${t.mode === "select"}" title="Select, move and reshape proposals">
        <span class="glyph" aria-hidden="true">↖</span> Select</button>`;
    const here = t.mode === "place" && !this.copyLine ? `<button type="button" class="tool here" id="tool-here" title="Place it where the blue figure stands" aria-label="Place here"><span class="glyph" aria-hidden="true">${PANE_ICONS.here}</span> Place here</button>` : "";
    const tools = this.ground.controls.tools;
    if (this.selectSlot && this.hereSlot) {
      // the one bar: Add in the bar's first row, grab and the pointer in its second (the pair: 66), and "Place here"
      // on the line at the foot of the map
      const way = modeButtonsHtml({ mode: t.mode, groupMode: !!this.app.state.groupMode });
      renderKeepingFocus(tools, add);
      renderKeepingFocus(this.selectSlot, way.grab);
      if (this.severalSlot) renderKeepingFocus(this.severalSlot, way.pointer);
      renderKeepingFocus(this.hereSlot, here);
    } else renderKeepingFocus(tools, `
      ${add}
      ${select}
      ${here}`);
    document.getElementById("tool-add")!.addEventListener("click", () => { if (!this.copyLine) this.openPresets(this.app.state.menu !== "presets"); }); // no Add window while a copy is placed
    if (!this.selectSlot) document.getElementById("tool-select")!.addEventListener("click", () => this.chooseTool("select"));
    document.getElementById("tool-here")?.addEventListener("click", () => this.onHere?.());
  }
  /** A press on grab or the pointer: what 66 says it does, then the menus put away as any tool's choice does. */
  private chooseWay(way: Way): void {
    pressWay(way, { mode: this.tool.mode, groupMode: !!this.app.state.groupMode }, { setMode: (m) => this.tool.setMode(m as Mode), setGroupMode: (on) => this.app.setGroupMode?.(on) });
    this.app.setMenu(null);
    this.app.clearStatus();
  }
  private chooseTool(mode: Mode): void {
    this.tool.setMode(mode);
    this.app.setMenu(null);
    this.app.clearStatus();
  }

  // ── the Add menu: by the neighbour each thing helps, as columns or a sheet ──
  private openPresets(open: boolean): void {
    if (open && this.copyLine) return;
    this.search = ""; this.active = null;
    this.chosenAt = null;
    this.app.setMenu(open ? "presets" : null);
    // on a phone the field is not focused for him: the keyboard would come up over the list he opened (layout pass, 2026-11-16);
    // nor under a finger at any width (an iPad has the desk's layout and the same keyboard on the screen)
    if (open && !window.matchMedia(NARROW).matches && pointerNow() === "fine") this.presets.querySelector<HTMLInputElement>("#preset-search")?.focus();
    this.renderTools();
  }
  /** A tap on empty ground (00, 47): Add opens at that point (a desk's plate beside it, a phone's sheet), its search focused
   *  in the same call so a phone's keyboard comes up, and what is chosen is handed to `chosen` to go down there. */
  openPresetsAt(at: { x: number; y: number }, chosen: (kind: "point" | "line") => void): void {
    if (this.copyLine) return;
    this.search = ""; this.active = null;
    const input = this.presets.querySelector<HTMLInputElement>("#preset-search");
    if (input) input.value = "";
    openAddAt(at, {
      open: (p) => { this.dropdown.openAt(p); this.chosenAt = chosen; this.renderHint(); },
      focusSearch: () => this.presets.querySelector<HTMLInputElement>("#preset-search")?.focus({ preventScroll: true }),
    });
    this.renderTools();
  }
  /** The menu's last line: how what is chosen goes down (where the tap was, when it opened at one). */
  private renderHint(): void {
    const hint = this.presets.querySelector<HTMLElement>("#preset-hint");
    if (!hint) return;
    hint.textContent = this.chosenAt ? `It goes where you ${forTheHand({ touch: "tapped", mouse: "clicked" })}${HAS_PATHS ? "; a path starts there." : "."}`
      : `An object: ${clickOrTap()} the ground.${HAS_PATHS ? " A path: press on the ground and drag." : ""}`;
  }
  private renderPresets(): void {
    if (this.app.state.menu !== "presets") return;
    if (!this.presets.querySelector("#preset-search")) {
      this.presets.classList.add("add-menu");
      this.presets.innerHTML = `
        <div class="eyebrow" id="preset-title">Add a proposal</div>
        <input id="preset-search" placeholder="Search objects${HAS_PATHS ? " and paths" : ""}…" aria-label="Search the objects${HAS_PATHS ? " and paths" : ""}" aria-controls="preset-list" aria-autocomplete="list" role="combobox" aria-expanded="true">
        <div id="preset-list" role="tree" aria-labelledby="preset-title"></div>
        <div class="hint" id="preset-hint"></div>`;
      const input = this.presets.querySelector<HTMLInputElement>("#preset-search")!;
      input.addEventListener("input", () => { this.search = input.value; this.active = null; this.renderList(); });
      input.addEventListener("keydown", (e) => this.onSearchKey(e));
    }
    this.renderHint();
    this.renderList();
  }
  /** Add's list is placed by the dropdown (65): under its button, moved left as far as it must to be all on the screen. */
  private placePresets(): void { this.dropdown.place(); }
  private typeRow(n: PresetNode, counts: Map<string, number>, trail = ""): string {
    const id = n.typeId!, on = !n.suggest && id === this.tool.style.typeId;
    return `<div class="row type ${n.suggest ? "suggest" : ""} ${on ? "active" : ""} ${n.key === this.active ? "cursor" : ""}" role="treeitem" aria-level="${n.level}" id="${rowId(n)}" data-key="${n.key}" data-type="${id}" aria-selected="${on}">
      ${this.icon(id)}<span class="name">${escapeHtml(n.label)}${trail ? `<span class="trail">${escapeHtml(trail)}</span>` : ""}</span><span class="n">${n.suggest ? "" : counts.get(id) ?? ""}</span>${kindIcon(n.suggest ?? n.kind)}</div>`;
  }
  private groupRow(n: PresetNode): string {
    const open = this.open.includes(n.key);
    return `<div class="row group ${open ? "open" : ""} ${n.key === this.active ? "cursor" : ""}" role="treeitem" aria-level="${n.level}" aria-expanded="${open}" id="${rowId(n)}" data-key="${n.key}">
      ${swatch(n)}<span class="name">${escapeHtml(n.label)}</span><span class="more" aria-hidden="true">›</span></div>`;
  }
  private rowsOf(nodes: PresetNode[], counts: Map<string, number>): string {
    return nodes.map((n) => (n.typeId ? this.typeRow(n, counts) : this.groupRow(n))).join("");
  }
  /** Columns (wide): the first level (people, and the types on their own), the open person's types; one column when the
   *  menu is one level. A sheet (narrow): each person's types under them while they are open. A search: the matching
   *  types, each with its trail. */
  private renderList(): void {
    const list = this.presets.querySelector<HTMLElement>("#preset-list");
    if (!list || this.presets.hidden) return;
    const counts = new Map<string, number>();
    for (const s of this.tool.subs.values()) counts.set(s.typeId, (counts.get(s.typeId) ?? 0) + 1);
    const narrow = window.matchMedia(NARROW).matches;
    const hits = searchPresets(TREE, this.search);
    this.hits = hits.map((h) => h.node);
    list.className = this.search.trim() ? "found" : narrow ? "sheet" : FLAT ? "columns flat" : "columns";
    if (this.search.trim()) {
      list.innerHTML = hits.length ? hits.map((h) => this.typeRow(h.node, counts, h.trail)).join("") : `<div class="empty muted">Nothing matches.</div>`;
    } else if (narrow) {
      const nested = (nodes: PresetNode[]): string => nodes.map((n) => (n.typeId ? this.typeRow(n, counts)
        : `${this.groupRow(n)}${this.open.includes(n.key) ? `<div class="kids" role="group">${nested(n.children)}</div>` : ""}`)).join("");
      list.innerHTML = nested(TREE);
    } else {
      const person = findNode(TREE, this.open[0] ?? "");
      list.innerHTML = `
        <div class="col" role="group" data-col="1">${this.rowsOf(TREE, counts)}</div>`
        + (FLAT ? "" : `<div class="col" role="group" data-col="2">${person && !person.typeId ? this.rowsOf(person.children, counts) : `<div class="empty muted">${forTheHand({ touch: "Tap", mouse: "Hover" })} someone to see what helps them.</div>`}</div>`);
    }
    list.querySelectorAll<HTMLElement>(".row").forEach((r) => {
      const key = r.dataset.key!;
      if (r.dataset.type) { r.addEventListener("click", () => this.chooseRow(key)); return; }
      // a hover shows what a group holds (columns); a tap or a click opens it, and on the sheet a second one closes it
      r.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse" && !narrow) this.openGroup(key); });
      r.addEventListener("click", () => this.openGroup(key, narrow && this.open.includes(key)));
    });
    const input = this.presets.querySelector<HTMLInputElement>("#preset-search");
    const activeNode = this.active ? this.nodeOf(this.active) : null;
    input?.setAttribute("aria-activedescendant", activeNode ? rowId(activeNode) : "");
    if (activeNode) document.getElementById(rowId(activeNode))?.scrollIntoView({ block: "nearest" });
    this.placePresets();   // (a search makes the list another width: it is placed again)
  }
  private openGroup(key: string, close = false): void {
    const next = close ? pathTo(TREE, key).slice(0, -1) : pathTo(TREE, key);
    if (next.join() === this.open.join()) return;
    this.open = next;
    this.renderList();
  }
  /** A row's node: a type in the tree, or one of the search's suggestions. */
  private nodeOf(key: string): PresetNode | null {
    return findNode(TREE, key) ?? (this.search.trim() ? this.hits.find((n) => n.key === key) ?? null : null);
  }
  private chooseRow(key: string): void {
    const n = this.nodeOf(key);
    if (n?.suggest && n.named) this.chooseSuggestion(n.suggest, n.named);
    else if (n?.typeId) this.choosePreset(n.typeId);
  }
  /** What was typed, as an object (Place) or a path (Draw path): create-your-own, grey and small, named as typed. */
  private chooseSuggestion(kind: "point" | "line", named: string): void {
    // a new drawing, not a restyle of the selection: the mode (which lets the selection go), then the style
    const at = this.chosenAt;
    this.chosenAt = null;
    this.tool.setMode(kind === "line" ? "path" : "place");
    this.tool.style = suggestedStyle(kind, named);
    this.app.setMenu(null);
    this.renderTools();
    if (at) { at(kind); return; }
    this.app.status(kind === "line" ? `Press on the ground and drag to draw “${named}”; let go to finish` : `${clickOrTap(undefined, true)} the ground to place “${named}”`, "info");
    this.ground.canvas.focus();
  }
  private choosePreset(typeId: string): void {
    const t = TYPES_BY_ID.get(typeId);
    if (!t) return;
    // an Object arms Place, a Path arms Draw path; the groups it came from open next time
    const at = this.chosenAt;
    this.chosenAt = null;
    const mode: Mode = t.kind === "line" ? "path" : "place";
    if (this.tool.mode !== mode) this.tool.setMode(mode);
    this.act(this.tool.pickType(t), "Choosing the preset");
    const leaf = TREE.flatMap((b) => [b, ...b.children]).flatMap((n) => [n, ...n.children]).find((n) => n.typeId === typeId);
    if (leaf?.parent) { this.open = pathTo(TREE, leaf.parent); try { localStorage.setItem(OPEN_KEY, JSON.stringify(this.open)); } catch { /* a private window */ } }
    // the menu steps aside so the ground is free to click; Add reopens it
    this.app.setMenu(null);
    // opened by a tap: it goes down where the tap was (00 places it, or starts the path there)
    if (at) { at(t.kind === "line" ? "line" : "point"); return; }
    this.app.status(t.kind === "line" ? "Press on the ground and drag to draw it; let go to finish" : `${clickOrTap(undefined, true)} the ground to place it${helpFor(typeId) ? `. ${helpFor(typeId)}` : ""}`, "info");
    this.ground.canvas.focus();
  }
  /** The arrows walk the tree (or the matches), Right and Left open and close a group, Enter picks the type reached (or
   *  the first match, or opens the group reached), Escape closes the menu. */
  private onSearchKey(e: KeyboardEvent): void {
    const searching = !!this.search.trim();
    if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation();
      this.app.setMenu(null);
      document.getElementById("tool-add")?.focus();
      return;
    }
    if (searching) {
      const ids = this.hits.map((n) => n.key);
      const at = this.active ? ids.indexOf(this.active) : -1;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        this.active = ids[Math.max(0, Math.min(ids.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))] ?? null;
        this.renderList();
      } else if (e.key === "Enter") {
        e.preventDefault();
        this.chooseRow(this.active ?? ids[0] ?? "");
      }
      return;
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === "Enter") {
      e.preventDefault();
      const n = this.active ? findNode(TREE, this.active) : null;
      if (e.key === "Enter" && n?.typeId) { this.choosePreset(n.typeId); return; }
      const step = stepPresets(TREE, this.active, this.open, e.key === "Enter" ? "ArrowRight" : e.key as PresetKey);
      this.active = step.active; this.open = step.open;
      this.renderList();
    }
  }

  /** On a narrow screen the popup and the sheet cover the lower half: a new selection there glides up into the
   *  upper part of the view (the camera keeps it a quarter of the way down while it settles). */
  private keepInView(sel: Submission): void {
    if (!window.matchMedia(NARROW).matches || this.ground.rig.flying) return;
    const c = sel.kind === "point" ? sel.coords[0]! : sel.coords[Math.floor(sel.coords.length / 2)]!;
    const world = new Vector3(c[0], this.ground.surfaceHeightAt(c[0], c[1]), -c[1]);
    const v = world.clone().project(this.ground.camera);
    // the card covers about the lower third: anything above that is in view
    if (v.z < 1 && v.y > -0.2 && Math.abs(v.x) < 0.9) return;
    // brought into the open part, and in from the sides (a point behind the camera projects mirrored: to the middle)
    this.ground.rig.holdUnder(world, new Vector2(v.z < 1 ? Math.max(-0.6, Math.min(0.6, v.x)) : 0, 0.5));
  }

  // ── the selection's panel ──────────────────────────────────────────────
  private renderCard(): void {
    const sel = this.tool.selected(), thing = sel ? null : this.tool.selectedThing;
    const active = document.activeElement;
    const typing = sel?.forkedFrom === this.navFor && this.card.contains(active)
      && (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement)
      && (active.id === "note" || active.id === "pop-name")
      ? { id: active.id, value: active.value, start: active.selectionStart, end: active.selectionEnd } : null;
    this.ground.controls.windows.setPresent("drawing", !!(sel || thing), sel ? nameOf(sel) : thing ? thingName(thing) : undefined, sel?.id ?? (thing ? `thing:${thing.id}` : null));
    const showing = sel?.id ?? (thing ? `thing:${thing.id}` : null);
    if (showing !== this.navFor) { this.navFor = showing; this.detailsOpen = typing ? true : null; }
    if (thing) { this.popupFor = null; this.typesShown = false; this.renderThingCard(thing); return; }
    if (!sel) {
      this.popupFor = null; this.typesShown = false;
      // the usage tip goes with the selection it was said for
      if (this.statusNow.text === selectionTip("point") || this.statusNow.text === selectionTip("line")) this.app.clearStatus();
      return;
    }
    // a new selection: the switcher folded, its own person the one to open
    const fresh = this.popupFor !== sel.id;
    // the selection's own person open at first (a type on its own in the first level has none to open)
    if (fresh) { const path = pathTo(TREE, `t:${sel.typeId}`); this.typesShown = false; this.popupOpen = path.length > 1 ? path[0]! : null; }
    this.popupFor = sel.id;
    renderKeepingFocus(this.card, this.cardHtml(sel));
    this.bindCard(sel);
    if (typing) {
      const field = this.card.querySelector<HTMLInputElement | HTMLTextAreaElement>(`#${typing.id}`);
      if (field) {
        field.value = typing.value;
        if (typing.start !== null && typing.end !== null) field.setSelectionRange(typing.start, typing.end);
        field.focus({ preventScroll: true });
      }
    }
    if (fresh) this.keepInView(sel);
    // the usage tip, once: on the first selection I may shape (not a removal or a move, which keep the thing's size),
    // never over an error in the status line
    // (not on a phone: a visitor there votes; the box's handles are the desk's)
    if (fresh && !this.tipSaid && this.tool.shapeable(sel) && !changeOf(sel.typeId) && this.statusNow.level !== "error" && !window.matchMedia(NARROW).matches) { this.tipSaid = true; this.app.status(selectionTip(sel.kind), "info"); }
  }
  /** A thing that is there, selected: the here-today card, by the same cardHtml, its buttons bound to the tool. */
  private renderThingCard(thing: Thing): void {
    const t = this.tool, mine = t.thingVote(thing);
    renderKeepingFocus(this.card, thingCardHtml(thing, t.removalFor(thing), mine, this.icon(`remove-${thing.kind}`), this.nav(), CARD_STYLE));
    this.bindNav(null);
    const card = this.card;
    card.querySelector("#close")?.addEventListener("click", () => t.selectExisting(null)); // the pane has no close of its own: the window's X is it
    // + keeps it and − removes it, each pressed again takes my vote back (a removal with no votes left hides)
    card.querySelector("#cast-up")?.addEventListener("click", () => this.act(t.voteOnThing(thing, mine === 1 ? 0 : 1), "Voting"));
    card.querySelector("#cast-down")?.addEventListener("click", () => this.act(t.voteOnThing(thing, mine === -1 ? 0 : -1), "Voting"));
  }
  /** The other proposals at a drawing's spot (the stack at its pin and the footprint overlaps; set by 00). */
  private othersHere: (id: string) => OtherHere[] = () => [];
  setOthersHere(fn: (id: string) => OtherHere[]): void { this.othersHere = fn; if (this.tool.selected()) this.renderCard(); }
  private cardHtml(sel: Submission): string {
    const t = this.tool;
    return proposalCardHtml(sel, { mine: t.isMine(sel), othersVoted: t.othersVoted(sel), editable: t.editable(sel), shapeable: t.shapeable(sel), myVote: t.myVoteOn(sel), provisional: t.isProvisional(sel),
      displayedScore: this.app.state.topMap?.scores[sel.id], inherited: this.app.state.topMap?.inherited[sel.id],
      unsaved: t.isUnsaved(sel), unsavedWhy: t.unsavedWhy(sel), typesShown: this.typesShown, popupOpen: this.popupOpen, others: this.othersHere(sel.id),
      photo: takesPhoto(sel.typeId) ? { url: this.photos.urlOf(sel.id), canAdd: t.isMine(sel) && !t.isProvisional(sel) && !t.isUnsaved(sel), busy: this.photoBusy === sel.id } : undefined },
    (id) => this.icon(id), this.nav(), CARD_STYLE);
  }
  /** "Remove your vote?" as the page's own are-you-sure pop-up (82), over the map and above the sheet: Remove takes the + back
   *  as it always did (the object goes with it, the notice offers Undo), Keep, Escape or a tap behind it leaves everything.
   *  Backspace and Delete skip it. If the selection moved on while it was open, Remove does nothing (it is asked of one drawing). */
  private async askToRemove(sel: Submission, myVote: -1 | 0 | 1, provisional: boolean): Promise<void> {
    const yes = await askAreYouSure({ question: "Remove your vote?", line: removeVoteLine(sel, myVote, provisional), yes: "Remove", no: "Keep" });
    if (yes && this.tool.selected()?.id === sel.id) void this.act(this.withdrawSelected(0), "Taking your vote back");
  }
  private bindCard(sel: Submission): void {
    this.bindNav(sel);
    // "Other proposals": a row selects that proposal (the card then shows its own others)
    this.card.querySelectorAll<HTMLButtonElement>("#others-here [data-id]").forEach((b) => b.addEventListener("click", () => { const id = b.dataset.id; if (id && this.tool.subs.has(id)) this.tool.select(id); }));
    const t = this.tool, card = this.card, myVote = t.myVoteOn(sel);
    card.querySelector("#close")?.addEventListener("click", () => t.select(null)); // the pane has no close of its own: the window's X is it
    // one path for every drawing: + is my upvote, − my downvote, the pressed one takes my vote back. On mine, a press
    // that takes my + away (+ pressed again, or − while my + is on it) goes through withdrawSelected: hidden with no +
    // left, never deleted, Undo in the notice; one not saved yet is dropped by either
    const cast = (dir: 1 | -1 | 0) => this.act(t.vote(dir), "Voting");
    const mine = t.isMine(sel), provisional = t.isProvisional(sel);
    const off = (dir: 0 | -1) => this.act(this.withdrawSelected(dir), dir === -1 ? "Voting against it" : "Taking your vote back");
    const press = (which: "up" | "down") => {
      const p = castPress(which, { mine, myVote, provisional });
      if (p.do === "ask") void this.askToRemove(sel, myVote, provisional);
      else if (p.do === "withdraw") off(p.dir);
      else cast(p.dir);
    };
    card.querySelector("#cast-up")?.addEventListener("click", () => press("up"));
    card.querySelector("#cast-down")?.addEventListener("click", () => press("down"));
    card.querySelector("#show-again")?.addEventListener("click", () => this.act(t.showAgain(sel.id), "Showing it again"));
    card.querySelector("#copy")?.addEventListener("click", () => this.onCopy?.(sel));
    const note = card.querySelector<HTMLTextAreaElement>("#note");
    // the note grows with its words from 2 rows to 6 (CSS field-sizing where the browser has it)
    const grow = () => { if (!note || CSS.supports("field-sizing", "content")) return; note.rows = 2; while (note.rows < 6 && note.scrollHeight > note.clientHeight) note.rows++; };
    grow(); note?.addEventListener("input", grow); note?.addEventListener("focus", grow);
    let noteTimer: ReturnType<typeof setTimeout> | null = null;
    note?.addEventListener("input", () => { if (noteTimer) clearTimeout(noteTimer); noteTimer = setTimeout(() => this.act(t.setNote(note.value), "Saving the note"), 600); });
    note?.addEventListener("change", () => { if (noteTimer) clearTimeout(noteTimer); this.act(t.setNote(note.value), "Saving the note"); });
    // a ponding report's photo: made plain and small here, sent to this page's own API, shown on the card
    card.querySelector<HTMLInputElement>("#photo-file")?.addEventListener("change", (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      this.photoBusy = sel.id; this.renderCard();
      this.act(this.photos.put(sel.id, file).finally(() => { this.photoBusy = null; this.renderCard(); }), "Adding the photo");
    });
    if (!t.shapeable(sel)) return;
    card.querySelector("#pop-type")?.addEventListener("click", () => { this.typesShown = !this.typesShown; this.renderCard(); });
    card.querySelector("#pop-types .row.type.active")?.scrollIntoView({ block: "nearest" });
    card.querySelectorAll<HTMLButtonElement>("#pop-types .row.group").forEach((b) => b.addEventListener("click", () => {
      this.popupOpen = this.popupOpen === b.dataset.key ? null : b.dataset.key!; this.renderCard();
    }));
    card.querySelectorAll<HTMLButtonElement>("#pop-types .row.type").forEach((b) => b.addEventListener("click", () => {
      this.typesShown = false; this.act(t.pickType(TYPES_BY_ID.get(b.dataset.type!)!), "Changing the type");
    }));
    const style = (s: { widthM?: number; shape?: Shape }) => this.act(t.setStyle(s), "Shaping the proposal");
    card.querySelector("#pop-circle")?.addEventListener("click", () => style({ shape: "circle" }));
    card.querySelector("#pop-square")?.addEventListener("click", () => style({ shape: "square" }));
    // the slider widens the line on the map and its readout as it moves (a quiet change, so the panel is not redrawn
    // under the hand); the width is saved once the slider rests (a drag let go, or a run of arrow keys)
    const width = card.querySelector<HTMLInputElement>("#pop-wn"), widthOut = card.querySelector<HTMLOutputElement>("#pop-wn-out");
    let widthTimer: ReturnType<typeof setTimeout> | null = null;
    width?.addEventListener("input", () => {
      if (widthOut) widthOut.innerHTML = `${(+width.value).toFixed(1)}&nbsp;m`;
      this.act(t.setStyle({ widthM: +width.value }, true), "Shaping the proposal");
      if (widthTimer) clearTimeout(widthTimer);
      widthTimer = setTimeout(() => style({ widthM: +width.value }), 400);
    });
    // a place's size sliders (W and L of a square, the one size of a circle): the object on the map follows the thumb (a
    // quiet preview); letting go saves once, one history entry per drag; a run of arrow keys is saved once it rests; the
    // value beside the slider takes an exact number, saved when it changes
    const sized = (range: HTMLInputElement | null, apply: (quiet: boolean) => void) => {
      const num = card.querySelector<HTMLInputElement>(`#${range?.id}-n`);
      if (!range || !num) return;
      const stops = sizeStops(+range.dataset.min!, +range.dataset.max!);
      let dragging = false, timer: ReturnType<typeof setTimeout> | null = null;
      range.addEventListener("pointerdown", () => { dragging = true; });
      range.addEventListener("input", () => {
        num.value = stops[+range.value]!.toFixed(1); range.setAttribute("aria-valuetext", `${num.value} m`);
        apply(true);
      });
      range.addEventListener("change", () => {
        if (timer) clearTimeout(timer);
        if (dragging) { dragging = false; apply(false); } else timer = setTimeout(() => apply(false), 400);
      });
      num.addEventListener("change", () => {
        const v = Math.min(+range.dataset.max!, Math.max(+range.dataset.min!, +num.value));
        if (!(v > 0)) { num.value = stops[+range.value]!.toFixed(1); return; }
        num.value = v.toFixed(1);
        range.value = String(stops.reduce((at, s, i) => Math.abs(s - v) < Math.abs(stops[at]! - v) ? i : at, 0));
        apply(false);
      });
    };
    const val = (id: string) => +card.querySelector<HTMLInputElement>(`#${id}-n`)!.value;
    if (sel.shape === "square") {
      const extent = (quiet: boolean) => this.act(t.setExtent({ widthM: val("pop-w"), lengthM: val("pop-l"), centre: null }, quiet), "Sizing the proposal");
      sized(card.querySelector("#pop-w"), extent); sized(card.querySelector("#pop-l"), extent);
    } else {
      // a circle: its Width and Length are one size, so the one moved sets the other too
      for (const [mine, other] of [["pop-w", "pop-l"], ["pop-l", "pop-w"]] as const) sized(card.querySelector(`#${mine}`), (quiet) => {
        const v = val(mine), o = card.querySelector<HTMLInputElement>(`#${other}`), on = card.querySelector<HTMLInputElement>(`#${other}-n`);
        if (o && on) { on.value = v.toFixed(1); o.value = String(sizeStops(+o.dataset.min!, +o.dataset.max!).reduce((at, x, i, a) => Math.abs(x - v) < Math.abs(a[at]! - v) ? i : at, 0)); }
        this.act(t.setStyle({ widthM: v }, quiet), "Sizing the proposal");
      });
    }
    const name = card.querySelector<HTMLInputElement>("#pop-name");
    let nameTimer: ReturnType<typeof setTimeout> | null = null;
    name?.addEventListener("input", () => { if (nameTimer) clearTimeout(nameTimer); nameTimer = setTimeout(() => this.act(t.setLabel(name.value), "Naming the proposal"), 600); });
    name?.addEventListener("change", () => { if (nameTimer) clearTimeout(nameTimer); this.act(t.setLabel(name.value), "Naming the proposal"); });
    name?.addEventListener("keydown", (e) => { if (e.key === "Enter") name.blur(); });
  }
}
