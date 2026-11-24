// One system for every pane (Eric, 2026-11-21: "redesign the panes to all look the same", "consistent visual hierarchy
// and sectioning"). A pane is the window under the bar, or a picker that hangs from what was pressed; whatever it shows
// is built from three things, and this file is their markup:
//   the one header: the view's title, the place's name on the same line (quiet, the window's heading; it gives way to a
//     long title), a slot for a step's own small button, and the close, an X at the far end. Back and Forward are the
//     bar's, never the header's.
//   the one section: a quiet label (none where the title already says it), its rows, at most one quiet line after them.
//     24 px stand before a section and none between its rows, and no line is drawn between two.
//   five rows, each one layout (a lead, the words, a trail): go (opens another view: a chevron), do (acts at once: no
//     trail), switch (on or off, here: the drawn switch), value (a fact, or the field that changes it in place) and
//     proposal (one proposal in a list: a rank where the list is ranked, its swatch, its name, its count, at most one
//     small button after it).
// A text too long for its row is cut with an ellipsis on one line (79-style-the-panes.css); its full form is its title.
// Pure: strings in, markup out, text escaped here. `paneFaults` says what in a view's markup is not of the system, so
// each view's test can hold it to these parts. The look is 79-style-the-panes.css.
import "./79-style-the-panes.css";

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
const icon = (body: string, cls = ""): string => `<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${cls ? ` class="${cls}"` : ""}>${body}</svg>`;
/** The system's own icons, on the bar's 18 px grid and at the one stroke (90's --icon-stroke holds every icon on the page to it):
 *  the close, the chevron of a row that opens a view, and the drawings that stand where a letter once did. */
export const PANE_ICONS = {
  close: icon(`<path d="M4 4l10 10M14 4 4 14"/>`),
  go: icon(`<path d="M7 4l5 5-5 5"/>`, "go"),
  /** One step back and one step on (a stepper's two buttons). */
  prev: icon(`<path d="M11 4 6 9l5 5"/>`),
  next: icon(`<path d="M7 4l5 5-5 5"/>`),
  /** The vote's two glyphs. */
  plus: icon(`<path d="M9 3v12M3 9h12"/>`),
  minus: icon(`<path d="M3 9h12"/>`),
  /** The proposal view's three: a link (two chain links), two sheets of paper, and a > that turns down when open. */
  link: icon(`<path d="M7.5 10.5a3 3 0 0 0 4.2 0l2.6-2.6a3 3 0 0 0-4.2-4.2l-.8.8"/><path d="M10.5 7.5a3 3 0 0 0-4.2 0l-2.6 2.6a3 3 0 0 0 4.2 4.2l.8-.8"/>`),
  copy: icon(`<rect x="6.5" y="6.5" width="8.5" height="8.5" rx="1.5"/><path d="M11.5 6.5V4.5A1.5 1.5 0 0 0 10 3H4.5A1.5 1.5 0 0 0 3 4.5V10a1.5 1.5 0 0 0 1.5 1.5h2"/>`),
  chevron: icon(`<path d="M7 4l5 5-5 5"/>`),
  /** Open: an arrow leaving a box (a suggestion's Open proposal button). */
  open: icon(`<path d="M8 4H5.5A1.5 1.5 0 0 0 4 5.5v7A1.5 1.5 0 0 0 5.5 14h7a1.5 1.5 0 0 0 1.5-1.5V10"/><path d="M10.5 3.5h4v4M14.5 3.5 8.5 9.5"/>`),
  /** One step back in what was done, and one step on again (the bar's Undo and Redo): an arrow that turns round. */
  undo: icon(`<path d="M6.5 4.5 3 8l3.5 3.5"/><path d="M3 8h7.5a4 4 0 0 1 0 8H8"/>`),
  redo: icon(`<path d="M11.5 4.5 15 8l-3.5 3.5"/><path d="M15 8H7.5a4 4 0 0 0 0 8H10"/>`),
  /** A list that opens under its button (the type's own list). */
  down: icon(`<path d="M4 7l5 5 5-5"/>`),
  /** The two shapes an object can take. */
  circle: icon(`<circle cx="9" cy="9" r="5.5"/>`),
  square: icon(`<rect x="3.5" y="3.5" width="11" height="11"/>`),
  /** Here, where the figure stands (the map line's "Place here"): a spot in a ring. */
  here: icon(`<circle cx="9" cy="9" r="6"/><circle cx="9" cy="9" r="2"/>`),
  /** What a type of the Add menu is: an object (one thing on a spot: a pin's head) or a path (a line between two ends). */
  object: icon(`<circle cx="9" cy="7" r="3.5"/><path d="M9 10.5V16"/>`),
  path: icon(`<circle cx="3.5" cy="14" r="1.5"/><circle cx="14.5" cy="4" r="1.5"/><path d="M5 13c3-1 2-6 5-6.5s2.5-1.5 3.5-1.8"/>`),
} as const;

