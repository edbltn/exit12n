// The viewer's chrome around the scene, one menu at a time: a slim toolbar (the logo, the
// tools later steps put in it, and a Layers button whose popover holds each layer's toggle,
// the trees' remembered between visits, and the choices later steps add there, and the live dot the
// presence channel of 30/70 keeps in step: Live, Catching up, Offline), the zoom cluster, the status
// line every step reports into (loading, errors), the rail's "Yours, hidden: N" line (my drawings
// left with no +, with Show again; the drawing step fills it), the handle that folds the rail
// into a bottom sheet on a narrow screen, and the toolbar's ⓘ with its About plate (the map's
// sources, 85-credit-the-sources.ts). Also the HTML escaping and the focus-keeping render every
// step's chrome uses.
import type { App, LayerName, Status } from "./05-keep-the-app-state";
import type { StructureLayer } from "./55-raise-the-structures";
import { creditTheSources } from "./85-credit-the-sources";

/** HTML-escape text for the chrome every step renders with innerHTML. */
export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
}

/** Re-render a container's HTML, keeping the keyboard focus on the element with the same id
 *  (the chrome re-renders on every change, and a keyboard user must not lose their place). A field being typed in
 *  keeps what is typed: when the focused element is a text field whose value differs from the rendered one (the
 *  model lags the typing while a save is on its way), the new field takes the old value and caret. */
