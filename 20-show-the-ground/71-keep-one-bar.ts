// The one bar (Eric, 2026-11-20: "the controls are scattered across the screen and come in different sizes", and then
// "move every control into the hamburger menu, including Top proposals. The one exception is Add: keep it as a
// standalone button on screen, like the voice input button"). Where the area has it (`FEATURES.oneBar`: Exit 12N;
// Riverside keeps the bar and the dock it had), the bar holds the name with the hamburger beside it (Morwenna: "so
// people notice it"), Add and the microphone, at every width. Everything else is a worded row of the hamburger, in
// four groups a gap apart: the account (Sign in with Google, or the name and Log out; Admin, for the admin alone), make
// (Select, Undo, Redo, Select several), see (Top proposals, Mine, Hotspots, the switch "Show existing objects"), then
// the rest (Your name, How to move the view, About this map, Export). A control keeps its id as a row.
// The bottom dock is gone. On the map stays one cluster, bottom right, clear of the panel: zoom in, zoom out, Home,
// Show where I am (a phone: Home and Show where I am, since a pinch zooms), and one line at the bottom for "Put it
// where I'm standing" and the first visit's hint. One style for the bar and the cluster (90-style-the-page.css, "the
// one bar"): 44 px high, 18 px icons, 8 px apart, 4 px corners.
import type { ChromeHooks } from "./70-lay-out-the-chrome";

/** What stays on screen in the bar, after City Edit and the hamburger. */
export const ON_SCREEN = ["add", "undo", "redo", "mic", "account"] as const;
export type BarSlot = (typeof ON_SCREEN)[number] | "history";
/** Px between two controls. */
export const BAR_GAP = 8;
/** The one bar is a phone-wide object even on a wide desktop. */
export const BAR_CAP = 390;

/** The one collapse order, kept here so the browser check and the CSS have one policy to read.
 * Seven 44 px controls fit at the 390 px cap (356 px with six 8 px gaps); Add's word and the
 * Exit 12N wordmark therefore yield before the cap, and City Edit yields only at 320 px. */
export function barWordsAt(width: number): { add: boolean; name: boolean; cityEdit: boolean; gap: 4 | 8 } {
  const available = Math.min(width, BAR_CAP);
  return { add: false, name: false, cityEdit: available > 320, gap: available <= 360 ? 4 : 8 };
}

/** The hamburger's rows in their order, a gap between two groups: the account first (Eric, 2026-11-20: sign-in was where
 *  he never saw it; on a phone it is on the menu's first screen), then make, see, and the rest. */
export const MENU_GROUPS = [
  ["account", "admin"],
  ["select", "several"],
  ["top", "mine", "hotspots", "existing"],
  ["name", "help", "about", "export"],
] as const;
export type MenuRow = (typeof MENU_GROUPS)[number][number];
/** A row's place among the hamburger's rows (a group's rows are ten apart from the next group's); a row nobody listed is last. */
export function menuOrderOf(row: MenuRow | null): number {
  for (let g = 0; g < MENU_GROUPS.length; g++) { const i = (MENU_GROUPS[g] as readonly string[]).indexOf(row ?? ""); if (i >= 0) return (g + 1) * 10 + i; }
  return 99;
}
/** Where the gap between two groups stands: after the last row of each group but the last. */
export const GAP_ORDERS: readonly number[] = MENU_GROUPS.slice(1).map((_, g) => (g + 1) * 10 + 9);
/** The rows other steps make, by their ids (75's tip, 80's name, 85's About, 55's Hotspots and Export, 86's Mine and Select several). */
const ROW_IDS: Record<string, MenuRow> = { "more-mine": "mine", "more-hotspots": "hotspots", "more-export": "export", "help-button": "help", "name-chip": "name", "about-button": "about", "dock-select-several": "several" };
/** Which row an element of the hamburger is: the one it was placed as, else the one its id names, else none. */
export function rowOf(el: { id: string; row?: string }): MenuRow | null {
  const all = MENU_GROUPS.flat() as string[];
  if (el.row && all.includes(el.row)) return el.row as MenuRow;
  return ROW_IDS[el.id] ?? null;
}

