// The viewer's chrome around the scene, one menu at a time, in two tiers (mobile-minimal, 2026-11-10): what every
// visitor needs is on screen, everything else is one tap away behind More. A quiet top bar: the name, the tools later
// steps put in it on a desk (Add, Select, then the slot for Undo and Redo; on a phone Add moves down to the dock and
// the rest goes), and at its
// right end (`endTheBar`, since 2026-11-16) the microphone's slot and More, a small three-line button,
// whose window holds the rest: its rows (the start view, Your name, How to move the view, About this map,
// Export; each step adds its own), whose drawings show (the Mine and Others' switches), the Proposals list (55 fills
// it), What's there (each layer's toggle, kept between visits) and the Colours (55 places the key). The dock along the
// bottom, in the thumb's reach: the top proposals (86 fills it), the one switch for the trees and buildings, the
// location button (39 puts it in), and on a phone Add. The zoom cluster (a desk's), the status line every step reports into (loading,
// errors), the rail's "Yours, hidden: N" line (my drawings left with no +, with Show again; the drawing step fills
// it), and the About plate (the map's sources, 85-credit-the-sources.ts). Also the HTML escaping and the
// focus-keeping render every step's chrome uses. And the windows (2026-11-04): the cards in the rail (the
// drawing's card) are windows pinned to the right edge below the toolbar, never over it, each minimised and
// maximised by its button at the toolbar's right end or its ▁; a modal one (the drawing's card) minimises the others
// while it is open. Under 900 px the rail is a bottom sheet and the windows' buttons go.
import type { App, LayerName, Status } from "./05-keep-the-app-state";
import { theSession } from "./06-keep-the-session";
import type { StructureLayer } from "./55-raise-the-structures";
import { aboutViewHtml, creditTheSources } from "./85-credit-the-sources";
import { FEATURES } from "./12-know-the-area";
import { menuFrameHtml } from "./68-order-the-menu";
import { PHONE, watchTheLayout } from "./63-choose-the-layout";
import { dressRow, labelAndHint, switchInputRow, switchRow } from "./78-build-a-pane";
import { mountTheEye } from "./67-pick-what-shows";
import { PanelStack, mountPanel, type PanelShell, type PanelView } from "@draw-proposals/61-keep-the-panel";
import { installCityMark, keepOneBar, type OneBar } from "./71-keep-one-bar";
import { expireAfter, noticeLifeMs, theOffer, type Strip } from "./81-keep-the-strip";

/** HTML-escape text for the chrome every step renders with innerHTML. */
export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
}

/** Where the words selected at `start` to `end` of `before` stand in `after`: the same place while the text around them is
 *  as long as it was, else the one place they are found; null when they are gone or stand in more than one place. */
export function sameWordsAt(before: string, after: string, start: number, end: number): [number, number] | null {
  const words = before.slice(start, end);
  if (before.length === after.length && after.slice(start, end) === words) return [start, end];
  const at = words ? after.indexOf(words) : -1;
  return at < 0 || after.indexOf(words, at + 1) >= 0 ? null : [at, at + words.length];
}
/** The text selected inside a container, as a way to select it again once the container is drawn anew: a card redrawn by
 *  someone's vote must not drop the words a visitor is copying (Ira, 2026-12-27). */
function keepTheSelection(container: HTMLElement): () => void {
  const sel = document.getSelection?.(), { anchorNode, focusNode } = sel ?? {};
  if (!sel || sel.isCollapsed || !anchorNode || !focusNode || !container.contains(anchorNode) || !container.contains(focusNode)) return () => {};
  const offsetOf = (node: Node, offset: number) => { const r = document.createRange(); r.setStart(container, 0); r.setEnd(node, offset); return r.toString().length; };
  const from = offsetOf(anchorNode, sel.anchorOffset), to = offsetOf(focusNode, sel.focusOffset), before = container.textContent;
  return () => {
    const place = sameWordsAt(before, container.textContent, Math.min(from, to), Math.max(from, to));
    if (!place) return;
    /** The text node and the offset in it, that many characters in: a start at a node's beginning, an end at a node's end. */
    const pointAt = (n: number, end: boolean): [Node, number] | null => {
      const walk = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
      for (let node = walk.nextNode(), left = n; node; node = walk.nextNode()) {
        const length = (node as Text).length;
        if (end ? left <= length : left < length) return [node, left];
        left -= length;
      }
      return null;
    };
    const a = pointAt(place[0], false), b = pointAt(place[1], true);
    if (a && b) document.getSelection()?.setBaseAndExtent(...(from <= to ? a : b), ...(from <= to ? b : a));
  };
}

/** Re-render a container's HTML, keeping the text selected in it and the keyboard focus on the element with the same id
 *  (the chrome re-renders on every change, and a keyboard user must not lose their place). A field being typed in
 *  keeps what is typed: when the focused element is a text field whose value differs from the rendered one (the
 *  model lags the typing while a save is on its way), the new field takes the old value and caret. */
export function renderKeepingFocus(container: HTMLElement, html: string): void {
  const active = document.activeElement;
  const id = active instanceof HTMLElement && container.contains(active) ? active.id : "";
  const field = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement ? active : null;
  const typed = field && id ? { value: field.value, start: field.selectionStart, end: field.selectionEnd } : null;
  const selectAgain = keepTheSelection(container);
  container.innerHTML = html;
  selectAgain();
  if (!id) return;
  const next = document.getElementById(id);
  if (typed && next && (next instanceof HTMLInputElement || next instanceof HTMLTextAreaElement) && next.value !== typed.value) {
    next.value = typed.value;
    if (typed.start !== null && typed.end !== null) { try { next.setSelectionRange(typed.start, typed.end); } catch { /* a field with no caret (a range, a checkbox) */ } }
  }
  next?.focus();
}

export interface ChromeHooks {
  /** Show or hide a layer; rejects when it cannot. */
  setLayer(layer: LayerName, on: boolean): Promise<void>;
  zoom(dir: "in" | "out" | "home"): void;
}

