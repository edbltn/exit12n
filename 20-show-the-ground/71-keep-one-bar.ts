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
import { afterWhich, menuRowOf, placeOf, type MenuRowKey } from "./68-order-the-menu";
import { mountTheStrip, type Strip } from "./81-keep-the-strip";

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

/** A row of the menu: one of its sections' rows (68 holds the sections, their order and each row's place). */
export type MenuRow = MenuRowKey;

export interface OneBar {
  /** Put a control (or the span a step renders one into) in the bar: Add, the microphone. */
  place(slot: BarSlot, el: HTMLElement): void;
  /** Make a control a row of the menu, in its section and at its place there. A row the menu no longer holds (Undo
   *  and Redo are the bar's; my votes, Log out and Admin the account view's) is kept out of sight. */
  row(row: MenuRow | string, el: HTMLElement): void;
  /** A span as a row, for a step that renders its control into it. */
  rowSlot(row: MenuRow | string, id: string): HTMLElement;
  /** The cluster on the map: zoom in, zoom out, Home; a step appends its own (Show where I am). */
  cluster: HTMLElement;
  /** The line at the bottom of the map: "Put it where I'm standing", the first visit's hint. */
  line: HTMLElement;
  /** The strip directly under the bar: the status notices and the suggested action (81). */
  strip: Strip;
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
  // the strip under the bar holds the notices and the suggestion (81); the panel and the popovers hang 8 px under the
  // bar, or under the strip where it is there, however tall either is (81 keeps --windows-top)
  const strip = mountTheStrip(toolbar);

  // ── the menu's rows: each is stood in its named section (68) as it arrives, whoever puts it there. The sections are
  // drawn by the chrome a little later (70's menuWindowHtml, in this same element): until then a row waits where it is ──
  const rows = document.getElementById("more-actions") ?? document.getElementById("layers")!;
  const stand = (el: HTMLElement): void => {
    const row = menuRowOf({ id: el.id, row: el.dataset.row }), place = row ? placeOf(row) : null;
    const section = place ? rows.querySelector<HTMLElement>(`:scope > [data-section="${place.section}"]`) : null;
    if (!row || !section) return;
    if (el.dataset.row !== row) el.dataset.row = row;
    const present = [...section.children].filter((c): c is HTMLElement => c instanceof HTMLElement && c !== el && !!c.dataset.row);
    const after = afterWhich(row, present.map((c) => c.dataset.row!));
    // after the last row of the kind it follows; with none, first among the rows (after the label and whatever the section starts with)
    const anchor = after ? [...present].reverse().find((c) => c.dataset.row === after)! : present.length ? null : section.lastElementChild;
    if (anchor) { if (el.previousElementSibling !== anchor || el.parentElement !== section) anchor.after(el); }
    else if (present[0]!.previousElementSibling !== el || el.parentElement !== section) present[0]!.before(el);
  };
  const standAll = (): void => { for (const el of [...rows.children]) if (el instanceof HTMLElement && !el.dataset.section) stand(el); };
  new MutationObserver(standAll).observe(rows, { childList: true });
  standAll();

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
      else if (slot === "back" || slot === "forward" || slot === "history") {
        // after Menu in this order, whatever order they arrive in (the DOM's order is the keyboard's: Back before Forward)
        const row = ["back", "forward", "history"], before = row.slice(0, row.indexOf(slot)).map((n) => toolbar.querySelector<HTMLElement>(`[data-slot="${n}"]`)).filter((e): e is HTMLElement => !!e && e !== el);
        (before[before.length - 1] ?? more).after(el);
      }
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
      if (!el.parentElement || el.parentElement === rows || !rows.contains(el)) rows.appendChild(el);
      stand(el);
    },
    rowSlot(row, id) {
      const el = Object.assign(document.createElement("span"), { id, className: "row-slot" });
      bar.row(row, el);
      return el;
    },
    cluster, line, strip,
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