/** The five rows: the whole set. */
export const ROW_KINDS = ["go", "do", "switch", "value", "proposal"] as const;
export type RowKind = (typeof ROW_KINDS)[number];

export interface HeadOptions {
  title: string;
  /** The place's name, the window's heading ("EXIT 12N"); none on a picker. */
  place?: string | null;
  ids?: { head?: string; title?: string; place?: string; slot?: string; close?: string };
  /** What the close says to a screen reader ("Close the panel"). */
  closeLabel?: string;
}
/** The one header: title, place, slot, close, in that order. */
export function paneHeadHtml(o: HeadOptions): string {
  const id = (k: keyof NonNullable<HeadOptions["ids"]>) => (o.ids?.[k] ? ` id="${esc(o.ids[k]!)}"` : "");
  return `<header class="pane-head"${id("head")}><div class="pane-titles"><h2 class="pane-title"${id("title")}>${esc(o.title)}</h2>`
    + (o.place ? `<span class="pane-place"${id("place")}>${esc(o.place)}</span>` : "")
    + `</div><span class="pane-slot"${id("slot")}></span>`
    + `<button type="button" class="icon-btn pane-close"${id("close")} title="Close" aria-label="${esc(o.closeLabel ?? "Close")}">${PANE_ICONS.close}</button></header>`;
}

export interface VoteButton {
  id?: string;
  /** Whether my vote is on it (the button's pressed state); none for a button that has no state to show. */
  pressed?: boolean;
  disabled?: boolean;
  title: string;
  aria: string;
  /** More attributes, as markup. */
  attrs?: string;
}
export interface VoteOptions {
  id?: string;
  /** A class after `pane-vote` (the card's `peek-keep`). */
  cls?: string;
  label?: string;
  /** − and + are the two buttons; − stands on the left and + on the right, the count between them. */
  down: VoteButton;
  up: VoteButton;
  count?: { id?: string; text: string; title?: string };
  /** More buttons on the same line, after + (the proposal view's Share, Copy and Details): built by the same function as − and +, so they carry
   *  the same class, size, border, fill and pressed and disabled states; only the glyph (markup) differs. */
  more?: readonly (VoteButton & { icon: string })[];
  /** Beside the buttons, quiet, at the far end (markup). */
  tally?: { id?: string; html: string };
}
/** The vote: − count +, the view's primary action (and, where the view has them, its other buttons on the same line). The proposal view and the strip's suggestion both build it here, so
 *  the two buttons, their order, their colours and their states are one. */
export function voteHtml(o: VoteOptions): string {
  const btn = (cls: string, b: VoteButton, glyph: string): string =>
    `<button type="button" class="btn${cls}"${b.id ? ` id="${esc(b.id)}"` : ""}${b.pressed === undefined ? "" : ` aria-pressed="${b.pressed}"`}${b.disabled ? " disabled" : ""}${b.attrs ? ` ${b.attrs}` : ""} title="${b.title}" aria-label="${b.aria}">${glyph}</button>`;
  return `<div class="pane-vote${o.cls ? ` ${o.cls}` : ""}"${o.id ? ` id="${esc(o.id)}"` : ""} role="group" aria-label="${esc(o.label ?? "Your vote")}">`
    + btn(" down", o.down, PANE_ICONS.minus)
    + (o.count ? `<span class="count"${o.count.id ? ` id="${esc(o.count.id)}"` : ""} aria-live="polite"${o.count.title ? ` title="${o.count.title}"` : ""}>${o.count.text}</span>` : "")
    + btn(" up", o.up, PANE_ICONS.plus)
    + (o.more ?? []).map((b) => btn("", b, b.icon)).join("")
    + (o.tally ? `<span class="tally"${o.tally.id ? ` id="${esc(o.tally.id)}"` : ""}>${o.tally.html}</span>` : "")
    + `</div>`;
}