export interface Chrome {
  /** The structures' counts beside their toggles, once they are raised. */
  setCounts(counts: Record<StructureLayer, number>): void;
  /** The frame-time readout (`?stats=1`) at the end of the status line; empty hides it. */
  setStats(text: string): void;
  /** The toolbar's slot for a step's tool buttons (before the View button). */
  tools: HTMLElement;
  /** The windows: the rail's cards as windows below the toolbar, with their buttons at its right end. With the panel
   *  on (`FEATURES.panel`) they are the panel's views instead: the same calls, one panel (`panelWindows`). */
  windows: Windows;
  /** The one panel (the rail, with its views), or null where the windows of before stay (Riverside). */
  panel: PanelShell | null;
  /** The drawing's card as the panel's proposal view tells it (null without the panel). */
  card: CardWindow | null;
  /** How the panel's address names proposals; the visits (86) set it before they start the stack. */
  panelLinks: PanelLinks;
  /** The toolbar's slot for Undo and Redo, right after the tools (after Select) and before Mine (topbar-bits,
   *  2026-11-04; the drawing step fills it). */
  history: HTMLElement;
  /** Add a switch of a later step's to the View window's What's there group. */
  addToggle(id: string, label: string, checked: boolean, onChange: (on: boolean) => void): HTMLInputElement;
  /** The Mine and Others' switches: two pressed/unpressed buttons on the toolbar, mirrored at the View window's head
   *  (step 55 holds the pair); returns a setter that moves both copies without telling `onChange`. */
  addViewSwitches(pair: ViewSwitches, onChange: (pair: ViewSwitches) => void): (pair: ViewSwitches) => void;
  /** The View window's groups a later step fills: the Proposals list and the Colours key (both step 55's). */
  viewSlots: { proposals: HTMLElement; key: HTMLElement };
  /** The dot before More: shown only while the presence channel (30/70) is down, and never on a phone. */
  /** A row of the More window (a step's own: Export); `order` places it among the others. */
  addMoreRow(id: string, label: string, onClick: () => void, order?: number, kind?: "go" | "do" | "switch"): HTMLButtonElement;
  /** The dock along the bottom: its start (the top proposals' button) and its end (the trees and buildings, the
   *  location button, Add on a phone). null with the one bar, which has no dock. */
  dock: { start: HTMLElement; end: HTMLElement } | null;
  /** The one bar (71-keep-one-bar.ts): the name, the hamburger, Add and the microphone on screen, every other control a
   *  row of the hamburger, the cluster on the map. null where the bar and the dock of before stay (Riverside). */
  bar: OneBar | null;
  /** The rail's "Yours, hidden: N (Bench, Tree)" line with Show again: my drawings left with no + (the drawing step
   *  sets it on every change; an empty list hides the line). `showAgain` casts my + back on one. */
  setYoursHidden(drawings: readonly { id: string; name: string }[], showAgain: (id: string) => void): void;
}

/** The toolbar's two switches: my drawings and votes, everyone else's. */
export interface ViewSwitches { mine: boolean; others: boolean }
/** The eye: open (shown) or struck through (hidden), 16 px, in the text's colour; the Proposals rows' eye and, at 14 px
 *  by the CSS, the switches'. */
export const EYE = `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M1 8s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5z" fill="none" stroke="currentColor" stroke-width="1.3"/><circle cx="8" cy="8" r="2.2" fill="currentColor"/></svg>`;
export const EYE_SHUT = `<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M1 8s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5z" fill="none" stroke="currentColor" stroke-width="1.3" opacity=".5"/><path d="M2 14 14 2" stroke="currentColor" stroke-width="1.3"/></svg>`;
/** A switch's eye before its word: open while it is on, shut while it is off (topbar-bits, 2026-11-04). */
export function switchEyeHtml(on: boolean): string {
  return `<span class="eye${on ? "" : " shut"}" aria-hidden="true">${on ? EYE : EYE_SHUT}</span>`;
}
/** The two switches' markup: `idPrefix` "view" on the toolbar, "view-panel" at the window's head. */
export function viewSwitchesHtml(pair: ViewSwitches, idPrefix: string): string {
  const button = (key: keyof ViewSwitches, label: string, title: string) =>
    `<button type="button" class="tool switch" id="${idPrefix}-${key}" data-switch="${key}" aria-pressed="${pair[key]}" title="${title}">${switchEyeHtml(pair[key])}${label}</button>`;
  return button("mine", "Mine", "Show your proposals and votes") + button("others", "Others'", "Show everyone else's proposals");
}

/** The More window's markup (the View window it was, at its old ids): its head (the title and the switches' slot), the
 *  rows' slot (index.html's #more-actions goes there), then Proposals, What's there and Colours, each a group that
 *  folds (Proposals folded on a phone: it is long). The ids are the checks' (and the CSS's): `#layers-list` the layers,
 *  `#layers-key` the key. */
export function viewWindowHtml(layers: readonly { layer: string; label: string; count: string; on: boolean }[], proposalsOpen = true, layersAtBottom = false): string {
  const group = (id: string, title: string, body: string, open = true) =>
    `<details class="view-group" id="view-${id}"${open ? " open" : ""}><summary class="eyebrow" id="view-${id}-title">${title}</summary>${body}</details>`;
  const layerList = () => `<div role="group" id="layers-list" ${layersAtBottom ? 'aria-label="Map layers"' : 'aria-labelledby="view-there-title"'}>${layers.map((l) => `<label class="layer"><input type="checkbox" data-layer="${l.layer}" ${l.on ? "checked" : ""}> ${l.label} <span class="muted" data-count="${l.count}">…</span></label>`).join("")}</div>`;
  return `<div class="view-head"><div class="eyebrow" id="layers-title">More</div><div class="view-switches" role="group" aria-label="Whose drawings show"></div></div>`
    + `<div id="more-actions-slot"></div>`
    + group("proposals", "Proposals", `<div id="view-proposals-list"></div>`, proposalsOpen)
    + (layersAtBottom ? "" : group("there", "What's there", layerList()))
    + group("colours", "Colours", `<div id="layers-key"></div>`)
    + (layersAtBottom ? layerList() : "");
}

/** The two switches as the panes' switch rows (the eye's plate, after Trees and Buildings): Others' proposals, then
 *  Mine, each saying under its name what it shows. The ids are the toolbar's of before. */
export function viewSwitchRowsHtml(pair: ViewSwitches, idPrefix: string): string {
  const row = (key: keyof ViewSwitches, label: string, hint: string, title: string) =>
    switchRow({ id: `${idPrefix}-${key}`, cls: "switch", label, hint, on: pair[key], attrs: `data-switch="${key}" title="${title}"` });
  return row("others", "Others' proposals", "Everyone else's", "Show everyone else's proposals") + row("mine", "Mine", "My proposals and votes", "Show your proposals and votes");
}
/** The menu as a view of the window, in the panes' one system (Eric, 2026-11-21: "clearer visual hierarchy and
 *  sections"): 68's five named sections inside `#more-actions`, where every step's row is stood by the bar (71). Colours
 *  starts with the key's place. What shows on the map (the layers, whose proposals) is the eye's, in the bar (67); the
 *  list of every proposal is not in the menu: its slot waits, hidden, for Top proposals to take it (86). */
export function menuWindowHtml(): string {
  return `<div id="more-actions" role="group" aria-label="Menu">` + menuFrameHtml({
    colours: `<div class="pane-part" id="layers-key"></div>`,
  }) + `</div><div id="view-proposals-list" hidden></div>`;
}

/** "Yours, hidden: 3 (Bench, Tree and 1 more)"; empty for none. */
export function yoursHiddenWords(names: readonly string[]): string {
  if (!names.length) return "";
  const shown = names.slice(0, 2).join(", "), rest = names.length - 2;
  return `Yours, hidden: ${names.length} (${shown}${rest > 0 ? ` and ${rest} more` : ""})`;
}

/** The rail's line for my hidden drawings, on the card's system: body text and a 32 px Show again button. */
export const YOURS_HIDDEN_CLASS = "plate yours-hidden";
/** Its markup: the ids the drawing step and the checks look for. */
export function yoursHiddenHtml(): string {
  return `<span id="yours-hidden-words"></span><button type="button" class="textbtn" id="yours-hidden-show">Show again</button>`;
}
function yoursHiddenLine(rail: HTMLElement): Chrome["setYoursHidden"] {
  const line = document.createElement("div");
  line.className = YOURS_HIDDEN_CLASS;
  line.id = "yours-hidden";
  line.hidden = true;
  line.innerHTML = yoursHiddenHtml();
  rail.appendChild(line);
  const words = line.querySelector<HTMLElement>("#yours-hidden-words")!, button = line.querySelector<HTMLButtonElement>("#yours-hidden-show")!;
  let ids: string[] = [], show: (id: string) => void = () => {};
  button.addEventListener("click", () => { for (const id of ids) show(id); });
  return (drawings, showAgain) => {
    ids = drawings.map((d) => d.id); show = showAgain;
    words.textContent = yoursHiddenWords(drawings.map((d) => d.name));
    button.title = ids.length > 1 ? `Cast your + back on all ${ids.length}` : "Cast your + back on it";
    line.hidden = !ids.length;
  };
}

