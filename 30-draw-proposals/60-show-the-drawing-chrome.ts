// The drawing chrome, one menu at a time. Two tools in the toolbar: Add ▾, a button of fixed
// width naming what is armed ("Add : Bench", the name cut with an ellipsis), and Select. Add
// drops a plate below it, the Add menu: a search field over the presets' tree
// (59-group-the-presets: Objects and Paths, their families with a swatch of the family's
// colour, the types with their pictures). Wide, the tree is three columns and hovering a group
// shows what it holds in the next; under 900 px it is a sheet whose groups open in place at a
// tap. Searching flattens it to the matching types; the arrows walk it (Right opens, Left
// closes), Enter picks, Escape or a click elsewhere closes it, and the last group used opens
// next time. An Object arms Place, a Path arms Draw path. The selection has one panel in the
// rail: its picture and name (a name field for create-your-own of mine); its type from the same
// tree and a place's shape or a line's width (a place's size and angle are the selection box's on
// the map; a line's width a slider from 0.1 m), and the note, mine to edit; at the foot the same
// Cast buttons on every drawing, mine or not (+ for, already pressed on what I placed; − against,
// or on mine, taking my + back: with no + left the drawing is hidden, never deleted, and a notice
// offers Undo for 5 s; "Show again" on a hidden one of mine puts the + back; there is no Delete)
// and who is for it by name (a change to someone else's is saved as my own version). A drawing
// whose save failed says "not saved yet" in its card, and one notice beside the status line counts
// them ("Offline: 2 drawings not saved yet") until they are saved. A thing that is there (65),
// selected, has the same card by the same code (cardHtml): "Here today" and its name, no note,
// type or shape, the same Cast row with + to keep it and − to remove it (each a vote on its
// removal, 40's voteOnThing), "For keeping it: n · Against keeping it: m", and who is for and
// against by name; nothing else (Eric, 2026-11-01: Remove and Move were redundant with − and +; a
// move-<kind> is still in the data, made by no button of this card).
// It renders from the tool's state and calls the tool.
import { Vector2, Vector3 } from "three";
import type { App } from "@show-the-ground/05-keep-the-app-state";
import type { Ground } from "@show-the-ground/00-show-the-ground";
import { escapeHtml, renderKeepingFocus } from "@show-the-ground/70-lay-out-the-chrome";
import { CUSTOM_TYPE_ID, TYPES_BY_ID, WIDTH_LIMITS, nameOf, type Shape } from "@vote-on-proposals/10-define-proposal-types";
import { changeOf, hasSupport, netVotes, type Submission, type Vote } from "@vote-on-proposals/20-describe-a-submission";
import { listNames, shortName } from "@vote-on-proposals/35-name-the-voter";
import { polylineLength } from "./10-route-over-the-surface";
import { UNDO_MS, type DrawingTool, type Mode } from "./40-keep-the-drawing-state";
import type { PresetPictures } from "./58-picture-the-presets";
import { findNode, pathTo, presetTree, searchPresets, stepPresets, type PresetKey, type PresetNode } from "./59-group-the-presets";
import { thingName, type Thing } from "./65-pick-what-is-there";

const NARROW = "(max-width: 900px)";
/** A preset's name for the toolbar: without the leading "Add" ("Draw path : Bus lane"). */
const shortLabel = (label: string) => { const s = label.replace(/^add (an? )?/i, ""); return s.charAt(0).toUpperCase() + s.slice(1); };
const TREE = presetTree();
/** Where the Add menu's last open groups are kept between visits. */
const OPEN_KEY = "exit12n.add-menu.open";
const keptOpen = (): string[] => {
  try { const v = JSON.parse(localStorage.getItem(OPEN_KEY) ?? "null") as unknown; return Array.isArray(v) && v.every((k) => typeof k === "string" && findNode(TREE, k)) ? v as string[] : ["b:objects"]; } catch { return ["b:objects"]; }
};
const rowId = (n: PresetNode) => (n.typeId ? `preset-${n.typeId}` : `group-${n.key.replace(/:/g, "-")}`);
const swatch = (n: PresetNode) => (n.colour ? `<span class="swatch" style="background:${n.colour}" aria-hidden="true"></span>` : "");

/** Whether the drawing shortcuts (Backspace, Delete, R, Escape) apply with the focus where it is: on the page itself
 *  or the canvas, never in a text field, a button or anything editable (Backspace there edits text, as it should). */
export function shortcutsApplyTo(target: { tagName?: string; isContentEditable?: boolean } | null): boolean {
  if (!target) return true;
  const tag = target.tagName?.toUpperCase();
  return (tag === "BODY" || tag === "CANVAS") && !target.isContentEditable;
}
/** What the notice says when my + is taken back, said before the store answers (from the drawing as it stands and my
 *  vote on it): Hidden when no + but mine is on it, else only mine goes. */