export interface SectionOptions {
  /** The quiet label; none where the view's title already says it. */
  label?: string | null;
  id?: string;
  /** The rows' markup (an empty string is a row that is not there). */
  rows: readonly string[];
  /** One quiet line after the rows (an explanation, or what to say when there are none). */
  hint?: string | null;
  hintId?: string;
}
/** The one section. With no row and no line it is not drawn. */
export function sectionHtml(o: SectionOptions): string {
  const rows = o.rows.filter(Boolean);
  if (!rows.length && !o.hint) return "";
  return `<section class="pane-section"${o.id ? ` id="${esc(o.id)}"` : ""}>${o.label ? `<h3 class="pane-label">${esc(o.label)}</h3>` : ""}${rows.join("")}`
    + (o.hint ? `<p class="pane-hint"${o.hintId ? ` id="${esc(o.hintId)}"` : ""}>${esc(o.hint)}</p>` : "") + `</section>`;
}

interface RowBase {
  id?: string;
  /** A class of the row's own, after `pane-row` (the checks' and the steps' old names: "top-row", "more-row about"). */
  cls?: string;
  /** More attributes, as markup (`data-id="…"`, `title="…"`). */
  attrs?: string;
  label: string;
  /** One quiet line under the label. */
  hint?: string;
  /** What stands before the words, as markup (an icon, a swatch). */
  leadHtml?: string;
}
const open = (tag: string, kind: RowKind, o: { id?: string; cls?: string; attrs?: string }, more = "", last = ""): string =>
  `<${tag}${tag === "button" ? ` type="button"` : ""} class="pane-row${o.cls ? ` ${o.cls}` : ""}" data-kind="${kind}"${o.id ? ` id="${esc(o.id)}"` : ""}${more}${o.attrs ? ` ${o.attrs}` : ""}${last}>`;
const words = (o: RowBase, labelHtml = esc(o.label)): string =>
  `${o.leadHtml ? `<span class="lead">${o.leadHtml}</span>` : ""}<span class="main"><span class="label" title="${esc(o.label)}">${labelHtml}</span>${o.hint ? `<span class="sub">${esc(o.hint)}</span>` : ""}</span>`;
const trailValue = (text?: string, html?: string): string => (html ? `<span class="value">${html}</span>` : text ? `<span class="value">${esc(text)}</span>` : "");

type RowWords = Omit<RowBase, "id" | "cls" | "attrs"> & { value?: string; valueHtml?: string };
/** What stands inside a go, do or switch row: its lead, its words, its trail. The same whether the row is built here or
 *  is an element another step made (`dressRow`). */
export function rowInnerHtml(kind: "go" | "do" | "switch", o: RowWords): string {
  const trail = kind === "go" ? `<span class="trail">${trailValue(o.value, o.valueHtml)}${PANE_ICONS.go}</span>` : kind === "switch" ? `<span class="trail">${trailValue(o.value, o.valueHtml)}<span class="sw"></span></span>` : "";
  return `${words(o as RowBase)}${trail}`;
}
/** A label that carries its own explanation after a colon ("Top proposals: the most voted") as the two. */
export function labelAndHint(text: string): { label: string; hint?: string } {
  const m = /^([^:]+): (.+)$/.exec(text);
  return m ? { label: m[1]!, hint: m[2]!.charAt(0).toUpperCase() + m[2]!.slice(1) } : { label: text };
}
/** Dress an element another step made (a button it keeps hold of) as one of the rows: the row's class, its kind and its
 *  inside. Its id, its listeners and its other attributes stay as they are. */