/** Where the trees' and the buildings' toggles are kept between visits ("0" off, "1" on; on when nothing is kept). */
export const TREES_KEY = "exit12n.layers.trees";
export const BUILDINGS_KEY = "exit12n.layers.buildings";
const KEPT_KEYS: Partial<Record<LayerName, string>> = { trees: TREES_KEY, buildings: BUILDINGS_KEY };
const storageOrNull = (): Storage | null => { try { return window.localStorage; } catch { return null; } };

/** Keep a layer's toggle for the next visit (the trees and the buildings; nothing happens where storage is blocked). */
function rememberLayer(layer: LayerName, on: boolean): void {
  const key = KEPT_KEYS[layer];
  try { if (key) storageOrNull()?.setItem(key, on ? "1" : "0"); } catch { /* a private window */ }
}
/** Whether a layer shows as this browser kept it: off only when kept off. */
export function keptLayer(storage: Storage | null, layer: "trees" | "buildings"): boolean {
  try { return storage?.getItem(KEPT_KEYS[layer]!) !== "0"; } catch { return true; }
}
/** The map's switch: both hide while both show; otherwise both show. */
export function bothLayersNext(on: { trees: boolean; buildings: boolean }): boolean {
  return !(on.trees && on.buildings);
}

/** The layers: trees, buildings, and the bridges (whose switch carries the piers and the site's outlines too). With the one
 *  bar the eye lists the first two: the buildings carry the bridges (05). */
const LAYER_ROWS: [LayerName, string, string][] = [["trees", "Trees", "trees"], ["buildings", "Buildings", "buildings"], ["bridges", "Bridges", "bridges"]];

/** Whether a press there closes the More window: anywhere but the window itself, its button, the Mine and Others'
 *  switches (part of the window, wherever they stand), and the camera's tip (Morwenna, 2026-11-19: she opened the menu,
 *  closed "How to move the view" by its ×, and the menu closed too; the tip is not the map). */
export function pressClosesTheMenu(target: { closest(selector: string): unknown }): boolean {
  return !target.closest("#layers, #layers-button, .view-switches, #camera-tip");
}

/** The View window under the toolbar's View button (a bottom sheet under 900 px): opened by it, closed by Escape, a
 *  click elsewhere, or any other menu opening (the app holds which one menu is open). The DOM keeps the old ids
 *  (`#layers-button`, `#layers`) so the styles and the checks that reach for them still do. */
function viewWindow(app: App, hooks: ChromeHooks, bar: OneBar | null, inThePanel = false): { box: HTMLElement; eye: HTMLElement | null } {
  const box = document.getElementById("layers")!;
  const button = document.getElementById("layers-button")!; // `endTheBar` has drawn it: three lines, named "More" for a screen reader
  box.setAttribute("aria-labelledby", "layers-title");
  // the rows other steps have put in (index.html's #more-actions) stay, under the head
  const rows = box.querySelector<HTMLElement>("#more-actions") ?? Object.assign(document.createElement("div"), { id: "more-actions" });
  const layerRows = LAYER_ROWS.map(([layer, label, count]) => ({ layer, label, count, on: app.state.layers[layer] }));
  if (inThePanel) {
    // the window's menu: the frame of sections stands in the rows' own element, so what the steps already put there stays
    // and the bar (71) stands each row in its section
    const kept = [...rows.children];
    box.innerHTML = menuWindowHtml();
    const drawn = box.querySelector<HTMLElement>("#more-actions")!;
    rows.replaceChildren(...drawn.children, ...kept);
    rows.setAttribute("aria-label", "Menu");
    drawn.replaceWith(rows); // the same element as before, so the bar's watch on it goes on
    box.setAttribute("aria-labelledby", "panel-title");
  } else {
    box.innerHTML = viewWindowHtml(layerRows, !window.matchMedia(NARROW_WINDOWS).matches, inThePanel);
    box.querySelector("#more-actions-slot")!.replaceWith(rows);
  }
  // with the one bar the layers' switches are the eye's, in the bar (67): the same boxes, the same wiring
  const eye = bar && inThePanel
    ? mountTheEye(bar, layerRows.filter((l) => l.layer !== "bridges"), app).plate
    : null;
  const holders = eye ? [box, eye] : [box];
  holders.flatMap((h) => [...h.querySelectorAll<HTMLInputElement>("input[data-layer]")]).forEach((input) => input.addEventListener("change", () => {
    const layer = input.dataset.layer as LayerName;
    rememberLayer(layer, input.checked);
    hooks.setLayer(layer, input.checked).catch((e: unknown) => { input.checked = app.state.layers[layer]; app.report(e, `Layer ${layer}`); });
  }));
  // The boxes follow the app, however a layer changed (a toggle, a URL flag).
  app.on("layer", ({ layer, on }) => { for (const h of holders) { const input = h.querySelector<HTMLInputElement>(`input[data-layer="${layer}"]`); if (input) input.checked = on; } });
  // with the one bar and the panel the window is the panel's Menu view (Eric, 2026-11-20: "More is itself a side panel"):
  // the visits (86) open it from the hamburger, and nothing here shows or hides it
  if (inThePanel) return { box, eye };
  button.addEventListener("click", () => app.setMenu(app.state.menu === "layers" ? null : "layers"));
  app.on("menu", (menu) => {
    const open = menu === "layers";
    box.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    button.classList.toggle("active", open);
    if (open) box.querySelector<HTMLElement>("button, input:not([disabled])")?.focus();
  });
  box.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); app.setMenu(null); button.focus(); } });
  document.addEventListener("pointerdown", (e) => {
    if (app.state.menu === "layers" && pressClosesTheMenu(e.target as HTMLElement)) app.setMenu(null);
  });
  return { box, eye };
}

/** Three lines: More, as a small hamburger. */
const MORE_GLYPH = `<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M2 4.5h14M2 9h14M2 13.5h14" stroke="currentColor" stroke-width="1.6" fill="none"/></svg>`;

/** The top bar's right end, all of it in this one place (Eric, 2026-11-16): the microphone's slot (`#voice-slot`, step
 *  65 fills it) and More, drawn as a small hamburger and named "More" for a screen reader, the two in `#bar-end`; and,
 *  as the chrome's row under the bar, `#voice-says` for what the microphone says while it is used, so that never
 *  covers the bar's buttons. Made here, not in index.html: the page's markup can be an older copy than this script
 *  (the loader swaps the script first), and the bar must come out the same either way. */