export function withdrawWordsBefore(s: Pick<Submission, "votes">, myVote: -1 | 0 | 1): string {
  return s.votes.filter((v) => v.dir === 1).length - (myVote === 1 ? 1 : 0) > 0 ? "Your + is taken back" : "Hidden";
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
  const n = unsaved === 1 ? "1 drawing not saved yet" : `${unsaved} drawings not saved yet`;
  if (storeKind === "memory") return unsaved ? `Offline: ${n}` : "Offline: the votes API is not answering · drawings are kept in this browser until it does";
  return unsaved ? `${n} · trying again` : "";
}

/** What a card in the rail shows. The proposal card and the here-today card are this one shape, drawn by cardHtml
 *  (every string is markup, already escaped). */
export interface CardView {
  icon: string;
  eyebrow: string;
  /** The name: a line, or the create-your-own name field. */
  name: string;
  /** The shaping fields under the head (type, shape, width), or "". */
  fields: string;
  /** The note block, or null for none (a thing that is there has no note). */
  note: string | null;
  /** The meta line (by whom, the size), or "" for none. */
  meta: string;
  /** A hint over the Cast row (hidden, "Show again"), or "". */
  hint: string;
  cast: { downPressed: boolean; downDisabled: boolean; downTitle: string; downAria: string; upPressed: boolean; upTitle: string; upAria: string; net: number; tally: string;
    /** The tally may break between its parts (the long keep and remove wording; each part stays whole). */
    wraps?: boolean };
  /** Who is for and who against, by name ("" for nobody), with their words ("For", "For keeping it"). */
  names: { forWord: string; supporters: string; againstWord: string; opponents: string };
  /** Buttons under the Cast row (a thing's Remove and Move), or "". */
  actions: string;
}
const nb = (s: string) => s.replace(/ /g, "&nbsp;");
/** Who voted one way, by name (35-name-the-voter.ts fills the names in): "Amber Capybara, Maya and 2 more". */
const namedVoters = (votes: readonly Vote[], dir: 1 | -1) => listNames(votes.filter((v) => v.dir === dir && v.name).map((v) => shortName(v.name!)));
/** A card: the head, the fields, the note, the meta line, the Cast row (− and +, the net and the tally), who is for and
 *  against, and the actions. */
export function cardHtml(v: CardView): string {
  const c = v.cast;
  return `
      <div class="head">
        ${v.icon}
        <div class="title"><div class="eyebrow">${v.eyebrow}</div>
          ${v.name}</div>
        <div class="tools"><button id="close" title="Close" aria-label="Close the selection">–</button></div>
      </div>
      ${v.fields}
      ${v.note ?? ""}
      ${v.meta ? `<div class="meta">${v.meta}</div>` : ""}
      ${v.hint}
      <div class="cast-row" id="cast"><span class="label">Cast</span>
        <div class="cast">
          <button class="down" id="cast-down" aria-pressed="${c.downPressed}" ${c.downDisabled ? "disabled" : ""}
            title="${c.downTitle}" aria-label="${c.downAria}">−</button>
          <button class="up" id="cast-up" aria-pressed="${c.upPressed}" title="${c.upTitle}" aria-label="${c.upAria}">+</button>
        </div>
        <span class="tally"><span class="net">${c.net > 0 ? "+" : ""}${c.net}</span> <span class="muted${c.wraps ? "" : " nowrap"}">${c.tally}</span></span>
      </div>
      ${v.actions}
      ${v.names.supporters ? `<div class="hint" id="supporters">${v.names.forWord}: ${escapeHtml(v.names.supporters)}</div>` : ""}
      ${v.names.opponents ? `<div class="hint" id="opponents">${v.names.againstWord}: ${escapeHtml(v.names.opponents)}</div>` : ""}`;
}
/** The here-today card of a thing that is there: "Here today", its name, the Cast row (its removal's votes read as keep
 *  (−) and remove (+); my vote as the card shows it, `myVote`: +1 keep, −1 remove), the tally and who is for and against. */
