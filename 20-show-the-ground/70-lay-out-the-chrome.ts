// The viewer's chrome around the scene, one menu at a time: a slim toolbar (the logo, the
// tools later steps put in it, the trees' own toggle, remembered between visits, and a
// Layers button whose popover holds each layer's toggle), the zoom cluster, the status
// line every step reports into (loading, errors), and the handle that folds the rail into
// a bottom sheet on a narrow screen. Also the HTML escaping and the focus-keeping render
// every step's chrome uses.
import type { App, LayerName, Status } from "./05-keep-the-app-state";
import type { StructureLayer } from "./55-raise-the-structures";

/** HTML-escape text for the chrome every step renders with innerHTML. */
export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
}

/** Re-render a container's HTML, keeping the keyboard focus on the element with the same id
 *  (the chrome re-renders on every change, and a keyboard user must not lose their place). */
export function renderKeepingFocus(container: HTMLElement, html: string): void {
  const active = document.activeElement;
  const id = active instanceof HTMLElement && container.contains(active) ? active.id : "";
  container.innerHTML = html;
  if (id) document.getElementById(id)?.focus();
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
  /** Add a switch of a later step's to the layers popover (the drawing step's "Others' drawings"). */
  addToggle(id: string, label: string, checked: boolean, onChange: (on: boolean) => void): HTMLInputElement;
  /** The trees toggle's picture (the drawing step renders the tree preset's; a plain tree stands in meanwhile). */
  setTreesPicture(url: string): void;
}

/** Where the trees' toggle is kept between visits ("0" off, "1" on; on when nothing is kept). */
export const TREES_KEY = "exit12n.layers.trees";
/** The trees toggle's picture until the drawing step has rendered one: a crown on a trunk, in the ink. */
const TREE_GLYPH = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><path d="M9 12h2v6H9z" fill="#d4d4d4"/><circle cx="10" cy="8" r="6" fill="#d4d4d4"/></svg>')}`;

/** Keep the trees' toggle for the next visit (nothing happens where storage is blocked). */
function rememberTrees(on: boolean): void {
  try { localStorage.setItem(TREES_KEY, on ? "1" : "0"); } catch { /* a private window */ }
}
function treesKeptOff(): boolean {
  try { return localStorage.getItem(TREES_KEY) === "0"; } catch { return false; }
}

/** The layers: trees, buildings, and the bridges (whose switch carries the piers and the site's outlines too). */
const LAYER_ROWS: [LayerName, string, string][] = [["trees", "Trees", "trees"], ["buildings", "Buildings", "buildings"], ["bridges", "Bridges", "bridges"]];
/** The settings below them: how the ground looks, not what stands on it. */
const SETTING_ROWS: [LayerName, string][] = [["green", "Summer grass"]];

/** The layers as a popover under the toolbar's Layers button: opened by it, closed by Escape, a click
 *  elsewhere, or any other menu opening (the app holds which one menu is open). */
function layersPopover(app: App, hooks: ChromeHooks): HTMLElement {
  const box = document.getElementById("layers")!;
  const button = document.getElementById("layers-button")!;
  box.innerHTML = `
    <div class="eyebrow" id="layers-title">Layers</div>
    <div role="group" id="layers-list" aria-labelledby="layers-title">
    ${LAYER_ROWS.map(([layer, label, count]) => `<label class="layer"><input type="checkbox" data-layer="${layer}" ${app.state.layers[layer] ? "checked" : ""}> ${label} <span class="muted" data-count="${count}">…</span></label>`).join("")}
    </div>
    <div class="eyebrow setting-title" id="settings-title">Setting</div>
    <div role="group" aria-labelledby="settings-title">
    ${SETTING_ROWS.map(([layer, label]) => `<label class="layer"><input type="checkbox" data-layer="${layer}" ${app.state.layers[layer] ? "checked" : ""}> ${label}</label>`).join("")}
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

/** The trees' own button in the toolbar, before Layers: pressed while they show, the choice kept between visits. */
function treesButton(app: App, hooks: ChromeHooks): HTMLImageElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "tool toggle";
  button.id = "trees-button";
  button.setAttribute("aria-label", "Trees");
  button.innerHTML = `<img class="preset-icon" src="${TREE_GLYPH}" width="20" height="20" alt="" aria-hidden="true"><span class="word">Trees</span>`;
  document.getElementById("layers-button")!.before(button);
  const show = (on: boolean) => { button.setAttribute("aria-pressed", String(on)); button.title = on ? "Trees: shown (click to hide)" : "Trees: hidden (click to show)"; };
  button.addEventListener("click", () => {
    const on = !app.state.layers.trees;
    rememberTrees(on);
    hooks.setLayer("trees", on).catch((e: unknown) => app.report(e, "Layer trees"));
  });
  app.on("layer", ({ layer, on }) => { if (layer === "trees") show(on); });
  show(app.state.layers.trees);
  return button.querySelector("img")!;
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
  const treesPicture = treesButton(app, hooks);
  if (treesKeptOff()) void hooks.setLayer("trees", false);
  zoomCluster(hooks);
  const setStats = statusLine(app, chrome);
  railSheet(rail);
  railFollowsTheMenu(app, rail);
  const list = layers.querySelector<HTMLElement>("#layers-list")!;
  return {
    setStats,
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
    setTreesPicture(url) { if (treesPicture.src !== url) treesPicture.src = url; },
    setCounts(counts) {
      layers.querySelectorAll<HTMLElement>("[data-count]").forEach((el) => {
        const n = counts[el.dataset.count as StructureLayer];
        el.textContent = el.dataset.count === "bridges" ? `${n} decks` : String(n);
      });
    },
  };
}