function endTheBar(): void {
  const more = document.getElementById("layers-button")!, bar = document.getElementById("toolbar");
  if (!document.getElementById("bar-end")) {
    const end = Object.assign(document.createElement("span"), { className: "bar-end", id: "bar-end" });
    more.before(end);
    end.append(Object.assign(document.createElement("span"), { className: "voice-slot", id: "voice-slot" }), more);
  }
  more.innerHTML = MORE_GLYPH;
  more.setAttribute("aria-label", "More");
  more.title = "More";
  if (bar) bar.style.visibility = ""; // Riverside's ordinary toolbar was hidden only until its shared mark was placed.
  if (!document.getElementById("voice-says")) bar?.after(Object.assign(document.createElement("div"), { id: "voice-says" }));
}

/** Every panel that comes up as the phone's one sheet (the stylesheet's "one sheet" rule names the same seven). */
export const SHEETS = "#rail, #layers, #top-list, #presets, #name-plate, #camera-tip, #about-plate";

/** How much of the bottom of the page the on-screen keyboard covers (px): what the visual viewport has lost, less what
 *  the browser has already panned the page up by. A loss under a toolbar's worth is not a keyboard, and neither is a
 *  zoomed view (its viewport is smaller for another reason). */
export function keyboardInset(layoutHeight: number, visibleHeight: number, offsetTop: number, scale = 1): number {
  if (Math.abs(scale - 1) > 0.01 || layoutHeight - visibleHeight <= 80) return 0;
  return Math.max(0, Math.round(layoutHeight - visibleHeight - offsetTop));
}
/** Keep `--keyboard` at the keyboard's height while the field being typed in is in a sheet (your name, Add's search, a
 *  note), so that sheet stands on the keyboard and not under it (the stylesheet's sheets sit at `bottom:
 *  var(--keyboard)`, and `html[data-keyboard]` lets a card scroll whole while it is up). A field elsewhere (the line
 *  to type a command in, under the top bar) lifts nothing. */
function followTheKeyboard(): void {
  const view = window.visualViewport;
  if (!view) return;
  let last = -1;
  const bringIntoView = (): void => { requestAnimationFrame(() => { const f = document.activeElement; if (f instanceof HTMLElement && f.closest(SHEETS)) f.scrollIntoView({ block: "nearest" }); }); };
  const set = (ev?: Event): void => {
    const typing = document.activeElement instanceof HTMLElement && !!document.activeElement.closest(SHEETS);
    const now = typing ? keyboardInset(window.innerHeight, view.height, view.offsetTop, view.scale) : 0;
    if (now === last) { if (now && (ev?.type === "focusin" || ev?.type === "resize")) bringIntoView(); return; }   // another field, or the window resized under the same keyboard: the field is brought into view again
    last = now;
    const root = document.documentElement;
    root.style.setProperty("--keyboard", `${now}px`);
    if (now) root.dataset.keyboard = "up"; else delete root.dataset.keyboard;
    // what holds the field now ends above the keyboard and scrolls inside: bring the field into what is left of it
    if (now) bringIntoView();
  };
  view.addEventListener("resize", set);
  view.addEventListener("scroll", set);
  document.addEventListener("focusin", set);
  document.addEventListener("focusout", () => setTimeout(set, 0));
  set();
}

/** The viewport's scale is capped at 1 (index.html says so too; an older copy of it may not): Safari on a phone then
 *  does not zoom into a field that takes the focus. The stylesheet's touch-action rules refuse the rest. */
function capTheZoom(): void {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!meta) return;
  const missing = ["minimum-scale=1.0", "maximum-scale=1.0", "user-scalable=no"].filter((part) => !new RegExp(part.split("=")[0]!).test(meta.content));
  if (missing.length) meta.content = `${meta.content}, ${missing.join(", ")}`;
}

function zoomCluster(hooks: ChromeHooks): void {
  const zoom = document.getElementById("zoom")!;
  zoom.innerHTML = `<button data-zoom="in" title="Zoom in" aria-label="Zoom in">+</button><button data-zoom="out" title="Zoom out" aria-label="Zoom out">−</button><button data-zoom="home" title="Home view" aria-label="Home view">⌂</button>`;
  zoom.querySelectorAll<HTMLButtonElement>("button").forEach((b) => b.addEventListener("click", () => hooks.zoom(b.dataset.zoom as "in" | "out" | "home")));
}

/** One line under the toolbar: what is loading, what failed, where drawing is refused; and, behind
 *  `?stats=1`, the frame time after it. */
function statusLine(app: App, chrome: HTMLElement, strip: Strip | null): (text: string) => void {
  const line = document.createElement("div");
  line.className = "plate status";
  line.id = "status";
  // the message is the live region; the frame-time readout beside it changes every frame and is not announced
  const text = document.createElement("span");
  text.setAttribute("role", "status");
  text.setAttribute("aria-live", "polite");
  const readout = document.createElement("span");
  readout.setAttribute("aria-hidden", "true");
  // a line's one action (Undo after an admin's delete): a button after its words; pressed, it runs and the line goes
  const action = Object.assign(document.createElement("button"), { type: "button", className: "textbtn", id: "status-action", hidden: true });
  let run: (() => void) | null = null;
  action.addEventListener("click", () => { const f = run; app.clearStatus(); f?.(); });
  line.append(text, action, readout);
  if (strip) strip.adopt("status", line); else chrome.appendChild(line);   // the one bar: under it, in the strip (81), newest first
  let shown: Status = { level: "info", text: "" }, stats = "", last: Status = shown;
  const render = (s: Status) => {
    last = s;
    text.textContent = s.text;
    run = s.action?.run ?? null;
    action.hidden = !s.action;
    if (s.action?.icon) { action.innerHTML = s.action.icon; action.setAttribute("aria-label", s.action.label); action.title = s.action.label; }
    else { action.textContent = s.action ? ` ${s.action.label}` : ""; action.removeAttribute("aria-label"); action.removeAttribute("title"); }
    action.classList.toggle("icon", !!s.action?.icon);
    readout.textContent = s.text && stats ? ` · ${stats}` : stats;
    line.dataset.level = s.level; line.hidden = !s.text && !stats;
  };
  // an action notice goes by itself (81: about 6 s, 10 s with a button), never while the pointer or focus is in it
  let cancelExpiry: (() => void) | null = null;
  app.on("status", (s) => {
    shown = s; render(s);
    cancelExpiry?.(); cancelExpiry = null;
    if (s.action) theOffer.take("status", () => { if (shown === s) app.clearStatus(); }); else theOffer.letGo("status");
    const ms = noticeLifeMs(s);
    if (ms !== null) cancelExpiry = expireAfter(ms, () => line.matches(":hover, :focus-within"), () => { if (shown === s) app.clearStatus(); });
  });
  // The fog of war refuses drawing: say so while a drawing tool hovers there, then restore the line.
  app.on("cursor-tier", (tier) => render(tier === 2 ? { level: "info", text: "Outside the study area: drawing is off here" } : shown));
  render(shown);
  return (text) => { stats = text; render(last); };
}

/** The toolbar's slot for Undo and Redo, right after the tools (Select is their last) and so before the switches. */
function historySlot(bar: OneBar | null = null): HTMLElement {
  const slot = document.createElement("span");
  slot.className = "tool-history";
  slot.id = "tool-history";
  if (bar) { bar.place("history", slot); return slot; } // the one bar: Undo and Redo stay beside Add
  const tools = document.getElementById("tools");
  if (tools?.parentElement) tools.after(slot); else document.getElementById("toolbar")?.appendChild(slot);
  return slot;
}