export function thingCardHtml(t: Thing, removal: Submission | null, myVote: -1 | 0 | 1, icon: string): string {
  const votes = removal?.votes ?? [];
  const keep = votes.filter((v) => v.dir === -1).length, remove = votes.length - keep;
  const road = t.kind === "road";
  return cardHtml({
    icon, eyebrow: "Here today", name: `<div class="name">${escapeHtml(thingName(t))}</div>`, fields: "", note: null, meta: "", hint: "",
    cast: {
      downPressed: myVote === -1, downDisabled: false, downTitle: road ? "Close it to cars" : "Remove it", downAria: `${road ? "Vote to close it to cars" : "Vote to remove it"}, ${remove} so far`,
      upPressed: myVote === 1, upTitle: road ? "Keep it open" : "Keep it", upAria: `${road ? "Vote to keep it open" : "Vote to keep it"}, ${keep} so far`,
      net: keep - remove, tally: `${nb(`For keeping it: ${keep}`)} · ${nb(`Against keeping it: ${remove}`)}`, wraps: true,
    },
    names: { forWord: "For keeping it", supporters: namedVoters(votes, -1), againstWord: "Against keeping it", opponents: namedVoters(votes, 1) },
    actions: "",
  });
}

export class DrawingChrome {
  private readonly presets = Object.assign(document.createElement("div"), { className: "plate popover presets", id: "presets" });
  private readonly card = Object.assign(document.createElement("div"), { className: "plate card", id: "draw-card" });
  /** One line beside the status line: the drawings not saved yet, and Undo for 5 s after a + is taken back. */
  private readonly notice = Object.assign(document.createElement("div"), { className: "plate status notice", id: "draw-notice" });
  private undo: { words: string; timer: ReturnType<typeof setTimeout> } | null = null;
  /** The notice as last rendered (it is redrawn only when its words change, so its buttons stay put under a click). */
  private noticeHtml = "";
  private search = "";
  /** The row the arrow keys have reached in the Add menu (a group's or a type's key), and the groups open in it. */
  private active: string | null = null;
  private open: string[] = keptOpen();
  private popupFor: string | null = null;
  /** The panel's type switcher: shown or not, and which of its families is open. */
  private typesShown = false;
  private popupOpen: string | null = null;

