// The drawing chrome, one menu at a time. Three tools in the toolbar (Place, Draw path,
// Select), the armed one naming its preset with its picture; the preset menu, open only
// while Place or Draw path is (a searchable list with a picture of each preset: for Place
// the meeting's presets first, "create your own" last; for Draw path every route type;
// arrows, Enter and Escape work in it); a popup beside the selected drawing of mine that
// shapes it (a place: circle or square and its radius, a name for create-your-own; a line:
// its type and width), and for a new drawing the + that places it; and the selection's
// card in the rail: what it is, the Cast buttons (− against, + for), the note. Under 900 px
// the popup sits just above the bottom sheet. It renders from the tool's state and calls the tool.
import { Vector2, Vector3 } from "three";
import type { App } from "@show-the-ground/05-keep-the-app-state";
import type { Ground } from "@show-the-ground/00-show-the-ground";
import { escapeHtml, renderKeepingFocus } from "@show-the-ground/70-lay-out-the-chrome";
import { CUSTOM_TYPE_ID, PLACE_PRESETS, TYPES_BY_ID, WIDTH_LIMITS, nameOf, typesOfKind, type ProposalType, type Shape } from "@vote-on-proposals/10-define-proposal-types";
import { netVotes, type Submission } from "@vote-on-proposals/20-describe-a-submission";
import { polylineLength } from "./10-route-over-the-surface";
import type { DrawingTool, Mode } from "./40-keep-the-drawing-state";
import type { PresetPictures } from "./58-picture-the-presets";

const NARROW = "(max-width: 900px)";
/** A preset's name for the toolbar: without the leading "Add" ("Draw path : Bus lane"). */
const shortLabel = (label: string) => { const s = label.replace(/^add (an? )?/i, ""); return s.charAt(0).toUpperCase() + s.slice(1); };
const TOOLS: [Mode, string, string, string][] = [
  ["place", "Place", "◻", "Place a proposal from the presets"],
  ["path", "Draw path", "⟋", "Choose a route type, then press on the ground and drag: the path follows the terrain"],
  ["select", "Select", "↖", "Select, move and reshape drawings"],
];

export class DrawingChrome {
  private readonly presets = Object.assign(document.createElement("div"), { className: "plate popover presets", id: "presets" });
  private readonly popup = Object.assign(document.createElement("div"), { className: "plate popup", id: "shape-popup" });
  private readonly card = Object.assign(document.createElement("div"), { className: "plate card", id: "draw-card" });
  private search = "";
  /** The preset the arrow keys have reached in the open menu. */
  private activeType: string | null = null;
  private popupFor: string | null = null;

  constructor(private readonly app: App, private readonly ground: Ground, private readonly tool: DrawingTool, private readonly act: (p: Promise<unknown>, what: string) => void,
    private readonly pictures: PresetPictures) {
    document.body.append(this.presets, this.popup);
    ground.rail.appendChild(this.card);
    this.presets.hidden = true;
    this.popup.hidden = true;
    this.card.hidden = true;
    // one menu at a time: the popup steps aside while the presets or the layers are open
    app.on("menu", () => { this.renderPresets(); this.renderPopup(); });
    ground.controls.addToggle("show-others", "Others' drawings", tool.showOthers, (on) => tool.setShowOthers(on));
    ground.onFrame(() => this.placePopup());
    window.addEventListener("resize", () => this.placePopup());
    // a picture arrived: swap it in where City Edit's icon stood
    pictures.onChange = () => { this.renderTools(); this.renderList(); this.renderPopup(); this.renderCard(); };
  }
  private icon(typeId: string, cls = "preset-icon"): string {
    return `<img class="${cls}" src="${this.pictures.url(typeId)}" width="20" height="20" alt="" aria-hidden="true">`;
  }

  render(): void {
    this.renderTools();
    this.renderPresets();
    this.renderPopup();
    this.renderCard();
  }