// ── windows (2026-11-04, Eric: "kind of like a windows menu bar where I minimize and maximize windows") ──────────
/** One window's state: maximised or minimised, present (a window that comes and goes with what it shows: the drawing's
 *  card with a selection), modal (its opening minimises the others), and marked to come back when the modal closes. */
export interface WindowState { id: string; maximized: boolean; present: boolean; modal: boolean; restore: boolean; key: string | null }
/** A window maximised or minimised: by its toolbar button or its ▁ (`byUser`), or by the app (a modal opening or closing). */
export interface WindowChange { id: string; maximized: boolean; byUser: boolean }

/** The windows' rules, apart from the DOM: each change returns the ids whose maximised state changed. A modal arriving (or
 *  opening on something new) is maximised and minimises every other maximised window, marking it to come back; leaving,
 *  it maximises the marked ones again. A window the person toggles loses its mark (their choice stands). `single` (under
 *  900 px, the bottom sheet) keeps one window maximised at a time. */
export class WindowStates {
  readonly list: WindowState[] = [];
  get(id: string): WindowState | undefined { return this.list.find((w) => w.id === id); }
  add(id: string, o: { maximized?: boolean; present?: boolean; modal?: boolean } = {}): void {
    if (this.get(id)) return;
    this.list.push({ id, maximized: o.maximized ?? true, present: o.present ?? true, modal: o.modal ?? false, restore: false, key: null });
  }
  /** Shown: present and maximised. */
  shown(id: string): boolean { const w = this.get(id); return !!w && w.present && w.maximized; }
  set(id: string, maximized: boolean, o: { byUser: boolean; single: boolean }): string[] {
    const w = this.get(id);
    if (!w) return [];
    const changed: string[] = [];
    if (o.byUser) w.restore = false;
    if (w.maximized !== maximized) { w.maximized = maximized; changed.push(id); }
    if (maximized && o.single) for (const other of this.list) if (other !== w && other.present && other.maximized) { other.maximized = false; changed.push(other.id); }
    return changed;
  }
  setPresent(id: string, present: boolean, key: string | null = null): string[] {
    const w = this.get(id);
    if (!w) return [];
    const arriving = present && (!w.present || (key !== null && key !== w.key));
    const leaving = !present && w.present;
    w.present = present;
    w.key = present ? key : null;
    const changed: string[] = [];
    if (arriving) {
      if (!w.maximized) { w.maximized = true; changed.push(id); }
      if (w.modal) for (const other of this.list) if (other !== w && other.maximized) { other.maximized = false; other.restore = true; changed.push(other.id); }
    }
    if (leaving && w.modal) for (const other of this.list) if (other !== w && other.restore) { other.restore = false; if (!other.maximized) { other.maximized = true; changed.push(other.id); } }
    return changed;
  }
}

/** Where the window stack starts: 8 px under the toolbar's bottom edge. */
export const WINDOWS_GAP = 8;
/** A phone's width (the bottom sheet, one window at a time, the dock's Add; mobile-minimal's second tier): every step's
 *  test for "on a phone" reads it from here, and here it is 63's (the one function for a width, a height and a pointer). */
export { PHONE };
const NARROW_WINDOWS = PHONE;

/** The windows pinned to the right edge below the toolbar, and their buttons at the toolbar's right end. */
export interface Windows {
  /** Make `element` (a card in the rail) a window: a pressed/unpressed button named `label` on the toolbar, a ▁ in its
   *  head (`.head`, put back after every render), its place in the stack (`order`, top first). */
  register(id: string, label: string, element: HTMLElement, opts?: { maximized?: boolean; present?: boolean; modal?: boolean; order?: number }): void;
  /** A window that comes and goes (its button shows only while present), its button's label, and what it shows now
   *  (`key`: a modal opening on a new key minimises the others again). */
  setPresent(id: string, present: boolean, label?: string, key?: string | null): void;
  maximize(id: string): void;
  minimize(id: string): void;
  isMaximized(id: string): boolean;
  on(listener: (change: WindowChange) => void): void;
}

/** The two ways the panel's address names a proposal: its link for an id, and the id for a link (null: not known). */
export interface PanelLinks { linkOf(id: string): string | null; idOf(link: string): string | null; /** Whether a view still stands (a deleted proposal's does not): Back and Forward skip what is gone. */ exists(view: PanelView): boolean }

/** What the card's window says to the panel: it is there (a proposal or a thing that is there, `key`), or it is gone. */
export interface CardWindow { onChange(listener: (present: boolean, key: string | null, label: string | null) => void): void; present(): boolean }

/** The windows' calls over the panel (panel+phases): the drawing's card is the proposal view, adopted into the panel's
 *  body; there are no toolbar buttons, no ▁, and no stack of windows. What the drawing step says
 *  (`setPresent("drawing", …)`) is told to whoever listens (86 opens the proposal view). */
function panelWindows(shell: PanelShell, leave: () => void): Windows & CardWindow {
  const kinds: Record<string, "proposal"> = { drawing: "proposal" };
  const listeners: ((present: boolean, key: string | null, label: string | null) => void)[] = [];
  let present = false;
  return {
    register(id, _label, element) { const k = kinds[id]; if (k) shell.adopt(k, element); },
    setPresent(id, p, label, key = null) { if (id !== "drawing") return; present = p; for (const l of [...listeners]) l(p, key, label ?? null); },
    maximize() { /* the panel opens its views by itself */ },
    minimize() { /* and leaves them by itself */ },
    isMaximized(id) { const k = kinds[id], v = shell.panel.current(); return !!k && v?.kind === k; },
    on() { /* nothing is minimised by hand any more: the panel's views are opened and left */ },
    onChange(l) { listeners.push(l); },
    present: () => present,
  };
}