  constructor(private readonly app: App, private readonly ground: Ground, private readonly tool: DrawingTool, private readonly act: (p: Promise<unknown>, what: string) => void,
    private readonly pictures: PresetPictures) {
    document.body.append(this.presets);
    ground.rail.appendChild(this.card);
    (document.getElementById("chrome") ?? document.body).appendChild(this.notice);
    this.presets.hidden = true;
    this.card.hidden = true;
    this.notice.hidden = true;
    app.on("menu", () => this.renderPresets());
    // a picture arrived: swap it in where City Edit's icon stood
    pictures.onChange = () => { this.renderTools(); this.renderList(); this.renderCard(); };
    // a click elsewhere closes the Add menu; the columns turn into a sheet under 900 px
    document.addEventListener("pointerdown", (e) => {
      const t = e.target as HTMLElement;
      if (app.state.menu === "presets" && !this.presets.contains(t) && !document.getElementById("tool-add")?.contains(t)) app.setMenu(null);
    });
    window.matchMedia(NARROW).addEventListener("change", () => this.renderList());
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

  // ── the notice: not saved yet, and Undo ────────────────────────────────
  private renderNotice(): void {
    const standing = noticeText(this.app.state.storeKind, this.tool.unsavedDrawings().length);
    const parts = [
      this.undo ? `<span id="undo-words">${escapeHtml(this.undo.words)}.</span> <button type="button" class="link" id="undo">Undo</button>` : "",
      standing ? `<span id="unsaved-words">${escapeHtml(standing)}</span>${this.tool.unsavedDrawings().length ? ` <button type="button" class="link" id="retry-saves">Try now</button>` : ""}` : "",
    ].filter(Boolean);
    this.notice.hidden = !parts.length;
    const html = parts.length ? `<span role="status" aria-live="polite">${parts.join(" · ")}</span>` : "";
    if (html === this.noticeHtml) return;
    this.noticeHtml = html;
    if (!html) { this.notice.innerHTML = ""; return; }
    this.notice.dataset.level = standing && !this.undo ? "error" : "info";
    renderKeepingFocus(this.notice, html);
    this.notice.querySelector("#undo")?.addEventListener("click", () => this.act(this.undoWithdraw(), "Putting your + back"));
    this.notice.querySelector("#retry-saves")?.addEventListener("click", () => this.act(this.tool.retrySaves(), "Saving the drawings"));
  }
  /** Take my + back from the selection (the "−", the "+" pressed again, Backspace, Delete): the tool hides or drops
   *  it at once, and the notice offers Undo for UNDO_MS from then, before the store answers (the tool writes the Undo's
   *  + after the withdrawal); a refusal takes the notice down (the tool puts the drawing back). */
  async withdrawSelected(): Promise<void> {
    const sel = this.tool.selected();
    if (!sel || !this.tool.editable(sel)) return;
    const words = this.tool.isProvisional(sel) ? "Dropped (it was not saved yet)" : withdrawWordsBefore(sel, this.tool.myVoteOn(sel));
    let shown: { words: string; timer: ReturnType<typeof setTimeout> } | null = null;
    await noticeFirst(words, (w) => {
      if (this.undo) clearTimeout(this.undo.timer);
      shown = this.undo = { words: w, timer: setTimeout(() => { if (this.undo === shown) { this.undo = null; this.renderNotice(); } }, UNDO_MS) };
      this.renderNotice();
    }, () => {
      if (shown && this.undo === shown) { clearTimeout(shown.timer); this.undo = null; this.renderNotice(); }
    }, () => this.tool.withdrawSelected());
  }
  private async undoWithdraw(): Promise<void> {
    if (this.undo) { clearTimeout(this.undo.timer); this.undo = null; }
    const done = await this.tool.undoWithdraw();
    this.renderNotice();
    if (!done) this.app.status("Too late to undo: the + can be cast again from the drawing's card", "info");
  }

  // ── the toolbar's tools: Add ▾ and Select ──────────────────────────────
  private renderTools(): void {
    const t = this.tool;
    const armed = TYPES_BY_ID.get(t.style.typeId);
    const adding = t.mode === "place" || t.mode === "path";
    const named = adding && armed && (t.mode === "place" ? armed.kind === "point" : armed.kind === "line");
    const open = this.app.state.menu === "presets";
    renderKeepingFocus(this.ground.controls.tools, `
      <button type="button" class="tool add ${adding || open ? "active" : ""}" id="tool-add" aria-haspopup="tree" aria-expanded="${open}" aria-controls="presets" aria-pressed="${adding}"
        title="Add a proposal: an object to place or a path to draw">
        <span class="glyph" aria-hidden="true">＋</span><span class="word">Add</span><span class="armed">${named && armed ? `: ${this.icon(armed.id)}<span class="hint">${escapeHtml(shortLabel(armed.label))}</span>` : ""}</span><span class="caret" aria-hidden="true">▾</span></button>
      <button type="button" class="tool ${t.mode === "select" ? "active" : ""}" id="tool-select" data-mode="select" aria-pressed="${t.mode === "select"}" title="Select, move and reshape drawings">
        <span class="glyph" aria-hidden="true">↖</span> Select</button>`);
    const tools = this.ground.controls.tools;
    tools.querySelector("#tool-add")!.addEventListener("click", () => this.openPresets(this.app.state.menu !== "presets"));
    tools.querySelector("#tool-select")!.addEventListener("click", () => this.chooseTool("select"));
  }
  private chooseTool(mode: Mode): void {
    this.tool.setMode(mode);
    this.app.setMenu(null);
    this.app.clearStatus();
  }

  // ── the Add menu: Objects and Paths, by family, as columns or a sheet ──
  private openPresets(open: boolean): void {
    this.search = ""; this.active = null;
    this.app.setMenu(open ? "presets" : null);
    if (open) this.presets.querySelector<HTMLInputElement>("#preset-search")?.focus();
    this.renderTools();
  }
  private renderPresets(): void {
    const open = this.app.state.menu === "presets";
    this.presets.hidden = !open;
    const button = document.getElementById("tool-add");
    button?.setAttribute("aria-expanded", String(open));
    if (!open) return;
    // anchored under the Add button (under 900 px the sheet spans the screen)
    this.presets.style.left = button && !window.matchMedia(NARROW).matches ? `${Math.round(button.getBoundingClientRect().left)}px` : "";
    if (!this.presets.querySelector("#preset-search")) {
      this.presets.classList.add("add-menu");
      this.presets.innerHTML = `
        <div class="eyebrow" id="preset-title">Add a proposal</div>
        <input id="preset-search" placeholder="Search objects and paths…" aria-label="Search the objects and paths" aria-controls="preset-list" aria-autocomplete="list" role="combobox" aria-expanded="true">
        <div id="preset-list" role="tree" aria-labelledby="preset-title"></div>
        <div class="hint">An object: click the ground (R turns it). A path: press on the ground and drag.</div>`;
      const input = this.presets.querySelector<HTMLInputElement>("#preset-search")!;
      input.addEventListener("input", () => { this.search = input.value; this.active = null; this.renderList(); });
      input.addEventListener("keydown", (e) => this.onSearchKey(e));
    }
    this.renderList();
  }
  private typeRow(n: PresetNode, counts: Map<string, number>, trail = ""): string {
    const id = n.typeId!;
    return `<div class="row type ${id === this.tool.style.typeId ? "active" : ""} ${n.key === this.active ? "cursor" : ""}" role="treeitem" aria-level="${n.level}" id="${rowId(n)}" data-key="${n.key}" data-type="${id}" aria-selected="${id === this.tool.style.typeId}">
      ${this.icon(id)}<span class="name">${escapeHtml(n.label)}${trail ? `<span class="trail">${escapeHtml(trail)}</span>` : ""}</span><span class="n">${counts.get(id) ?? ""}</span></div>`;
  }
  private groupRow(n: PresetNode): string {
    const open = this.open.includes(n.key);
    return `<div class="row group ${open ? "open" : ""} ${n.key === this.active ? "cursor" : ""}" role="treeitem" aria-level="${n.level}" aria-expanded="${open}" id="${rowId(n)}" data-key="${n.key}">
      ${swatch(n)}<span class="name">${escapeHtml(n.label)}</span><span class="more" aria-hidden="true">›</span></div>`;
  }
  private rowsOf(nodes: PresetNode[], counts: Map<string, number>): string {
    return nodes.map((n) => (n.typeId ? this.typeRow(n, counts) : this.groupRow(n))).join("");
  }
  /** Columns (wide): the branches, the open branch's families, the open family's types. A sheet (narrow): each
   *  group's rows under it while it is open. A search: the matching types, each with its trail. */
  private renderList(): void {
    const list = this.presets.querySelector<HTMLElement>("#preset-list");
    if (!list || this.presets.hidden) return;
    const counts = new Map<string, number>();
    for (const s of this.tool.subs.values()) counts.set(s.typeId, (counts.get(s.typeId) ?? 0) + 1);
    const narrow = window.matchMedia(NARROW).matches;
    const hits = searchPresets(TREE, this.search);
    list.className = this.search.trim() ? "found" : narrow ? "sheet" : "columns";
    if (this.search.trim()) {
      list.innerHTML = hits.length ? hits.map((h) => this.typeRow(h.node, counts, h.trail)).join("") : `<div class="empty muted">Nothing matches.</div>`;
    } else if (narrow) {
      const nested = (nodes: PresetNode[]): string => nodes.map((n) => (n.typeId ? this.typeRow(n, counts)
        : `${this.groupRow(n)}${this.open.includes(n.key) ? `<div class="kids" role="group">${nested(n.children)}</div>` : ""}`)).join("");
      list.innerHTML = nested(TREE);
    } else {
      const branch = findNode(TREE, this.open[0] ?? ""), family = findNode(TREE, this.open[1] ?? "");
      list.innerHTML = `
        <div class="col" role="group" data-col="1">${this.rowsOf(TREE, counts)}</div>
        <div class="col" role="group" data-col="2">${branch ? this.rowsOf(branch.children, counts) : ""}</div>
        <div class="col" role="group" data-col="3">${family ? this.rowsOf(family.children, counts) : `<div class="empty muted">Hover a family to see its types.</div>`}</div>`;
    }
    list.querySelectorAll<HTMLElement>(".row").forEach((r) => {
      const key = r.dataset.key!;
      if (r.dataset.type) { r.addEventListener("click", () => this.choosePreset(r.dataset.type!)); return; }
      // a hover shows what a group holds (columns); a tap or a click opens it, and on the sheet a second one closes it
      r.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse" && !narrow) this.openGroup(key); });
      r.addEventListener("click", () => this.openGroup(key, narrow && this.open.includes(key)));
    });
    // a type in a branch's own column (create-your-own) closes the family beside it on hover
    list.querySelectorAll<HTMLElement>(".col .row.type").forEach((r) => r.addEventListener("pointerenter", (e) => {
      const n = findNode(TREE, r.dataset.key!);
      if (e.pointerType === "mouse" && n?.level === 2 && this.open.length > 1) { this.open = pathTo(TREE, n.parent!); this.renderList(); }
    }));
    const input = this.presets.querySelector<HTMLInputElement>("#preset-search");
    const activeNode = this.active ? findNode(TREE, this.active) : null;
    input?.setAttribute("aria-activedescendant", activeNode ? rowId(activeNode) : "");
    if (activeNode) document.getElementById(rowId(activeNode))?.scrollIntoView({ block: "nearest" });
  }
  private openGroup(key: string, close = false): void {
    const next = close ? pathTo(TREE, key).slice(0, -1) : pathTo(TREE, key);
    if (next.join() === this.open.join()) return;
    this.open = next;
    this.renderList();
  }
  private choosePreset(typeId: string): void {
    const t = TYPES_BY_ID.get(typeId);
    if (!t) return;
    // an Object arms Place, a Path arms Draw path; the groups it came from open next time
    const mode: Mode = t.kind === "line" ? "path" : "place";
    if (this.tool.mode !== mode) this.tool.setMode(mode);
    this.act(this.tool.pickType(t), "Choosing the preset");
    const leaf = TREE.flatMap((b) => [b, ...b.children]).flatMap((n) => [n, ...n.children]).find((n) => n.typeId === typeId);
    if (leaf?.parent) { this.open = pathTo(TREE, leaf.parent); try { localStorage.setItem(OPEN_KEY, JSON.stringify(this.open)); } catch { /* a private window */ } }
    // the menu steps aside so the ground is free to click; Add reopens it
    this.app.setMenu(null);
    this.app.status(t.kind === "line" ? "Press on the ground and drag to draw it; let go to finish" : "Click the ground to place it · R turns it", "info");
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
      const ids = searchPresets(TREE, this.search).map((h) => h.node.key);
      const at = this.active ? ids.indexOf(this.active) : -1;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        this.active = ids[Math.max(0, Math.min(ids.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))] ?? null;
        this.renderList();
      } else if (e.key === "Enter") {
        e.preventDefault();
        const n = findNode(TREE, this.active ?? ids[0] ?? "");
        if (n?.typeId) this.choosePreset(n.typeId);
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

  // ── the selection's panel in the rail: one for shaping it and voting on it ──
  /** The panel's type: a button that shows the same tree under it (the families of the selection's branch, then
   *  their types; a tap opens a family), the selection's own family open at first. */
  private typeSwitcher(s: Submission): string {
    const branch = TREE[s.kind === "line" ? 1 : 0]!;
    const label = escapeHtml(TYPES_BY_ID.get(s.typeId)?.label ?? s.typeId);
    const rows = (nodes: PresetNode[]): string => nodes.map((n) => n.typeId
      ? `<button type="button" class="row type ${n.typeId === s.typeId ? "active" : ""}" data-type="${n.typeId}">${this.icon(n.typeId)}<span class="name">${escapeHtml(n.label)}</span></button>`
      : `<button type="button" class="row group ${this.popupOpen === n.key ? "open" : ""}" data-key="${n.key}" aria-expanded="${this.popupOpen === n.key}">${swatch(n)}<span class="name">${escapeHtml(n.label)}</span><span class="more" aria-hidden="true">›</span></button>${this.popupOpen === n.key ? `<div class="kids">${rows(n.children)}</div>` : ""}`).join("");
    return `<div class="field"><span class="label">Type</span><button type="button" class="type-button" id="pop-type" aria-expanded="${this.typesShown}"><span class="name">${label}</span><span aria-hidden="true">▾</span></button></div>
      ${this.typesShown ? `<div class="type-tree" id="pop-types">${rows(branch.children)}</div>` : ""}`;
  }
  /** The shaping fields: its type, and a place's shape or a line's width (a place's size and angle are the selection
   *  box's on the map, with its own readouts). On someone else's drawing a change is saved as my own version. */
  private shapeFields(s: Submission): string {
    if (s.kind === "line") {
      // a slider (the arrows step it 0.1 m), the width beside it
      const lim = WIDTH_LIMITS.line;
      return `${this.typeSwitcher(s)}<div class="field"><label class="label" for="pop-wn">Width</label><input id="pop-wn" type="range" min="${lim.min}" max="${lim.max}" step="0.1" value="${+s.widthM.toFixed(1)}"><output id="pop-wn-out" for="pop-wn" class="qty">${s.widthM.toFixed(1)}&nbsp;m</output></div>`;
    }
    return `${this.typeSwitcher(s)}
      <div class="field" role="radiogroup" aria-label="Shape">
        <span class="label">Shape</span>
        <span class="segs"><button type="button" class="seg" id="pop-circle" role="radio" aria-checked="${s.shape !== "square"}">○&nbsp;Circle</button><button type="button" class="seg" id="pop-square" role="radio" aria-checked="${s.shape === "square"}">□&nbsp;Square</button></span>
      </div>`;
  }
  /** On a narrow screen the popup and the sheet cover the lower half: a new selection there glides up into the
   *  upper part of the view (the camera keeps it a quarter of the way down while it settles). */
  private keepInView(sel: Submission): void {
    if (!window.matchMedia(NARROW).matches) return;
    const c = sel.kind === "point" ? sel.coords[0]! : sel.coords[Math.floor(sel.coords.length / 2)]!;
    const world = new Vector3(c[0], this.ground.surfaceHeightAt(c[0], c[1]), -c[1]);
    const v = world.clone().project(this.ground.camera);
    if (v.y > 0.1) return; // already in the upper part
    this.ground.rig.holdUnder(world, new Vector2(v.x, 0.5));
  }

  // ── the selection's panel ──────────────────────────────────────────────
  private renderCard(): void {
    const sel = this.tool.selected(), thing = sel ? null : this.tool.selectedThing;
    this.card.hidden = !sel && !thing;
    if (thing) { this.popupFor = null; this.typesShown = false; this.renderThingCard(thing); return; }
    if (!sel) { this.popupFor = null; this.typesShown = false; return; }
    // a new selection: the switcher folded, its own family the one to open
    const fresh = this.popupFor !== sel.id;
    if (fresh) { this.typesShown = false; this.popupOpen = pathTo(TREE, `t:${sel.kind === "line" ? "paths" : "objects"}:${sel.typeId}`)[1] ?? null; }
    this.popupFor = sel.id;
    renderKeepingFocus(this.card, this.cardHtml(sel));
    this.bindCard(sel);
    if (fresh) this.keepInView(sel);
  }
  /** A thing that is there, selected: the here-today card, by the same cardHtml, its buttons bound to the tool. */
  private renderThingCard(thing: Thing): void {
    const t = this.tool, mine = t.thingVote(thing);
    renderKeepingFocus(this.card, thingCardHtml(thing, t.removalFor(thing), mine, ""));
    const card = this.card;
    card.querySelector("#close")!.addEventListener("click", () => t.selectExisting(null));
    // + keeps it and − removes it, each pressed again takes my vote back (a removal with no votes left hides)
    card.querySelector("#cast-up")?.addEventListener("click", () => this.act(t.voteOnThing(thing, mine === 1 ? 0 : 1), "Voting"));
    card.querySelector("#cast-down")?.addEventListener("click", () => this.act(t.voteOnThing(thing, mine === -1 ? 0 : -1), "Voting"));
  }
  private cardHtml(sel: Submission): string {
    const t = this.tool, mine = t.isMine(sel), editable = t.editable(sel), shapeable = t.shapeable(sel), myVote = t.myVoteOn(sel), provisional = t.isProvisional(sel), unsaved = t.isUnsaved(sel);
    const up = sel.votes.filter((v) => v.dir === 1).length, dn = sel.votes.length - up;
    // a change to what's there (a removal or a move) keeps the thing's type and size; a + on a removal is against keeping it
    const change = changeOf(sel.typeId), removal = change?.action === "remove";
    const size = sel.kind === "line" ? `${nb(`${polylineLength(sel.coords).toFixed(0)} m`)} long, ${nb(`${sel.widthM.toFixed(1)} m`)} wide` : `${sel.shape === "square" ? "square" : "circle"}, ${nb(`${(sel.widthM / 2).toFixed(1)} m`)} radius`;
    const custom = sel.typeId === CUSTOM_TYPE_ID && editable;
    return cardHtml({
      icon: this.icon(sel.typeId),
      eyebrow: `${change ? `Here today · ${removal ? "removal" : "move"}` : sel.kind === "line" ? "Route proposal" : "Proposal"}${unsaved ? ` · <span id="unsaved" title="${escapeHtml(t.unsavedWhy(sel) ?? "")}">not saved yet</span>` : !provisional && !up ? " · hidden (no +)" : ""}`,
      name: custom ? `<input id="pop-name" class="name" maxlength="60" aria-label="Name" placeholder="What is it?" value="${escapeHtml(sel.label ?? "")}">` : `<div class="name">${escapeHtml(nameOf(sel))}</div>`,
      fields: shapeable && !change ? this.shapeFields(sel) : "",
      note: `<div class="eyebrow" style="margin-top:10px">Note</div>
      ${editable ? `<textarea id="note" maxlength="500" aria-label="Note" placeholder="What goes here, and why?">${escapeHtml(sel.note ?? "")}</textarea>` : `<div class="description">${sel.note ? escapeHtml(sel.note) : "<span class=muted>No note.</span>"}</div>`}`,
      meta: `${sel.authorName ? `By ${escapeHtml(sel.authorName)} · ` : ""}${size}${editable ? (sel.kind === "line" ? " · drag the line to bend it, an end to move it" : " · the box turns and sizes it") : ""}`,
      hint: mine && !provisional && !up ? `<div class="hint" id="hidden-hint">Hidden: no + is left on it. <button type="button" class="link" id="show-again">Show again</button></div>` : "",
      cast: {
        downPressed: !mine && myVote === -1, downDisabled: mine && myVote !== 1 && !provisional,
        downTitle: mine ? (provisional ? "Drop it (it is not saved yet)" : "Take your + back (with no + left it is hidden, not deleted; Undo for 5 s)") : removal ? "Keep it" : "Vote against",
        downAria: mine ? "Take your vote back" : `${removal ? "Vote to keep it" : "Vote against"}, ${dn} so far`,
        upPressed: myVote === 1, upTitle: removal ? "Remove it" : "Vote for", upAria: `${removal ? "Vote to remove it" : "Vote for"}, ${up} so far`,
        net: netVotes(sel),
        tally: removal ? `${nb(`Against keeping it: ${up}`)} · ${nb(`For keeping it: ${dn}`)}` : `${up}&nbsp;for · ${dn}&nbsp;against`, wraps: removal,
      },
      names: provisional ? { forWord: "", supporters: "", againstWord: "", opponents: "" }
        : { forWord: removal ? "Against keeping it" : "For", supporters: namedVoters(sel.votes, 1), againstWord: removal ? "For keeping it" : "Against", opponents: namedVoters(sel.votes, -1) },
      actions: "",
    });
  }
  private bindCard(sel: Submission): void {
    const t = this.tool, card = this.card, myVote = t.myVoteOn(sel);
    card.querySelector("#close")!.addEventListener("click", () => t.select(null));
    // one path for every drawing: + toggles my +, − my −; on mine either takes my + back (withdrawSelected: hidden
    // with no + left, never deleted, Undo in the notice)
    const cast = (dir: 1 | -1 | 0) => this.act(t.vote(dir), "Voting");
    const mine = t.isMine(sel);
    card.querySelector("#cast-up")?.addEventListener("click", () => (mine && myVote === 1 ? this.act(this.withdrawSelected(), "Taking your + back") : cast(myVote === 1 ? 0 : 1)));
    card.querySelector("#cast-down")?.addEventListener("click", () => (mine ? this.act(this.withdrawSelected(), "Taking your + back") : cast(myVote === -1 ? 0 : -1)));
    card.querySelector("#show-again")?.addEventListener("click", () => this.act(t.showAgain(sel.id), "Showing it again"));
    const note = card.querySelector<HTMLTextAreaElement>("#note");
    let noteTimer: ReturnType<typeof setTimeout> | null = null;
    note?.addEventListener("input", () => { if (noteTimer) clearTimeout(noteTimer); noteTimer = setTimeout(() => this.act(t.setNote(note.value), "Saving the note"), 600); });
    note?.addEventListener("change", () => { if (noteTimer) clearTimeout(noteTimer); this.act(t.setNote(note.value), "Saving the note"); });
    if (!t.shapeable(sel)) return;
    card.querySelector("#pop-type")?.addEventListener("click", () => { this.typesShown = !this.typesShown; this.renderCard(); });
    card.querySelector("#pop-types .row.type.active")?.scrollIntoView({ block: "nearest" });
    card.querySelectorAll<HTMLButtonElement>("#pop-types .row.group").forEach((b) => b.addEventListener("click", () => {
      this.popupOpen = this.popupOpen === b.dataset.key ? null : b.dataset.key!; this.renderCard();
    }));
    card.querySelectorAll<HTMLButtonElement>("#pop-types .row.type").forEach((b) => b.addEventListener("click", () => {
      this.typesShown = false; this.act(t.pickType(TYPES_BY_ID.get(b.dataset.type!)!), "Changing the type");
    }));
    const style = (s: { widthM?: number; shape?: Shape }) => this.act(t.setStyle(s), "Shaping the drawing");
    card.querySelector("#pop-circle")?.addEventListener("click", () => style({ shape: "circle" }));
    card.querySelector("#pop-square")?.addEventListener("click", () => style({ shape: "square" }));
    // the slider widens the line on the map and its readout as it moves (a quiet change, so the panel is not redrawn
    // under the hand); the width is saved once the slider rests (a drag let go, or a run of arrow keys)
    const width = card.querySelector<HTMLInputElement>("#pop-wn"), widthOut = card.querySelector<HTMLOutputElement>("#pop-wn-out");
    let widthTimer: ReturnType<typeof setTimeout> | null = null;
    width?.addEventListener("input", () => {
      if (widthOut) widthOut.innerHTML = `${(+width.value).toFixed(1)}&nbsp;m`;
      this.act(t.setStyle({ widthM: +width.value }, true), "Shaping the drawing");
      if (widthTimer) clearTimeout(widthTimer);
      widthTimer = setTimeout(() => style({ widthM: +width.value }), 400);
    });
    const name = card.querySelector<HTMLInputElement>("#pop-name");
    name?.addEventListener("change", () => this.act(t.setLabel(name.value), "Naming the proposal"));
    name?.addEventListener("keydown", (e) => { if (e.key === "Enter") name.blur(); });
  }
}