export function dressRow(el: HTMLElement, kind: "go" | "do" | "switch", o: RowWords): void {
  // the row's class leads, as on a row built here: `paneFaults` reads an element by its first class, and a row is a row whoever made it
  el.className = ["pane-row", ...el.className.split(/\s+/).filter((c) => c && c !== "pane-row")].join(" ");
  el.dataset.kind = kind;
  el.innerHTML = rowInnerHtml(kind, o);
}

/** Go somewhere: opens another view. Its trail ends in a chevron; a value may stand before it. */
export function goRow(o: RowBase & { value?: string; valueHtml?: string }): string {
  return `${open("button", "go", o)}${rowInnerHtml("go", o)}</button>`;
}
/** Do something: acts at once. No trail. With an address it is a link (a download keeps its own). */
export function doRow(o: RowBase & { href?: string; download?: string }): string {
  if (o.href === undefined) return `${open("button", "do", o)}${rowInnerHtml("do", o)}</button>`;
  return `${open("a", "do", o, "", ` href="${esc(o.href)}"${o.download ? ` download="${esc(o.download)}"` : ""}`)}${rowInnerHtml("do", o)}</a>`;
}
/** Switch: on or off, here. A button that says whether it is pressed; its trail is the drawn switch, a count before it. */
export function switchRow(o: RowBase & { on: boolean; value?: string; valueHtml?: string }): string {
  return `${open("button", "switch", o, ` aria-pressed="${o.on}"`)}${rowInnerHtml("switch", o)}</button>`;
}
/** Switch, over a checkbox (the layers: their boxes keep their attributes, their tick and their change event). */
export function switchInputRow(o: RowBase & { checked: boolean; inputAttrs?: string; value?: string; valueHtml?: string }): string {
  return `${open("label", "switch", o)}<input type="checkbox"${o.inputAttrs ? ` ${o.inputAttrs}` : ""}${o.checked ? " checked" : ""}>${words(o)}<span class="trail">${trailValue(o.value, o.valueHtml)}<span class="sw"></span></span></label>`;
}
/** Value: a fact, its label in a column and what it is after it (markup: text, a link, or the field that changes it).
 *  With no label the value stands alone (a stepper whose own words say what it steps); `forId` makes the label the
 *  field's own. */
export function valueRow(o: { key: string; valueHtml: string; id?: string; cls?: string; attrs?: string; forId?: string }): string {
  const key = !o.key ? "" : o.forId ? `<label class="key" for="${esc(o.forId)}">${esc(o.key)}</label>` : `<span class="key">${esc(o.key)}</span>`;
  // a plain text that may be cut stands as its own title; a control or a link has none
  const title = o.valueHtml && !o.valueHtml.includes("<") ? ` title="${o.valueHtml.replace(/"/g, "&quot;")}"` : "";
  return `${open("div", "value", o)}${key}<span class="val"${title}>${o.valueHtml}</span></div>`;
}
export interface ProposalRowOptions {
  id?: string; cls?: string; attrs?: string;
  /** Its place in a ranked list. */
  rank?: number;
  /** Its colour (the family's, a datum), until the pins' icon stands there. */
  color: string;
  name: string;
  /** By whom, quiet, after the name. */
  by?: string;
  /** A quiet word or two after the name (a place's net). */
  detail?: string;
  /** Its count as words ("+3", "+5, 2 linked", "4 people"). */
  count: string;
  /** My mark after the count, as markup. */
  markHtml?: string;
  /** The one open now. */
  current?: boolean;
  /** At most one small button after the row (the eye, the trash, the conditional +), as markup. */
  actionHtml?: string;
  /** The proposal's pin as markup (30's 56 draws it: the family's colour, the type's icon), in the swatch's place. */
  pinHtml?: string;
}
/** Proposal: one proposal in a list. */
export function proposalRow(o: ProposalRowOptions): string {
  const row = open("button", "proposal", o, "", o.current ? ` aria-current="true"` : "")
    + `<span class="lead">${o.rank !== undefined ? `<span class="rank">${o.rank}.</span>` : ""}${o.pinHtml ?? `<span class="swatch" style="background:${esc(o.color)}" aria-hidden="true"></span>`}</span>`
    + `<span class="main"><span class="label" title="${esc([o.name, o.detail, o.by ? `by ${o.by}` : ""].filter(Boolean).join(" "))}"><span class="name">${esc(o.name)}</span>${o.detail ? `<span class="detail">${esc(o.detail)}</span>` : ""}${o.by ? `<span class="by">${esc(o.by)}</span>` : ""}</span></span>`
    + `<span class="trail"><span class="count">${esc(o.count)}</span>${o.markHtml ?? ""}</span></button>`;
  return o.actionHtml ? `<div class="pane-row-with-action">${row}${o.actionHtml}</div>` : row;
}