/** The toolbar's window buttons' group and the windows' DOM: each window's `hidden`, its button, its ▁, the stack's top. */
function windowManager(rail: HTMLElement, toolbar: HTMLElement): Windows {
  const states = new WindowStates();
  const bar = document.createElement("span");
  bar.className = "window-buttons";
  bar.id = "window-buttons";
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", "Windows");
  toolbar.appendChild(bar);
  const parts = new Map<string, { element: HTMLElement; button: HTMLButtonElement; label: string }>();
  const listeners: ((c: WindowChange) => void)[] = [];
  const single = () => window.matchMedia(NARROW_WINDOWS).matches;
  const paint = () => {
    for (const w of states.list) {
      const p = parts.get(w.id)!;
      p.element.hidden = !(w.present && w.maximized);
      p.button.hidden = !w.present;
      p.button.setAttribute("aria-pressed", String(w.maximized));
      p.button.textContent = p.label;
      p.button.title = `${w.maximized ? "Minimise" : "Show"} ${p.label}`;
    }
  };
  const apply = (changed: string[], byUser: boolean) => {
    paint();
    for (const id of changed) { const maximized = states.get(id)!.maximized; for (const l of listeners) l({ id, maximized, byUser }); }
  };
  const set = (id: string, maximized: boolean, byUser: boolean) => apply(states.set(id, maximized, { byUser, single: single() }), byUser);
  /** The ▁ in a window's head: before its × where it has one, else at the end of its tools, else at the head's end. */
  const fit = (id: string) => {
    const p = parts.get(id)!;
    const head = p.element.querySelector<HTMLElement>(":scope > .head");
    if (!head || head.querySelector(".window-minimize")) return;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "window-minimize";
    b.id = `window-minimize-${id}`;
    b.textContent = "▁";
    b.title = `Minimise ${p.label} (its button on the toolbar brings it back)`;
    b.setAttribute("aria-label", `Minimise ${p.label}`);
    b.addEventListener("click", () => { set(id, false, true); parts.get(id)!.button.focus(); });
    const close = head.querySelector(":scope > .close"), tools = head.querySelector(":scope > .tools");
    if (close) { b.classList.add("close"); close.before(b); } else if (tools) { b.classList.add("icon"); tools.appendChild(b); } else { b.classList.add("close"); head.appendChild(b); }
  };
  // the stack starts right under the toolbar, however it wraps
  const top = () => document.documentElement.style.setProperty("--windows-top", `${Math.round(toolbar.getBoundingClientRect().bottom + WINDOWS_GAP)}px`);
  new ResizeObserver(top).observe(toolbar);
  window.addEventListener("resize", top);
  top();
  return {
    register(id, label, element, opts = {}) {
      if (parts.has(id)) return;
      states.add(id, opts);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "tool window-button";
      button.id = `window-button-${id}`;
      if (element.id) button.setAttribute("aria-controls", element.id);
      button.addEventListener("click", () => set(id, !states.get(id)!.maximized, true));
      // a modal window's button after the others' (the drawing's beside the others)
      if (opts.modal) button.style.order = "1";
      bar.appendChild(button);
      if (opts.order !== undefined) element.style.order = String(opts.order);
      if (element.parentElement !== rail) rail.appendChild(element);
      parts.set(id, { element, button, label });
      new MutationObserver(() => fit(id)).observe(element, { childList: true });
      fit(id);
      paint();
    },
    setPresent(id, present, label, key = null) {
      const p = parts.get(id);
      if (!p) return;
      if (label !== undefined) p.label = label;
      apply(states.setPresent(id, present, key), false);
    },
    maximize: (id) => set(id, true, false),
    minimize: (id) => set(id, false, false),
    isMaximized: (id) => !!states.get(id)?.maximized,
    on: (l) => { listeners.push(l); },
  };
}

/** On a narrow screen the rail is a bottom sheet; its handle folds it down to its first line. */
function railSheet(rail: HTMLElement): void {
  const handle = document.createElement("button");
  handle.className = "sheet-handle";
  handle.type = "button";
  handle.setAttribute("aria-controls", "rail");
  const set = (folded: boolean) => {
    rail.classList.toggle("folded", folded);
    handle.setAttribute("aria-expanded", String(!folded));
    handle.textContent = folded ? "Show the panel ▴" : "Fold the panel ▾";
  };
  handle.addEventListener("click", () => set(!rail.classList.contains("folded")));
  rail.prepend(handle);
  set(false);
  // The layers plate and the zoom cluster sit just above the sheet, however tall it is.
  new ResizeObserver(() => document.documentElement.style.setProperty("--sheet-height", `${rail.offsetHeight}px`)).observe(rail);
}

/** Under 900 px the bottom sheet hides while a menu is open (one menu at a time); wider, the windows stay (the CSS). */
function railFollowsTheMenu(app: App, rail: HTMLElement): void {
  app.on("menu", (menu) => { rail.classList.toggle("menu-open", !!menu); });
}


/** Where a tip plate stands for a control's box: under it, left-aligned, or above it when the bottom of the view is
 *  nearer than `tipH` plus a margin (pure, for the test). */
export function tipPlace(box: { left: number; right: number; top: number; bottom: number }, viewW: number, viewH: number, tipW: number, tipH: number): { left: number; top: number } {
  const left = Math.max(8, Math.min(box.left, viewW - tipW - 8));
  const top = box.bottom + 6 + tipH + 8 <= viewH ? box.bottom + 6 : box.top - 6 - tipH;
  return { left, top };
}

/** Where a pointer can hover: the instant tips show only there (`(hover: hover) and (pointer: fine)`). */
export const CAN_HOVER = "(hover: hover) and (pointer: fine)";
/** Whether a pointer entering a control shows its tip: a mouse, on a device that can hover. A phone's tap sends
 *  compatibility mouse events after it, which left "Show or hide the trees and buildings" over the dock's hint line
 *  (the shepherd, 2026-11-10); a pointer event's type and the media query tell them apart. */
export function tipsFor(pointerType: string, canHover: boolean): boolean {
  return pointerType === "mouse" && canHover;
}
/** How long a finger holds a control before its tip shows (ms), and how far it may slide meanwhile (px). */
export const TIP_HOLD_MS = 500;
const TIP_HOLD_SLOP_PX = 10;
/** A finger's way to the words a mouse gets by hovering: a press held `ms` on a control without sliding more than
 *  `movedPx` shows its tip, and that press then does not press the control. A mouse has the hover, a tap is a press. */
export function heldForATip(pointerType: string, ms: number, movedPx: number): boolean {
  return pointerType !== "mouse" && ms >= TIP_HOLD_MS && movedPx <= TIP_HOLD_SLOP_PX;
}

/** Every control's hover text, at once (Eric, 2026-11-04: "make the buttons hover text fire immediately"). A browser
 *  shows a `title` after about a second; this shows the same words in a small plate the moment the pointer enters a
 *  control, and keeps the native tip from doubling it by holding the title in `data-title` while the pointer is there.
 *  Touch has no hover: a finger never gets the plate by entering a control (`tipsFor`); it gets it by holding the control
 *  half a second (`heldForATip`: Safari on an iPad shows no `title` of its own), and the press that showed it presses
 *  nothing. The words stay the control's `title` for everyone reading the DOM (the checks, the tests). */