export interface OneBar {
  /** Put a control (or the span a step renders one into) in the bar: Add, the microphone. */
  place(slot: BarSlot, el: HTMLElement): void;
  /** Make a control a row of the hamburger, at its place. */
  row(row: MenuRow, el: HTMLElement): void;
  /** A span as a row, for a step that renders its control into it. */
  rowSlot(row: MenuRow, id: string): HTMLElement;
  /** The cluster on the map: zoom in, zoom out, Home; a step appends its own (Show where I am). */
  cluster: HTMLElement;
  /** The line at the bottom of the map: "Put it where I'm standing", the first visit's hint. */
  line: HTMLElement;
}

const svg = (body: string) => `<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">${body}</svg>`;
const PLUS = svg(`<path d="M9 3v12M3 9h12" stroke="currentColor" stroke-width="1.6" fill="none"/>`);
const MINUS = svg(`<path d="M3 9h12" stroke="currentColor" stroke-width="1.6" fill="none"/>`);
const HOME = svg(`<path d="M2.5 8.5 9 3l6.5 5.5M4.5 7.5V15h3.5v-4h2v4h3.5V7.5" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linejoin="round" stroke-linecap="round"/>`);
/** Three lines: the hamburger. */
const MENU = svg(`<path d="M2 4.5h14M2 9h14M2 13.5h14" stroke="currentColor" stroke-width="1.6" fill="none"/>`);
/** City Edit's crossword lettering, inlined from its logo so the bar makes no extra request. */
const CITY_EDIT = `<svg width="36" height="22" viewBox="0 0 72 40" fill="none" aria-hidden="true"><g stroke="currentColor" stroke-width="1.4">${[0, 18, 36, 54].map((x) => `<rect x="${x + 1}" y="1" width="16" height="16"/><rect x="${x + 1}" y="23" width="16" height="16"/>`).join("")}</g><g fill="currentColor" font-family="ui-monospace, monospace" font-size="12" font-weight="700" text-anchor="middle" dominant-baseline="central"><text x="9" y="9">C</text><text x="27" y="9">I</text><text x="45" y="9">T</text><text x="63" y="9">Y</text><text x="9" y="31">E</text><text x="27" y="31">D</text><text x="45" y="31">I</text><text x="63" y="31">T</text></g></svg>`;

/** Make index.html's toolbar the one bar. The hamburger (`#layers-button`, its old id) goes beside the name; the
 *  microphone's slot (`#voice-slot`) is placed, and what it says (`#voice-says`) is the row under the bar, as before. */