  // ── the toolbar's tools ────────────────────────────────────────────────
  private renderTools(): void {
    const t = this.tool;
    const armed = TYPES_BY_ID.get(t.style.typeId);
    const names = (mode: Mode) => mode === t.mode && armed && (mode === "place" ? armed.kind === "point" : mode === "path" && armed.kind === "line");
    renderKeepingFocus(this.ground.controls.tools, TOOLS.map(([mode, label, glyph, title]) => `
      <button type="button" class="tool ${t.mode === mode ? "active" : ""}" id="tool-${mode}" data-mode="${mode}" aria-pressed="${t.mode === mode}" title="${title}">
        <span class="glyph" aria-hidden="true">${glyph}</span> ${label}${names(mode) && armed ? `<span class="armed">: ${this.icon(armed.id)}<span class="hint">${escapeHtml(shortLabel(armed.label))}</span></span>` : ""}</button>`).join(""));
    this.ground.controls.tools.querySelectorAll<HTMLButtonElement>("button[data-mode]").forEach((b) => b.addEventListener("click", () => this.chooseTool(b.dataset.mode as Mode)));
  }
  private chooseTool(mode: Mode): void {
    if (mode === "place" || mode === "path") {
      // a second press on the armed tool reopens its presets
      if (this.tool.mode !== mode) this.tool.setMode(mode);
      this.openPresets(true);
      if (mode === "path") this.app.status("Choose a route type, then press on the ground and drag; let go to finish", "info");
      return;
    }
    this.tool.setMode(mode);
    this.app.setMenu(null);
    this.app.clearStatus();
  }