function instantTips(): void {
  const tip = document.createElement("div");
  tip.className = "plate instant-tip";
  tip.id = "instant-tip";
  tip.setAttribute("role", "tooltip");
  tip.hidden = true;
  document.body.appendChild(tip);
  let held: HTMLElement | null = null;
  const hide = () => { if (held) { if (held.dataset.title !== undefined) { held.title = held.dataset.title; delete held.dataset.title; } held = null; } tip.hidden = true; };
  const show = (el: HTMLElement) => {
    const words = el.title || el.dataset.title || "";
    if (!words) return;
    hide();
    held = el; el.dataset.title = words; el.title = "";
    tip.textContent = words; tip.hidden = false;
    const b = el.getBoundingClientRect(), r = tip.getBoundingClientRect();
    const at = tipPlace(b, window.innerWidth, window.innerHeight, r.width, r.height);
    tip.style.left = `${at.left}px`; tip.style.top = `${at.top}px`;
  };
  const canHover = window.matchMedia(CAN_HOVER);
  document.addEventListener("pointerover", (e) => {
    if (!tipsFor(e.pointerType, canHover.matches)) return;
    const el = (e.target as HTMLElement | null)?.closest<HTMLElement>("button[title], [role=button][title], a[title], button[data-title], input[title], label[title]") ?? null;
    if (!el) { if (held && !(e.target as HTMLElement | null)?.closest("#instant-tip")) hide(); return; }
    if (el === held) return;
    show(el);
  });
  document.addEventListener("pointerout", (e) => { if (held && e.target === held && !(held.contains(e.relatedTarget as Node | null))) hide(); });
  document.addEventListener("pointerdown", hide, true);
  // a finger: hold a control and its words show; the release of that hold is not a press of the control
  const TITLED = "button[title], [role=button][title], button[data-title], input[title], label[title]";
  let hold: { el: HTMLElement; x: number; y: number; t: number; type: string; timer: ReturnType<typeof setTimeout> } | null = null, shownByHold = false, away: ReturnType<typeof setTimeout> | null = null;
  const letGo = () => { if (hold) { clearTimeout(hold.timer); hold = null; } };
  document.addEventListener("pointerdown", (e) => {
    letGo(); shownByHold = false;
    if (e.pointerType === "mouse" || !e.isPrimary) return;
    const el = (e.target as HTMLElement | null)?.closest<HTMLElement>(TITLED) ?? null;
    if (!el) return;
    const h = { el, x: e.clientX, y: e.clientY, t: e.timeStamp, type: e.pointerType, timer: setTimeout(() => {
      if (hold !== h || !el.isConnected || !heldForATip(h.type, TIP_HOLD_MS, 0)) return;
      show(el); shownByHold = true;
      if (away) clearTimeout(away);
      away = setTimeout(() => { if (held === el) hide(); }, 2500);
    }, TIP_HOLD_MS) };
    hold = h;
  }, true);
  document.addEventListener("pointermove", (e) => { if (hold && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > TIP_HOLD_SLOP_PX) letGo(); }, true);
  // the click that follows the hold's own release is not a press; nothing else is held back (a cancelled touch leaves no
  // click, and a key's press or a script's click later must go through)
  let swallow: ReturnType<typeof setTimeout> | null = null;
  document.addEventListener("pointerup", () => {
    letGo();
    if (!shownByHold) return;
    shownByHold = false;
    if (swallow) clearTimeout(swallow);
    swallow = setTimeout(() => { swallow = null; }, 400);
  }, true);
  document.addEventListener("pointercancel", () => { letGo(); shownByHold = false; }, true);
  document.addEventListener("click", (e) => { if (!swallow) return; clearTimeout(swallow); swallow = null; e.preventDefault(); e.stopPropagation(); }, true);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") hide(); });
  window.addEventListener("blur", hide);
}

/** A row of the More window: a full-width button; any row closes the window as it acts. */
function moreRow(app: App, id: string, label: string, onClick: () => void, order = 0, kind: "go" | "do" | "switch" = "do"): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button"; b.className = "more-row"; b.id = id; b.textContent = label;
  // in the window's menu it is one of the panes' rows: go where it opens a view, a switch where it turns something on, else do
  if (document.body.dataset.oneBar && FEATURES.panel) dressRow(b, kind, labelAndHint(label));
  b.style.order = String(order);
  b.addEventListener("click", () => { app.setMenu(null); onClick(); });
  (document.getElementById("more-actions") ?? document.getElementById("layers")!).appendChild(b);
  return b;
}

/** The trees-and-buildings switch: a tree before a block, struck through while they are hidden. */
const TREES_GLYPH = `<svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true"><circle cx="7" cy="8" r="4.5" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M7 12.5V19" stroke="currentColor" stroke-width="1.4"/><path d="M12 19V7h6v12M14 10h2M14 13h2M14 16h2" fill="none" stroke="currentColor" stroke-width="1.4"/><path class="strike" d="M3 20 20 3" stroke="currentColor" stroke-width="1.6"/></svg>`;

/** The dock along the bottom (a phone's thumb reach; a desk's lower edge): the top proposals at its start, then the
 *  trees-and-buildings switch, the location button (39 puts it before Add) and, on a phone, Add (the toolbar's tools
 *  move here under 900 px and back above it; the microphone was here until 2026-11-16 and is in the top bar now); and, until the first selection on this device,
 *  one line over it on a phone saying how to vote. */
/** The dock's one switch for the trees and the buildings (Riverside; the one bar has the eye's two): pressed while both
 *  show, the glyph alone. */
function treesAndBuildingsSwitch(app: App, hooks: ChromeHooks): HTMLButtonElement {
  const both = document.createElement("button");
  both.type = "button"; both.className = "dock-button icon"; both.id = "trees-buildings";
  both.title = "Show or hide the trees and buildings";
  both.setAttribute("aria-label", "Trees and buildings");
  both.innerHTML = TREES_GLYPH;
  const paint = () => both.setAttribute("aria-pressed", String(app.state.layers.trees && app.state.layers.buildings));
  both.addEventListener("click", () => {
    const on = bothLayersNext(app.state.layers);
    for (const layer of ["trees", "buildings"] as const) { rememberLayer(layer, on); void hooks.setLayer(layer, on).catch((e: unknown) => app.report(e, `Layer ${layer}`)); }
  });
  app.on("layer", ({ layer }) => { if (layer === "trees" || layer === "buildings") paint(); });
  paint();
  return both;
}

/** How to vote, said once on a phone until this device's first selection: the line, or null once it has been said. */
function firstHint(app: App): HTMLElement | null {
  const HINT_KEY = "exit12n.hint.selected";
  const said = (() => { try { return storageOrNull()?.getItem(HINT_KEY) === "1"; } catch { return false; } })();
  if (said) return null;
  const hint = Object.assign(document.createElement("div"), { className: "first-hint", id: "first-hint", textContent: "Tap a proposal to vote + or −" });
  const off = app.on("submission-selected", (id) => {
    if (!id) return;
    off(); hint.remove();
    try { storageOrNull()?.setItem(HINT_KEY, "1"); } catch { /* a private window */ }
  });
  return hint;
}

function dockTheControls(app: App, hooks: ChromeHooks): { start: HTMLElement; end: HTMLElement } {
  const dock = document.getElementById("dock") ?? document.body.appendChild(Object.assign(document.createElement("div"), { id: "dock" }));
  dock.setAttribute("role", "toolbar");
  dock.setAttribute("aria-label", "On the map");
  const start = Object.assign(document.createElement("div"), { className: "dock-start", id: "dock-start" });
  const end = Object.assign(document.createElement("div"), { className: "dock-end", id: "dock-end" });
  dock.append(start, end);
  const both = treesAndBuildingsSwitch(app, hooks);
  const add = Object.assign(document.createElement("span"), { className: "dock-add", id: "dock-add" });
  end.append(both, add);
  // Add goes down to the dock on a phone and back to the bar on a desk
  const tools = document.getElementById("tools"), logo = document.querySelector("#toolbar .logo");
  const place = () => {
    if (!tools) return;
    if (window.matchMedia(NARROW_WINDOWS).matches) { if (tools.parentElement !== add) add.appendChild(tools); }
    else if (tools.parentElement === add) logo?.after(tools);
  };
  window.matchMedia(NARROW_WINDOWS).addEventListener("change", place);
  place();
  const hint = firstHint(app);
  if (hint) dock.prepend(hint);
  return { start, end };
}

/** A proposal's name for the panel's title, set by the visits (86) once it knows the proposals. */
let panelNames: (id: string) => string | null = () => null;
export function nameThePanelWith(f: (id: string) => string | null): void { panelNames = f; }