// ── holding a view to the system ───────────────────────────────────────────────────────────────
export interface OutlinePart { tag: string; cls: string; id?: string; parts?: OutlinePart[] }
const VOID = new Set(["input", "img", "br", "hr", "path", "circle", "rect", "line", "polyline", "polygon", "ellipse", "use", "source", "meta", "link"]);
/** A view's markup as its top-level elements (tag, first class, id) and, for each section, the section's own. The
 *  markup is this app's own (well nested, attributes quoted); text and comments are passed over. */
export function paneOutline(html: string): OutlinePart[] {
  const top: OutlinePart[] = [];
  const stack: { part: OutlinePart | null; tag: string; through?: boolean }[] = [];
  const tagRe = /<!--[\s\S]*?-->|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:\s+[^\s"'<>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>]+))?)*)\s*(\/?)>/g;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(html))) {
    if (m[1]) { // a closing tag: back out to its opener
      for (let i = stack.length - 1; i >= 0; i--) if (stack[i]!.tag === m[1]!.toLowerCase()) { stack.length = i; break; }
      continue;
    }
    if (!m[2]) continue;
    const tag = m[2].toLowerCase(), attrs = m[3] ?? "";
    const cls = /\bclass\s*=\s*"([^"]*)"/.exec(attrs)?.[1]?.trim().split(/\s+/)[0] ?? "", id = /\bid\s*=\s*"([^"]*)"/.exec(attrs)?.[1];
    // a window (the phone's scrolling list, `top-scroll`) is the section's own: what stands in it stands in the section
    const through = tag === "div" && cls === "top-scroll" && stack.length === 1 && stack[0]!.part?.cls === "pane-section";
    const depth = stack.filter((e) => !e.through).length;
    let part: OutlinePart | null = null;
    if (depth === 0) { part = { tag, cls, ...(id ? { id } : {}) }; top.push(part); }
    else if (!through && depth === 1 && stack.find((e) => !e.through)!.part?.cls === "pane-section") { part = { tag, cls, ...(id ? { id } : {}) }; (stack.find((e) => !e.through)!.part!.parts ??= []).push(part); }
    if (!m[4] && !VOID.has(tag)) stack.push({ part, tag, ...(through ? { through } : {}) });
  }
  return top;
}
/** What a view may hold beside its sections: one sentence of what it is, a quiet line, the vote, a row of buttons, the build line. */
const IN_A_VIEW = new Set(["pane-section", "pane-lead", "pane-hint", "pane-vote", "pane-actions", "build-line", "pane-part"]);
/** What a section may hold: its label, its rows, a quiet line, a row of buttons, the colour key, and a part another step fills. */
const IN_A_SECTION = new Set(["pane-label", "pane-row", "pane-row-with-action", "pane-hint", "pane-actions", "key-grid", "pane-part"]);
/** What in a view's markup is not of the system: each as "tag.class in the view" or "… in a section". None: []. */
export function paneFaults(html: string): string[] {
  const faults: string[] = [];
  const check = (p: OutlinePart, allowed: Set<string>, where: string) => {
    if (!allowed.has(p.cls)) faults.push(`${p.tag}${p.cls ? `.${p.cls}` : ""} in ${where}`);
    else if (p.cls === "pane-part" && !p.id) faults.push(`${p.tag}.pane-part with no id in ${where}`);
  };
  for (const p of paneOutline(html)) {
    check(p, IN_A_VIEW, "the view");
    for (const c of p.parts ?? []) check(c, IN_A_SECTION, "a section");
  }
  return faults;
}