  // ── the preset menu (Place: things to place; Draw path: route types) ───
  private openPresets(open: boolean): void {
    this.search = ""; this.activeType = null;
    this.app.setMenu(open ? "presets" : null);
    if (open) this.presets.querySelector<HTMLInputElement>("#preset-search")?.focus();
  }
  private options(): ProposalType[] {
    const q = this.search.trim().toLowerCase();
    return (this.tool.mode === "path" ? typesOfKind("line") : PLACE_PRESETS).filter((t) => !q || t.label.toLowerCase().includes(q));
  }
  private renderPresets(): void {
    const mode = this.tool.mode;
    const open = this.app.state.menu === "presets" && (mode === "place" || mode === "path");
    this.presets.hidden = !open;
    if (!open) return;
    if (this.presets.dataset.mode !== mode || !this.presets.querySelector("#preset-search")) {
      this.presets.dataset.mode = mode;
      this.presets.innerHTML = `
        <div class="eyebrow" id="preset-title">${mode === "path" ? "Draw a route" : "Place a proposal"}</div>
        <input id="preset-search" placeholder="Search…" aria-label="Search the ${mode === "path" ? "route types" : "presets"}" aria-controls="preset-list" aria-autocomplete="list" role="combobox" aria-expanded="true">
        <div id="preset-list" role="listbox" aria-labelledby="preset-title"></div>
        <div class="hint">${mode === "path" ? "Pick one, then press on the ground and drag." : "Pick one, then click the ground. R turns it."}</div>`;
      const input = this.presets.querySelector<HTMLInputElement>("#preset-search")!;
      input.addEventListener("input", () => { this.search = input.value; this.activeType = null; this.renderList(); });
      input.addEventListener("keydown", (e) => this.onSearchKey(e));
    }
    this.renderList();
  }
  private renderList(): void {
    const list = this.presets.querySelector<HTMLElement>("#preset-list");
    if (!list || this.presets.hidden) return;
    const counts = new Map<string, number>();
    for (const s of this.tool.subs.values()) counts.set(s.typeId, (counts.get(s.typeId) ?? 0) + 1);
    list.innerHTML = this.options().map((t) => `
      <div class="row ${t.id === this.tool.style.typeId ? "active" : ""} ${t.id === this.activeType ? "cursor" : ""}" role="option" id="preset-${t.id}" data-type="${t.id}" aria-selected="${t.id === this.tool.style.typeId}">
        ${this.icon(t.id)}<span class="name">${escapeHtml(t.label)}</span><span class="n">${counts.get(t.id) ?? ""}</span></div>`).join("");
    list.querySelectorAll<HTMLElement>(".row").forEach((r) => r.addEventListener("click", () => this.choosePreset(r.dataset.type!)));
    const input = this.presets.querySelector<HTMLInputElement>("#preset-search");
    input?.setAttribute("aria-activedescendant", this.activeType ? `preset-${this.activeType}` : "");
    if (this.activeType) document.getElementById(`preset-${this.activeType}`)?.scrollIntoView({ block: "nearest" });
  }
  private choosePreset(typeId: string): void {
    const t = TYPES_BY_ID.get(typeId);
    if (!t) return;
    this.act(this.tool.pickType(t), "Choosing the preset");
    // the menu steps aside so the ground is free to click; the tool's button reopens it
    this.app.setMenu(null);
    this.app.status(t.kind === "line" ? "Press on the ground and drag to draw it" : "Click the ground to place it · R turns it", "info");
    this.ground.canvas.focus();
  }
  /** Arrow keys walk the presets, Enter takes the one reached (or the first), Escape closes the menu and the tool. */
  private onSearchKey(e: KeyboardEvent): void {
    const ids = this.options().map((t) => t.id);
    const at = this.activeType ? ids.indexOf(this.activeType) : -1;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      this.activeType = ids[Math.max(0, Math.min(ids.length - 1, at + (e.key === "ArrowDown" ? 1 : -1)))] ?? null;
      this.renderList();
    } else if (e.key === "Enter") {
      e.preventDefault();
      const id = this.activeType ?? ids[0];
      if (id) this.choosePreset(id);
    } else if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation();
      const was = this.tool.mode;
      this.tool.setMode("select");
      this.app.setMenu(null);
      document.getElementById(`tool-${was}`)?.focus();
    }
  }

  // ── the popup that shapes the selection ────────────────────────────────
  private renderPopup(): void {
    const t = this.tool, sel = t.selected();
    const show = !!sel && t.mine(sel) && t.mode === "select" && !this.app.state.menu;
    this.popup.hidden = !show;
    document.body.classList.toggle("shaping", show);
    if (!show || !sel) { this.popupFor = null; return; }
    // a different selection, or the same one changed by a poll or a handle: re-render, keeping the focus
    renderKeepingFocus(this.popup, sel.kind === "point" ? this.pointPopup(sel) : this.linePopup(sel));
    this.bindPopup(sel);
    const fresh = this.popupFor !== sel.id;
    this.popupFor = sel.id;
    this.placePopup();
    if (fresh) this.keepInView(sel);
  }
  /** The popup's head: the preset's picture and name, and for a new drawing the + that places it. */
  private popupHead(s: Submission, title: string): string {
    const provisional = this.tool.isProvisional(s);
    return `
      <div class="pop-head">${this.icon(s.typeId)}<span class="title">${title}</span></div>
      ${provisional ? `<div class="confirm"><button type="button" class="primary" id="pop-confirm">+ ${s.kind === "line" ? "Keep this path" : "Place it"}</button><span class="hint">Your + places it; Esc discards it.</span></div>` : ""}`;
  }
  private pointPopup(s: Submission): string {
    const lim = WIDTH_LIMITS.point, r = s.widthM / 2;
    const custom = s.typeId === CUSTOM_TYPE_ID;
    return `${this.popupHead(s, escapeHtml(TYPES_BY_ID.get(s.typeId)?.label ?? s.typeId))}
      ${custom ? `<div class="field"><label class="label" for="pop-name">Name</label><input id="pop-name" maxlength="60" placeholder="What is it?" value="${escapeHtml(s.label ?? "")}"></div>` : ""}
      <div class="field" role="radiogroup" aria-label="Shape">
        <span class="label">Shape</span>
        <span class="segs"><button type="button" class="seg" id="pop-circle" role="radio" aria-checked="${s.shape !== "square"}">○&nbsp;Circle</button><button type="button" class="seg" id="pop-square" role="radio" aria-checked="${s.shape === "square"}">□&nbsp;Square</button></span>
      </div>
      <div class="field"><label class="label" for="pop-r">Radius</label><input id="pop-r" type="range" min="${lim.min / 2}" max="${lim.max / 2}" step="0.1" value="${r}"><span class="qty"><input id="pop-rn" type="number" aria-label="Radius in metres" min="${lim.min / 2}" max="${lim.max / 2}" step="0.1" value="${+r.toFixed(2)}">&nbsp;m</span></div>
      <div class="field"><label class="label" for="pop-turn">Turn</label><span class="grow hint">drag ↻ or press&nbsp;R</span><span class="qty"><input id="pop-turn" type="number" min="0" max="359" step="5" value="${Math.round(s.rotationDeg ?? 0)}">&nbsp;°</span></div>`;
  }
  private linePopup(s: Submission): string {
    const lim = WIDTH_LIMITS.line;
    return `${this.popupHead(s, `Route proposal · <span class="nowrap">${polylineLength(s.coords).toFixed(0)}&nbsp;m</span>`)}
      <div class="field"><label class="label" for="pop-type">Type</label><select id="pop-type">${typesOfKind("line").map((t) => `<option value="${t.id}" ${t.id === s.typeId ? "selected" : ""}>${escapeHtml(t.label)}</option>`).join("")}</select></div>
      <div class="field"><label class="label" for="pop-w">Width</label><input id="pop-w" type="range" min="${lim.min}" max="${lim.max}" step="0.1" value="${s.widthM}"><span class="qty"><input id="pop-wn" type="number" aria-label="Width in metres" min="${lim.min}" max="${lim.max}" step="0.1" value="${s.widthM}">&nbsp;m</span></div>
      <div class="hint foot">Drag the line to bend it, a kite to move it.</div>`;
  }
  private bindPopup(sel: Submission): void {
    const t = this.tool, p = this.popup;
    p.querySelector("#pop-confirm")?.addEventListener("click", () => this.act(t.vote(1).then(() => this.app.clearStatus()), "Placing the proposal"));
    const style = (s: { widthM?: number; shape?: Shape; typeId?: string }, quiet = false) => this.act(t.setStyle(s, quiet), "Shaping the drawing");
    const pair = (range: string, num: string, toWidth: (v: number) => number) => {
      const r = p.querySelector<HTMLInputElement>(range), n = p.querySelector<HTMLInputElement>(num);
      if (!r || !n) return;
      r.addEventListener("input", () => { n.value = r.value; style({ widthM: toWidth(+r.value) }, true); });
      r.addEventListener("change", () => { n.value = r.value; style({ widthM: toWidth(+r.value) }); });
      n.addEventListener("change", () => { r.value = n.value; style({ widthM: toWidth(+n.value) }); });
    };
    if (sel.kind === "point") {
      p.querySelector("#pop-circle")!.addEventListener("click", () => style({ shape: "circle" }));
      p.querySelector("#pop-square")!.addEventListener("click", () => style({ shape: "square" }));
      pair("#pop-r", "#pop-rn", (r) => 2 * r);
      const turn = p.querySelector<HTMLInputElement>("#pop-turn")!;
      turn.addEventListener("change", () => this.act(t.setRotation(+turn.value), "Turning the shape"));
      const name = p.querySelector<HTMLInputElement>("#pop-name");
      name?.addEventListener("change", () => this.act(t.setLabel(name.value), "Naming the proposal"));
      name?.addEventListener("keydown", (e) => { if (e.key === "Enter") name.blur(); });
    } else {
      pair("#pop-w", "#pop-wn", (w) => w);
      const type = p.querySelector<HTMLSelectElement>("#pop-type")!;
      type.addEventListener("change", () => style({ typeId: type.value }));
    }
  }
  /** Beside the selection on a wide screen, clear of all of it on screen (right of it, else left, else below,
   *  never under the rail or the toolbar); above the sheet on a narrow one. */
  private placePopup(): void {
    const sel = this.tool.selected();
    if (this.popup.hidden || !sel) return;
    if (window.matchMedia(NARROW).matches) { this.popup.style.left = this.popup.style.top = ""; return; }
    // the selection's extent on screen: its footprint's corners, or points along its path, and its label above it
    const pts: [number, number][] = sel.kind === "point"
      ? [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([dx, dy]) => [sel.coords[0]![0] + dx! * sel.widthM * 0.6, sel.coords[0]![1] + dy! * sel.widthM * 0.6])
      : sel.coords.filter((_, i) => i % Math.max(1, Math.floor(sel.coords.length / 24)) === 0 || i === sel.coords.length - 1).map((c) => [c[0], c[1]]);
    const box = this.ground.canvas.getBoundingClientRect(), v = new Vector3();
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [x, y] of pts) {
      v.set(x, this.ground.surfaceHeightAt(x, y), -y).project(this.ground.camera);
      const sx = box.left + ((v.x + 1) / 2) * box.width, sy = box.top + ((1 - v.y) / 2) * box.height;
      x0 = Math.min(x0, sx); x1 = Math.max(x1, sx); y0 = Math.min(y0, sy); y1 = Math.max(y1, sy);
    }
    const labelPad = 90; // the selection's label is centred over it
    x0 -= labelPad; x1 += labelPad; y0 -= 40;
    const rail = this.ground.rail.getBoundingClientRect();
    const right = rail.width && !this.ground.rail.classList.contains("menu-open") ? rail.left - 10 : window.innerWidth - 10;
    const top0 = (document.getElementById("chrome")?.getBoundingClientRect().bottom ?? 60) + 8, bottom = window.innerHeight - 40;
    const w = this.popup.offsetWidth, h = this.popup.offsetHeight, gap = 16;
    const cy = Math.max(top0, Math.min(bottom - h, (y0 + y1) / 2 - h / 2));
    let left: number, top: number;
    if (x1 + gap + w <= right) { left = x1 + gap; top = cy; }
    else if (x0 - gap - w >= 10) { left = x0 - gap - w; top = cy; }
    else { left = Math.max(10, Math.min(right - w, (x0 + x1) / 2 - w / 2)); top = y1 + gap + h <= bottom ? y1 + gap : Math.max(top0, y0 - gap - h); }
    this.popup.style.left = `${Math.max(10, Math.min(right - w, left))}px`;
    this.popup.style.top = `${Math.max(top0, Math.min(bottom - h, top))}px`;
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

  // ── the selection's card in the rail ───────────────────────────────────
  private renderCard(): void {
    const sel = this.tool.selected();
    this.card.hidden = !sel;
    if (!sel) return;
    renderKeepingFocus(this.card, this.cardHtml(sel));
    this.bindCard(sel);
  }
  private cardHtml(sel: Submission): string {
    const t = this.tool, mine = t.mine(sel), myVote = t.myVoteOn(sel), provisional = t.isProvisional(sel);
    const up = sel.votes.filter((v) => v.dir === 1).length, dn = sel.votes.length - up, net = netVotes(sel);
    const nb = (s: string) => s.replace(/ /g, "&nbsp;");
    const size = sel.kind === "line" ? `${nb(`${polylineLength(sel.coords).toFixed(0)} m`)} long, ${nb(`${sel.widthM.toFixed(1)} m`)} wide` : `${sel.shape === "square" ? "square" : "circle"}, ${nb(`${(sel.widthM / 2).toFixed(1)} m`)} radius`;
    return `
      <div class="head">
        ${this.icon(sel.typeId)}
        <div class="title"><div class="eyebrow">${provisional ? "Not placed yet" : sel.kind === "line" ? "Route proposal" : "Proposal"}${mine ? " · yours" : ""}${!provisional && !up ? " · hidden (no +)" : ""}</div><div class="name">${escapeHtml(nameOf(sel))}</div></div>
        <div class="tools">${mine ? `<button id="del" title="Delete" aria-label="Delete this drawing">✕</button>` : ""}<button id="close" title="Close" aria-label="Close the selection">–</button></div>
      </div>
      <div class="cast-row"><span class="label">Cast</span>
        <div class="cast">
          <button class="down" id="cast-down" aria-pressed="${myVote === -1}" title="Vote against" aria-label="Vote against, ${dn} so far" ${provisional ? "disabled" : ""}>−</button>
          <button class="up" id="cast-up" aria-pressed="${myVote === 1}" title="${provisional ? "Cast + to place it" : "Vote for"}" aria-label="${provisional ? "Cast + to place it" : `Vote for, ${up} so far`}">+</button>
        </div>
        <span class="tally"><span class="net">${net > 0 ? "+" : ""}${net}</span> <span class="muted nowrap">${up}&nbsp;for · ${dn}&nbsp;against</span></span>
      </div>
      <div class="eyebrow" style="margin-top:10px">Note</div>
      ${mine ? `<textarea id="note" maxlength="500" aria-label="Note" placeholder="What goes here, and why?">${escapeHtml(sel.note ?? "")}</textarea>` : `<div class="description">${sel.note ? escapeHtml(sel.note) : "<span class=muted>No note.</span>"}</div>`}
      <div class="meta">${size}</div>`;
  }
  private bindCard(sel: Submission): void {
    const t = this.tool, card = this.card, myVote = t.myVoteOn(sel);
    card.querySelector("#close")!.addEventListener("click", () => t.select(null));
    card.querySelector("#del")?.addEventListener("click", () => this.act(t.removeSelected(), "Deleting the drawing"));
    card.querySelector("#cast-up")!.addEventListener("click", () => this.act(t.vote(myVote === 1 ? 0 : 1), "Voting"));
    card.querySelector("#cast-down")!.addEventListener("click", () => this.act(t.vote(myVote === -1 ? 0 : -1), "Voting"));
    const note = card.querySelector<HTMLTextAreaElement>("#note");
    let noteTimer: ReturnType<typeof setTimeout> | null = null;
    note?.addEventListener("input", () => { if (noteTimer) clearTimeout(noteTimer); noteTimer = setTimeout(() => this.act(t.setNote(note.value), "Saving the note"), 600); });
    note?.addEventListener("change", () => { if (noteTimer) clearTimeout(noteTimer); this.act(t.setNote(note.value), "Saving the note"); });
  }
}
