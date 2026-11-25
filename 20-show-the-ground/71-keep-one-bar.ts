// The one bar (Eric, 2026-11-20: "the controls are scattered across the screen and come in different sizes", and then
// "move every control into the hamburger menu"; 2026-11-21: "we're going to add a second row. simply enlarge City Edit,
// but shrink the buttons to squares"). Where the area has it (`FEATURES.oneBar`: Exit 12N; Riverside keeps the bar and the
// dock it had), the bar is two rows inside a 390 px cap, at the left of the screen. City Edit's mark stands at the left
// across both rows; every button is one square but Add. Row 1: the menu, Back, Forward, Undo, Redo, the person. Row 2: grab
// and the pointer (select and move, select several: 66), the microphone, the eye (what shows: 67), then Add, a rectangle
// of two columns (the + and its word) that ends where the person ends (Eric, 11/21). Everything else is a
// worded row of the menu (68), a control keeping its id as a row. The sizes are `barSizesAt`'s, one tested function.
// On the map stays one cluster, bottom right, clear of the panel: zoom in, zoom out, Home, Show where I am (a phone: Home
// and Show where I am, since a pinch zooms), and one line at the bottom for "Place here" and the first
// visit's hint. The CSS (90-style-the-page.css, "the two-row bar") is one grid: 4 px between any two, square corners.
import CITY_EDIT_SVG from "./city-edit-2line.svg?raw";
import type { ChromeHooks } from "./70-lay-out-the-chrome";
import { afterWhich, menuRowOf, placeOf, type MenuRowKey } from "./68-order-the-menu";
import { mountTheStrip, type Strip } from "./81-keep-the-strip";
import { iconSvg, mapButtonHtml } from "./64-draw-a-map-button";
import { BAR_CAP, barCapNow, watchTheLayout } from "./63-choose-the-layout";

/** What stays on screen in the bar's first row, after City Edit and the hamburger. */
export const ON_SCREEN = ["back", "forward", "undo", "redo", "account"] as const;
/** Row 1, left to right (City Edit stands at the left of both rows), and row 2: grab and pointer (the two states of
 *  one choice), the microphone, the eye, and Add, which spans the last two columns. */
export const ROW_ONE = ["menu", ...ON_SCREEN] as const;
export const ROW_TWO = ["grab", "pointer", "mic", "eye", "add"] as const;
/** Columns of squares beside City Edit's mark: row 1 fills them (six), row 2 is four squares and Add over two. */
export const BAR_COLUMNS = 6;
export type BarSlot = (typeof ON_SCREEN)[number] | (typeof ROW_TWO)[number] | "history";
/** Px between two controls, across and down. */
export const BAR_GAP = 4;
/** The one bar is a phone-wide object even on a wide desktop (63 holds the number, and the wider one a finger gets where there is room). */
export { BAR_CAP };
/** City Edit's file: a 460 by 232 viewBox whose eight tiles' outer edges stand 9 in from every side. */
export const MARK_FILE = { width: 460, height: 232, margin: 9 } as const;
/** The logo's box, wide to tall, is its tiles' box, 442 by 214 (Eric, 2026-11-24 20:03: "the CITY EDIT letter boxes line up
 *  with the other boxes": the tiles' top and bottom edges are the rows', the gap after them the bar's one gap). */
export const LOGO_ASPECT = (MARK_FILE.width - 2 * MARK_FILE.margin) / (MARK_FILE.height - 2 * MARK_FILE.margin);
/** How the file is drawn for a logo box this tall: whole, at the tiles' scale, its margin hanging outside the box (a
 *  negative margin of the same size all round, inside the bar's 8 px padding), so the tiles fill the box exactly. */
export function markDrawnAt(logoHeight: number): { width: number; height: number; bleed: number } {
  const scale = logoHeight / (MARK_FILE.height - 2 * MARK_FILE.margin);
  return { width: MARK_FILE.width * scale, height: MARK_FILE.height * scale, bleed: -MARK_FILE.margin * scale };
}
const SMALLEST_SQUARE = 32;
/** The narrowest rectangle that holds Add's + and its word: the 18 px icon, 4 px between, "Add" at the body size (15 px:
 *  three letters of 9 px) and 8 px of room each side. Below it the rectangle shows the + alone, centred, never a clipped word. */