export function keepOneBar(toolbar: HTMLElement, hooks: Pick<ChromeHooks, "zoom">): OneBar {
  document.body.dataset.oneBar = "on";
  toolbar.classList.add("one-bar");
  const logo = toolbar.querySelector<HTMLElement>(".logo")!;
  logo.setAttribute("role", "button");
  logo.tabIndex = 0;
  logo.setAttribute("aria-label", "About this map");
  const about = () => document.getElementById("about-button")?.click();
  logo.addEventListener("click", about);
  logo.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); about(); } });
  const cityEdit = document.createElement("a");
  cityEdit.id = "city-edit";
  cityEdit.className = "bar-control city-edit";
  cityEdit.href = "https://cityedit.org";
  cityEdit.target = "_blank";
  cityEdit.rel = "noopener";
  cityEdit.setAttribute("aria-label", "City Edit");
  cityEdit.title = "City Edit";
  cityEdit.innerHTML = CITY_EDIT;
  toolbar.prepend(cityEdit);
  const more = document.getElementById("layers-button")!;
  more.innerHTML = MENU;
  more.setAttribute("aria-label", "More");
  more.title = "More";
  logo.after(more);
  const setWords = () => {
    const words = barWordsAt(window.innerWidth);
    toolbar.dataset.barWords = words.add ? "all" : "icons";
    toolbar.dataset.barName = words.name ? "shown" : "panel";
    toolbar.dataset.barCity = words.cityEdit ? "shown" : "menu";
    toolbar.style.setProperty("--bar-gap", `${words.gap}px`);
    const rows = document.getElementById("more-actions") ?? document.getElementById("layers")!;
    cityEdit.className = words.cityEdit ? "bar-control city-edit" : "tool city-edit";
    if (words.cityEdit) toolbar.prepend(cityEdit);
    else if (cityEdit.parentElement !== rows) rows.appendChild(cityEdit); // 320 px: City Edit is the menu's foot, never a blank square
  };
  window.addEventListener("resize", setWords);
  setWords();
  if (!document.getElementById("voice-says")) toolbar.after(Object.assign(document.createElement("div"), { id: "voice-says" }));
  document.getElementById("dock")?.remove(); // the dock is gone: its controls are rows of the hamburger, or in the cluster
  document.getElementById("zoom")?.remove();
  // the panel and the popovers hang 8 px under the bar, however tall it is
  const top = () => document.documentElement.style.setProperty("--windows-top", `${Math.round(toolbar.getBoundingClientRect().bottom + BAR_GAP)}px`);
  new ResizeObserver(top).observe(toolbar);
  window.addEventListener("resize", top);
  top();

  // ── the hamburger's rows: each takes its place as it arrives, whoever puts it there ──
  const rows = document.getElementById("more-actions") ?? document.getElementById("layers")!;
  const order = (el: HTMLElement) => { const o = String(menuOrderOf(rowOf({ id: el.id, row: el.dataset.row }))); if (el.style.order !== o) el.style.order = o; };
  const gaps = GAP_ORDERS.map((at) => { const gap = Object.assign(document.createElement("div"), { className: "more-gap" }); gap.style.order = String(at); gap.dataset.gap = "1"; rows.appendChild(gap); return gap; });
  const orderAll = () => {
    const there: number[] = [];
    for (const el of rows.children) {
      if (!(el instanceof HTMLElement) || el.dataset.gap) continue;
      order(el);
      // a slot with nothing in it (no account rows with accounts off, no Admin for most people) is not a row
      if (!(el.classList.contains("row-slot") && el.childElementCount === 0)) there.push(Number(el.style.order));
    }
    // a gap follows a group only when the group has a row: the menu does not start with an empty space
    gaps.forEach((gap, g) => { const from = (g + 1) * 10, any = there.some((o) => o >= from && o < from + 9); if (gap.hidden === any) gap.hidden = !any; });
  };
  new MutationObserver(orderAll).observe(rows, { childList: true, subtree: true });
  orderAll();

  // ── the cluster on the map, and the line at its foot ──
  const cluster = Object.assign(document.createElement("div"), { id: "map-cluster" });
  cluster.setAttribute("role", "group");
  cluster.setAttribute("aria-label", "The map");
  cluster.innerHTML = `<button type="button" class="map-button" id="zoom-in" data-zoom="in" title="Zoom in" aria-label="Zoom in">${PLUS}</button>`
    + `<button type="button" class="map-button" id="zoom-out" data-zoom="out" title="Zoom out" aria-label="Zoom out">${MINUS}</button>`
    + `<button type="button" class="map-button" id="zoom-home" data-zoom="home" title="Home view" aria-label="Home view">${HOME}</button>`;
  cluster.querySelectorAll<HTMLButtonElement>("button[data-zoom]").forEach((b) => b.addEventListener("click", () => hooks.zoom(b.dataset.zoom as "in" | "out" | "home")));
  const line = Object.assign(document.createElement("div"), { id: "map-line" });
  document.body.append(line, cluster);

  const voiceSlot = Object.assign(document.createElement("span"), { className: "voice-slot", id: "voice-slot" });
  const accountSlot = document.getElementById("account-bar-slot") ?? Object.assign(document.createElement("span"), { id: "account-bar-slot" });
  const bar: OneBar = {
    place(slot, el) {
      el.dataset.slot = slot;
      // Add, Undo and Redo follow More; the microphone and account are at the far end.
      if (slot === "add") more.after(el);
      else if (slot === "history") voiceSlot.before(el);
      else if (slot === "account") accountSlot.append(el);
      else toolbar.append(el);
    },
    row(row, el) {
      el.dataset.row = row;
      order(el);
      if (el.parentElement !== rows) rows.appendChild(el);
    },
    rowSlot(row, id) {
      const el = Object.assign(document.createElement("span"), { id, className: "row-slot" });
      bar.row(row, el);
      return el;
    },
    cluster, line,
  };
  bar.place("mic", voiceSlot);
  bar.place("account", accountSlot);
  return bar;
}
