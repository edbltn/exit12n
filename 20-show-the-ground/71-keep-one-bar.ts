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
export const ON_SCREEN = ["back", "forward", "undo", "redo", "add", "account"] as const;
export type BarSlot = (typeof ON_SCREEN)[number] | "history" | "mic";
/** Px between two controls. */
export const BAR_GAP = 8;
/** The one bar is a phone-wide object even on a wide desktop. */
export const BAR_CAP = 390;

/** One-row arithmetic, keeping seven equal controls at least 32 px wide beside the compact mark. */
export function barWordsAt(width: number): { button: number; gap: 4; logoWidth: number; logoHeight: number } {
  const gutter = width <= 375 ? 4 : 8;
  const inside = Math.min(BAR_CAP, width - 2 * gutter) - 16;
  const gap = 4, naturalLogo = 79;
  const button = Math.max(32, Math.min(44, Math.floor((inside - 7 * gap - naturalLogo) / 7)));
  const logoWidth = Math.max(0, inside - 7 * button - 7 * gap);
  return { button, gap, logoWidth, logoHeight: Math.min(44, logoWidth / 1.8) };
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
/** City Edit's compact CITY-over-EDIT crossword mark. */
const CITY_EDIT = `<svg viewBox="0 0 72 40" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><g stroke="currentColor" stroke-width="1.4">${[0,18,36,54].map((x) => `<rect x="${x + 1}" y="1" width="16" height="16"/><rect x="${x + 1}" y="23" width="16" height="16"/>`).join("")}</g><g fill="currentColor" font-family="ui-monospace,monospace" font-size="12" font-weight="700" text-anchor="middle" dominant-baseline="central"><text x="9" y="9">C</text><text x="27" y="9">I</text><text x="45" y="9">T</text><text x="63" y="9">Y</text><text x="9" y="31">E</text><text x="27" y="31">D</text><text x="45" y="31">I</text><text x="63" y="31">T</text></g></svg>`;

export function installCityMark(toolbar: HTMLElement): HTMLAnchorElement {
  const existing = toolbar.querySelector<HTMLAnchorElement>("#city-edit");
  if (existing) return existing;
  const mark = document.createElement("a");
  mark.id = "city-edit"; mark.className = "bar-control city-edit area-mark";
  mark.href = "https://cityedit.org"; mark.target = "_blank"; mark.rel = "noopener";
  mark.setAttribute("aria-label", "City Edit"); mark.title = "City Edit"; mark.innerHTML = CITY_EDIT;
  toolbar.prepend(mark);
  return mark;
}

/** Make index.html's toolbar the one bar. The hamburger (`#layers-button`, its old id) goes beside the name; the
 *  microphone's slot (`#voice-slot`) is placed, and what it says (`#voice-says`) is the row under the bar, as before. */
export function keepOneBar(toolbar: HTMLElement, hooks: Pick<ChromeHooks, "zoom">): OneBar {
  document.body.dataset.oneBar = "on";
  toolbar.classList.add("one-bar");
  // Keep the old toolbar from flashing before this bar has all eight final controls. Visibility reserves its final
  // space, so the map never jumps; the observer below releases it once every slot is populated.
  toolbar.dataset.finalized = "false";
  const logo = toolbar.querySelector<HTMLElement>(".logo")!;
  logo.setAttribute("role", "button");
  logo.tabIndex = 0;
  logo.setAttribute("aria-label", "About this map");
  const about = () => document.getElementById("about-button")?.click();
  logo.addEventListener("click", about);
  logo.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); about(); } });
  const cityEdit = installCityMark(toolbar);
  const more = document.getElementById("layers-button")!;
  more.innerHTML = MENU;
  more.setAttribute("aria-label", "More");
  more.title = "More";
  logo.after(more);
  const setWords = () => {
    const words = barWordsAt(window.innerWidth);
    toolbar.dataset.barWords = "icons";
    toolbar.dataset.barName = "panel";
    toolbar.dataset.barCity = "shown";
    toolbar.style.setProperty("--bar-gap", `${words.gap}px`);
    toolbar.style.setProperty("--bar-button", `${words.button}px`);
    toolbar.style.setProperty("--bar-logo-w", `${words.logoWidth}px`);
    toolbar.style.setProperty("--bar-logo-h", `${words.logoHeight}px`);
    cityEdit.className = "bar-control city-edit";
    if (cityEdit.parentElement !== toolbar) toolbar.prepend(cityEdit);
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
      // Logo, Menu, Back, Forward, Undo, Redo, Add and profile are one row; voice joins the map cluster.
      if (slot === "add") accountSlot.before(el);
      else if (slot === "history") more.after(el);
      else if (slot === "back") more.after(el);
      else if (slot === "forward") (toolbar.querySelector('[data-slot="back"]')?.after(el) ?? more.after(el));
      else if (slot === "account") {
        // The initial placement is the slot itself. Appending an element to itself throws and aborts all later start-up.
        if (el === accountSlot) toolbar.append(accountSlot);
        else accountSlot.append(el);
      }
      else if (slot === "mic") cluster.append(el);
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
  const required = ["city-edit", "layers-button", "panel-back", "panel-forward", "undo-action", "redo-action", "tool-add", "bar-account-button"];
  const finalize = () => {
    if (required.every((id) => !!toolbar.querySelector(`#${id}`))) {
      toolbar.dataset.finalized = "true";
      toolbar.style.visibility = "";
      ready.disconnect();
    }
  };
  const ready = new MutationObserver(finalize);
  ready.observe(toolbar, { childList: true, subtree: true });
  finalize();
  return bar;
}