const ADD_WITH_WORD = 18 + 4 + 27 + 2 * 8;
export const addShowsItsWord = (rectangleWidth: number): boolean => rectangleWidth >= ADD_WITH_WORD;
/** The bar's inside padding, and the screen's margin beside it (a narrow phone has less of both). */
const PADDING = 8;
const marginAt = (width: number) => (width <= 375 ? 4 : 8);

/** The two-row arithmetic: the viewport's width in; out the one square every button is (width = height), the gap
 *  between any two (across and down), and the box of City Edit's mark, which stands at the left across both rows.
 *  Six columns of squares stand beside it (row 1 fills them; row 2 is four squares, then Add over the last two). The squares are as large
 *  as the bar holds while the mark still spans both rows' height at its own aspect ratio, and never under 32 px; where
 *  that does not fit (every phone), the squares keep 32 and the mark gives way, smaller at its aspect ratio. */
export function barSizesAt(width: number, cap: number = BAR_CAP): { square: number; gap: number; logoWidth: number; logoHeight: number } {
  const gap = BAR_GAP;
  const inside = Math.min(cap, width - 2 * marginAt(width)) - 2 * PADDING;
  const natural = (square: number) => LOGO_ASPECT * (2 * square + gap);
  const fits = (square: number) => natural(square) + BAR_COLUMNS * square + BAR_COLUMNS * gap <= inside + 1e-9;
  let square = SMALLEST_SQUARE;
  while (fits(square + 1)) square += 1;
  const logoWidth = Math.max(0, Math.min(inside - BAR_COLUMNS * square - BAR_COLUMNS * gap, natural(square)));
  return { square, gap, logoWidth, logoHeight: logoWidth / LOGO_ASPECT };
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
  /** The line at the bottom of the map: "Place here", the first visit's hint. */
  line: HTMLElement;
  /** The strip directly under the bar: the status notices and the suggested action (81). */
  strip: Strip;
}

const svg = (body: string) => iconSvg(body);
const PLUS = svg(`<path d="M9 3v12M3 9h12" stroke="currentColor" stroke-width="1.6" fill="none"/>`);
const MINUS = svg(`<path d="M3 9h12" stroke="currentColor" stroke-width="1.6" fill="none"/>`);
const HOME = svg(`<path d="M2.5 8.5 9 3l6.5 5.5M4.5 7.5V15h3.5v-4h2v4h3.5V7.5" stroke="currentColor" stroke-width="1.5" fill="none" stroke-linejoin="round" stroke-linecap="round"/>`);
/** Three lines: the hamburger. */
const MENU = svg(`<path d="M2 4.5h14M2 9h14M2 13.5h14" stroke="currentColor" stroke-width="1.6" fill="none"/>`);
/** City Edit's CITY-over-EDIT tile mark, sphericalharmonics.org's own file (Eric, 2026-11-24: "use the correct CITY EDIT logo, the
 *  one shown on sphericalharmonics.org. Take the exact asset from the main site rather than redrawing it"): copied verbatim from
 *  actogon/sphericalharmonics assets/logos/city-edit-2line.svg (made by its make_city_edit_2line.py: tiles as strokes, Red Hat
 *  Mono Bold letters as outlines centred in each tile, all currentColor). Shapes, no font, so the letters sit in the middle of
 *  their tiles on every device (11/22: text hung at the top of its box on an iPad). Inlined, so it takes the bar's ink. */