export function layOutTheChrome(app: App, chrome: HTMLElement, rail: HTMLElement, hooks: ChromeHooks): Chrome {
  capTheZoom();
  followTheKeyboard();
  watchTheLayout(); // phone or desk, a finger's controls or a mouse's (63): written on the page's root now and whenever it changes
  // the one bar where the area has it (Exit 12N); else the bar's end, the zoom cluster and the dock of before
  const toolbar = document.getElementById("toolbar")!;
  installCityMark(toolbar); // Riverside keeps its own bar and dock after the shared first mark.
  // (the bar is told what the area has: only the files 35's guard lists read the area themselves)
  const bar = FEATURES.oneBar ? keepOneBar(toolbar, hooks, { several: FEATURES.multiSelect }) : null;
  if (!bar) endTheBar();
  const { box: layers, eye } = viewWindow(app, hooks, bar, !!bar && FEATURES.panel);
  const kept = storageOrNull();
  for (const layer of ["trees", "buildings"] as const) if (!keptLayer(kept, layer)) void hooks.setLayer(layer, false);
  if (bar) {
    // Add's slot is index.html's #tools; the trees and the buildings are the eye's (67); the cluster has Home, so More
    // needs no row for it
    bar.place("add", document.getElementById("tools")!);
    const hint = firstHint(app);
    if (hint) bar.line.append(hint);
  } else {
    zoomCluster(hooks);
    moreRow(app, "more-home", "Back to the start view", () => hooks.zoom("home"), 2);
  }
  // the history's slot goes after the tools while they are still in the bar (the dock takes them on a phone)
  const history = historySlot(bar);
  const dock = bar ? null : dockTheControls(app, hooks);
  const setStats = statusLine(app, chrome, bar?.strip ?? null);
  creditTheSources(app, document.getElementById("toolbar")!);
  if (!FEATURES.panel) railSheet(rail);
  else new ResizeObserver(() => document.documentElement.style.setProperty("--sheet-height", `${rail.hidden || rail.dataset.closed ? 0 : rail.offsetHeight}px`)).observe(rail);
  railFollowsTheMenu(app, rail);
  instantTips();
  const setYoursHidden = yoursHiddenLine(rail);
  // the panel: the rail with its views, where the area has it (Exit 12N); else the windows of before
  const links: PanelLinks = { linkOf: () => null, idOf: () => null, exists: () => true };
  const panelLinks: PanelLinks = { linkOf: (id) => links.linkOf(id), idOf: (l) => links.idOf(l), exists: (v) => links.exists(v) };
  const shell = FEATURES.panel ? mountPanel(rail, {
    stack: new PanelStack(window.history, { href: () => location.href, linkOf: panelLinks.linkOf, idOf: panelLinks.idOf, exists: panelLinks.exists,
      kept: { read: () => theSession().kept.trail, write: (trail) => theSession().keep({ trail }) } }),   // the states before and after survive a reload (61)
    phone: () => window.matchMedia(NARROW_WINDOWS).matches,
    nameOf: (id) => panelNames(id),
    place: document.querySelector<HTMLElement>("#toolbar .logo b")?.textContent?.trim() || null,
    bar: bar ?? undefined,
  }) : null;
  // the hamburger's window is the panel's Menu view: no plate of its own, no popover
  if (shell && bar) { layers.classList.remove("plate", "popover"); shell.adopt("menu", layers); layers.hidden = true; }
  // the suggestion is the strip's, under the bar and always there, not the window's (Eric, 2026-11-21)
  if (shell && bar) bar.strip.holdSuggestion(shell.suggestions);
  const windows = shell
    ? panelWindows(shell, () => shell.panel.open(window.matchMedia(NARROW_WINDOWS).matches ? null : { kind: "top", phase: null }))
    : windowManager(rail, document.getElementById("toolbar")!);
  if (shell) {
    const openSignIn = () => shell.panel.open({ kind: "sign-in" });
    const openAccount = () => shell.panel.open({ kind: "account" });
    const openMine = () => shell.panel.open({ kind: "mine" });
    // the plates of before are views of the window (Eric, 2026-11-21: every pane the same): each step asks for its own
    for (const kind of ["about", "help"] as const) window.addEventListener(`exit12n-open-${kind}`, () => shell.panel.open({ kind }));
    shell.hosts.about.innerHTML = aboutViewHtml();
    app.on("menu", (m) => { if (m === "about") { app.setMenu(null); shell.panel.open({ kind: "about" }); } });
    window.addEventListener("exit12n-open-sign-in", openSignIn);
    window.addEventListener("exit12n-open-account", openAccount);
    window.addEventListener("exit12n-open-mine", openMine);
  }
  const list = (eye ?? layers).querySelector<HTMLElement>("#layers-list")!;
  return {
    setStats,
    addMoreRow: (id, label, onClick, order, kind) => moreRow(app, id, label, onClick, order, kind),
    dock, bar,
    setYoursHidden,
    tools: document.getElementById("tools")!,
    windows,
    panel: shell,
    card: shell ? (windows as unknown as CardWindow) : null,
    panelLinks: links,
    history,
    addToggle(id, label, checked, onChange) {
      let row = document.createElement("label");
      row.className = "layer";
      row.innerHTML = `<input type="checkbox" id="${escapeHtml(id)}" ${checked ? "checked" : ""}> ${label}`;
      if (shell && bar) { const holder = document.createElement("div"); holder.innerHTML = switchInputRow({ label, checked, inputAttrs: `id="${escapeHtml(id)}"` }); row = holder.firstElementChild as HTMLLabelElement; }
      const input = row.querySelector("input")!;
      input.addEventListener("change", () => onChange(input.checked));
      list.appendChild(row);
      return input;
    },
    addViewSwitches(pair, onChange) {
      // at the More window's head only (on the toolbar until 2026-11-10; its `#view-*` ids went with it)
      const head = (eye ?? layers).querySelector<HTMLElement>(".view-switches")!;
      const asRows = !!(shell && bar);
      head.innerHTML = asRows ? viewSwitchRowsHtml(pair, "view-panel") : viewSwitchesHtml(pair, "view-panel");
      let now = { ...pair };
      const set = (p: ViewSwitches) => {
        now = { ...p };
        for (const b of head.querySelectorAll<HTMLElement>("[data-switch]")) {
          const on = now[b.dataset.switch as keyof ViewSwitches];
          b.setAttribute("aria-pressed", String(on));
          const eye = asRows ? null : b.querySelector(".eye");
          if (eye && eye.classList.contains("shut") === on) eye.outerHTML = switchEyeHtml(on);
        }
      };
      for (const b of head.querySelectorAll<HTMLElement>("[data-switch]"))
        b.addEventListener("click", () => { const key = b.dataset.switch as keyof ViewSwitches; set({ ...now, [key]: !now[key] }); onChange({ ...now }); });
      return set;
    },
    viewSlots: { proposals: layers.querySelector<HTMLElement>("#view-proposals-list")!, key: layers.querySelector<HTMLElement>("#layers-key")! },
    setCounts(counts) {
      [...layers.querySelectorAll<HTMLElement>("[data-count]"), ...(eye?.querySelectorAll<HTMLElement>("[data-count]") ?? [])].forEach((el) => {
        const n = counts[el.dataset.count as StructureLayer];
        el.textContent = el.dataset.count === "bridges" ? `${n} ${n === 1 ? "deck" : "decks"}` : String(n);
      });
    },
  };
}