export function renderKeepingFocus(container: HTMLElement, html: string): void {
  const active = document.activeElement;
  const id = active instanceof HTMLElement && container.contains(active) ? active.id : "";
  const field = active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement ? active : null;
  const typed = field && id ? { value: field.value, start: field.selectionStart, end: field.selectionEnd } : null;
  container.innerHTML = html;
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
  /** The toolbar's slot for a step's tool buttons (before the Layers button). */
  tools: HTMLElement;
  /** Add a switch of a later step's to the layers popover. */
  addToggle(id: string, label: string, checked: boolean, onChange: (on: boolean) => void): HTMLInputElement;
  /** Add a choice of a later step's to the layers popover, one of a few options (the hotspot step's Mine / Others' votes);
   *  returns a setter that moves the choice without telling `onChange`. */
  addChoice<T extends string>(name: string, legend: string, options: readonly (readonly [T, string])[], value: T, onChange: (value: T) => void): (value: T) => void;
  /** The live dot before Layers: what the presence channel (30/70) is doing. Hidden until it first says. */
  setLive(state: LiveState): void;
  /** The rail's "Yours, hidden: N (Bench, Tree)" line with Show again: my drawings left with no + (the drawing step
   *  sets it on every change; an empty list hides the line). `showAgain` casts my + back on one. */
  setYoursHidden(drawings: readonly { id: string; name: string }[], showAgain: (id: string) => void): void;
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

/** The live channel as the toolbar tells it: open, open but the room cannot hear the other instances, or closed. */
export type LiveState = "live" | "degraded" | "offline";
export const LIVE_WORDS: Record<LiveState, { word: string; title: string }> = {
  live: { word: "Live", title: "You see what the others place as they place it" },
  degraded: { word: "Catching up", title: "The room cannot hear every instance right now; the drawings are re-read every 3 s" },
  offline: { word: "Offline", title: "The live channel is closed; the drawings are re-read every 3 s and it reconnects by itself" },
};

/** Where the trees' toggle is kept between visits ("0" off, "1" on; on when nothing is kept). */
export const TREES_KEY = "exit12n.layers.trees";

/** Keep the trees' toggle for the next visit (nothing happens where storage is blocked). */
function rememberTrees(on: boolean): void {
  try { localStorage.setItem(TREES_KEY, on ? "1" : "0"); } catch { /* a private window */ }
}
function treesKeptOff(): boolean {
  try { return localStorage.getItem(TREES_KEY) === "0"; } catch { return false; }
}

/** The layers: trees, buildings, and the bridges (whose switch carries the piers and the site's outlines too). */
const LAYER_ROWS: [LayerName, string, string][] = [["trees", "Trees", "trees"], ["buildings", "Buildings", "buildings"], ["bridges", "Bridges", "bridges"]];

/** The layers as a popover under the toolbar's Layers button: opened by it, closed by Escape, a click
 *  elsewhere, or any other menu opening (the app holds which one menu is open). */
function layersPopover(app: App, hooks: ChromeHooks): HTMLElement {
  const box = document.getElementById("layers")!;
  const button = document.getElementById("layers-button")!;
  box.innerHTML = `
    <div class="eyebrow" id="layers-title">Layers</div>
    <div role="group" id="layers-list" aria-labelledby="layers-title">
    ${LAYER_ROWS.map(([layer, label, count]) => `<label class="layer"><input type="checkbox" data-layer="${layer}" ${app.state.layers[layer] ? "checked" : ""}> ${label} <span class="muted" data-count="${count}">…</span></label>`).join("")}
    </div>`;
  box.querySelectorAll<HTMLInputElement>("input[data-layer]").forEach((input) => input.addEventListener("change", () => {
    const layer = input.dataset.layer as LayerName;
    if (layer === "trees") rememberTrees(input.checked);
    hooks.setLayer(layer, input.checked).catch((e: unknown) => { input.checked = app.state.layers[layer]; app.report(e, `Layer ${layer}`); });
  }));
  button.addEventListener("click", () => app.setMenu(app.state.menu === "layers" ? null : "layers"));
  app.on("menu", (menu) => {
    const open = menu === "layers";
    box.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    button.classList.toggle("active", open);
    if (open) box.querySelector<HTMLInputElement>("input:not([disabled])")?.focus();
  });
  box.addEventListener("keydown", (e) => { if (e.key === "Escape") { e.stopPropagation(); app.setMenu(null); button.focus(); } });
  document.addEventListener("pointerdown", (e) => {
    const t = e.target as HTMLElement;
    if (app.state.menu === "layers" && !box.contains(t) && !button.contains(t)) app.setMenu(null);
  });
  // The boxes follow the app, however a layer changed (a toggle, a URL flag).
  app.on("layer", ({ layer, on }) => { const input = box.querySelector<HTMLInputElement>(`input[data-layer="${layer}"]`); if (input) input.checked = on; });
  return box;
}

function zoomCluster(hooks: ChromeHooks): void {
  const zoom = document.getElementById("zoom")!;
  zoom.innerHTML = `<button data-zoom="in" title="Zoom in" aria-label="Zoom in">+</button><button data-zoom="out" title="Zoom out" aria-label="Zoom out">−</button><button data-zoom="home" title="Home view" aria-label="Home view">⌂</button>`;
  zoom.querySelectorAll<HTMLButtonElement>("button").forEach((b) => b.addEventListener("click", () => hooks.zoom(b.dataset.zoom as "in" | "out" | "home")));
}

/** One line under the toolbar: what is loading, what failed, where drawing is refused; and, behind
 *  `?stats=1`, the frame time after it. */
function statusLine(app: App, chrome: HTMLElement): (text: string) => void {
  const line = document.createElement("div");
  line.className = "plate status";
  line.id = "status";
  // the message is the live region; the frame-time readout beside it changes every frame and is not announced
  const text = document.createElement("span");
  text.setAttribute("role", "status");
  text.setAttribute("aria-live", "polite");
  const readout = document.createElement("span");
  readout.setAttribute("aria-hidden", "true");
  line.append(text, readout);
  chrome.appendChild(line);
  let shown: Status = { level: "info", text: "" }, stats = "", last: Status = shown;
  const render = (s: Status) => {
    last = s;
    text.textContent = s.text;
    readout.textContent = s.text && stats ? ` · ${stats}` : stats;
    line.dataset.level = s.level; line.hidden = !s.text && !stats;
  };
  app.on("status", (s) => { shown = s; render(s); });
  // The fog of war refuses drawing: say so while a drawing tool hovers there, then restore the line.
  app.on("cursor-tier", (tier) => render(tier === 2 ? { level: "info", text: "Outside the study area: drawing is off here" } : shown));
  render(shown);
  return (text) => { stats = text; render(last); };
}

/** The live dot: a dot and a word before the Layers button, hidden until the presence channel first says how it is. */
function liveDot(): (state: LiveState) => void {
  const chip = document.createElement("span");
  chip.className = "tool live";
  chip.id = "live";
  chip.hidden = true;
  chip.setAttribute("role", "status");
  chip.setAttribute("aria-live", "polite");
  const glyph = document.createElement("span");
  glyph.className = "glyph";
  glyph.setAttribute("aria-hidden", "true");
  glyph.textContent = "\u25CF";
  const word = document.createElement("span");
  word.className = "word";
  chip.append(glyph, word);
  const layersButton = document.getElementById("layers-button");
  if (layersButton?.parentElement) layersButton.parentElement.insertBefore(chip, layersButton);
  else document.getElementById("toolbar")?.appendChild(chip);
  return (state) => {
    chip.hidden = false;
    chip.dataset.state = state;
    word.textContent = LIVE_WORDS[state].word;
    chip.title = LIVE_WORDS[state].title;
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

/** The rail holds one card at a time and hides while a menu is open (one menu at a time). */
function railFollowsTheMenu(app: App, rail: HTMLElement): void {
  app.on("menu", (menu) => { rail.classList.toggle("menu-open", !!menu); });
}

export function layOutTheChrome(app: App, chrome: HTMLElement, rail: HTMLElement, hooks: ChromeHooks): Chrome {
  const layers = layersPopover(app, hooks);
  if (treesKeptOff()) void hooks.setLayer("trees", false);
  zoomCluster(hooks);
  const setStats = statusLine(app, chrome);
  const setLive = liveDot();
  creditTheSources(app, document.getElementById("toolbar")!);
  railSheet(rail);
  railFollowsTheMenu(app, rail);
  const setYoursHidden = yoursHiddenLine(rail);
  const list = layers.querySelector<HTMLElement>("#layers-list")!;
  return {
    setStats,
    setLive,
    setYoursHidden,
    tools: document.getElementById("tools")!,
    addToggle(id, label, checked, onChange) {
      const row = document.createElement("label");
      row.className = "layer";
      row.innerHTML = `<input type="checkbox" id="${escapeHtml(id)}" ${checked ? "checked" : ""}> ${label}`;
      const input = row.querySelector("input")!;
      input.addEventListener("change", () => onChange(input.checked));
      list.appendChild(row);
      return input;
    },
    addChoice(name, legend, options, value, onChange) {
      const group = document.createElement("div");
      group.setAttribute("role", "radiogroup");
      group.id = `${escapeHtml(name)}-choice`;
      group.className = "layer-choice";
      group.innerHTML = `<div class="eyebrow">${escapeHtml(legend)}</div>` + options.map(([v, label]) =>
        `<label class="layer"><input type="radio" name="${escapeHtml(name)}" value="${escapeHtml(v)}" ${v === value ? "checked" : ""}> ${escapeHtml(label)}</label>`).join("");
      group.querySelectorAll<HTMLInputElement>("input").forEach((input) => input.addEventListener("change", () => { if (input.checked) onChange(input.value as typeof value); }));
      list.appendChild(group);
      return (v) => { const input = group.querySelector<HTMLInputElement>(`input[value="${CSS.escape(v)}"]`); if (input) input.checked = true; };
    },
    setCounts(counts) {
      layers.querySelectorAll<HTMLElement>("[data-count]").forEach((el) => {
        const n = counts[el.dataset.count as StructureLayer];
        el.textContent = el.dataset.count === "bridges" ? `${n} decks` : String(n);
      });
    },
  };
}