export const CITY_EDIT: string = CITY_EDIT_SVG;
/** The SHA-256 of the site's file this is a copy of: the test holds the copy to it. */
export const SITE_LOGO_SHA256 = "13e6ad84682048e32346f5d9c6d55ec14987558ebe82b2124e1a2e8c268b14e7";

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
export function keepOneBar(toolbar: HTMLElement, hooks: Pick<ChromeHooks, "zoom">, has: { several: boolean } = { several: true }): OneBar {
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
  const setSizes = () => {
    const sizes = barSizesAt(window.innerWidth, barCapNow());
    toolbar.style.setProperty("--bar-gap", `${sizes.gap}px`);
    toolbar.style.setProperty("--bar-square", `${sizes.square}px`);
    // the bar's square is the size of every button on the page (the map's, the window's, the pop-up's, voice mode's):
    // the page's root carries it, so a button anywhere reads the one value (90's token block holds 32 px until this runs)
    document.documentElement.style.setProperty("--bar-square", `${sizes.square}px`);
    toolbar.style.setProperty("--bar-logo-w", `${sizes.logoWidth}px`);
    toolbar.style.setProperty("--bar-logo-h", `${sizes.logoHeight}px`);
    const drawn = markDrawnAt(sizes.logoHeight);
    toolbar.style.setProperty("--bar-mark-w", `${drawn.width}px`);
    toolbar.style.setProperty("--bar-mark-h", `${drawn.height}px`);
    toolbar.style.setProperty("--bar-mark-bleed", `${drawn.bleed}px`);
    toolbar.dataset.addWord = String(addShowsItsWord(2 * sizes.square + sizes.gap));
    cityEdit.className = "bar-control city-edit";
    if (cityEdit.parentElement !== toolbar) toolbar.prepend(cityEdit);
  };
  window.addEventListener("resize", setSizes);
  watchTheLayout(setSizes);   // the pointer changed, or the width crossed where the finger's bar fits (63): the squares follow
  setSizes();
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
    else if (present.length) { if (present[0]!.previousElementSibling !== el || el.parentElement !== section) present[0]!.before(el); }
    else if (el.parentElement !== section) section.append(el); // an empty section with no label (the menu's first pair): the row is its first child
  };
  const standAll = (): void => { for (const el of [...rows.children]) if (el instanceof HTMLElement && !el.dataset.section) stand(el); };
  new MutationObserver(standAll).observe(rows, { childList: true });
  standAll();

  // ── the cluster on the map, and the line at its foot ──
  const cluster = Object.assign(document.createElement("div"), { id: "map-cluster" });
  cluster.setAttribute("role", "group");
  cluster.setAttribute("aria-label", "The map");
  cluster.innerHTML = mapButtonHtml({ id: "zoom-in", label: "Zoom in", icon: PLUS, data: { zoom: "in" } })
    + mapButtonHtml({ id: "zoom-out", label: "Zoom out", icon: MINUS, data: { zoom: "out" } })
    + mapButtonHtml({ id: "zoom-home", label: "Home view", icon: HOME, data: { zoom: "home" } });
  cluster.querySelectorAll<HTMLButtonElement>("button[data-zoom]").forEach((b) => b.addEventListener("click", () => hooks.zoom(b.dataset.zoom as "in" | "out" | "home")));
  const line = Object.assign(document.createElement("div"), { id: "map-line" });
  document.body.append(line, cluster);

  const voiceSlot = Object.assign(document.createElement("span"), { className: "voice-slot", id: "voice-slot" });
  const accountSlot = document.getElementById("account-bar-slot") ?? Object.assign(document.createElement("span"), { id: "account-bar-slot" });
  const bar: OneBar = {
    place(slot, el) {
      el.dataset.slot = slot;
      // Row 1: logo (across both rows), Menu, Back, Forward, Undo, Redo and the person. Row 2: grab and pointer (a
      // pair), the microphone, the eye, Add. The CSS grid (90) puts each in its cell; here is the DOM order (the keyboard's).
      if ((ROW_TWO as readonly string[]).includes(slot)) {
        // row 2 in its order (grab, pointer, microphone, eye, Add), after the person, whatever order the steps arrive in
        const earlier = ROW_TWO.slice(0, ROW_TWO.indexOf(slot as (typeof ROW_TWO)[number])).map((n) => toolbar.querySelector<HTMLElement>(`:scope > [data-slot="${n}"]`)).filter((e): e is HTMLElement => !!e && e !== el);
        (earlier[earlier.length - 1] ?? accountSlot).after(el);
      }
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
  bar.place("account", accountSlot);
  bar.place("mic", voiceSlot);
  // all eleven controls, so the bar is drawn once, in its final state (Select several's pointer only where the area has it)
  const required = ["city-edit", "layers-button", "panel-back", "panel-forward", "undo-action", "redo-action", "tool-add", "bar-account-button", "tool-select", ...(has.several ? ["dock-select-several"] : []), "voice-mic", "eye-button"];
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
