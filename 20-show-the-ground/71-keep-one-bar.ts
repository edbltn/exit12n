// The one bar (Eric, 2026-11-20: "the controls are scattered across the screen and come in different sizes"). Where the
// area has it (`FEATURES.oneBar`: Exit 12N; Riverside keeps the bar and the dock it had), every control is in the top
// bar, in one order: the name with the hamburger beside it (Morwenna: "so people notice it"), then make (Add, Select,
// Undo and Redo), see (Top proposals, the switch "Show existing objects"), and at the right end speak (the microphone)
// and the account (Admin, for the admin alone; Sign in with Google, or the name and Log out). The bottom dock is gone.
// On the map stays one cluster, bottom right, clear of the panel: zoom in, zoom out, Home, Show where I am (a phone:
// Home and Show where I am, since a pinch zooms), and one line at the bottom for "Put it where I'm standing" and the
// first visit's hint.
//
// The bar is one row at every width. It measures itself (`fitTheBar`) and moves what does not fit into the hamburger,
// last first: the account, Admin, the switch, Select, Undo and Redo, Top proposals. Add and the microphone always stay.
// A control keeps its id wherever it is; in the hamburger it is a row, with its words. One style for all of them, bar
// and cluster alike (90-style-the-page.css, "the one bar"): 44 px high, 18 px icons, 8 px apart, 4 px corners.
import type { ChromeHooks } from "./70-lay-out-the-chrome";

/** The bar's places, left to right. */
export const BAR_ORDER = ["add", "select", "history", "top", "existing", "mic", "admin", "account"] as const;
export type BarSlot = (typeof BAR_ORDER)[number];
/** What never leaves the bar. */
export const BAR_PINNED: ReadonlySet<BarSlot> = new Set<BarSlot>(["add", "mic"]);
/** What leaves the bar for the hamburger when it is too narrow, first to last. */
export const SPILL_ORDER: readonly BarSlot[] = ["account", "admin", "existing", "select", "history", "top"];
/** Px between two controls. */
export const BAR_GAP = 8;
/** The first place of the bar's right end. */
const RIGHT_FROM = BAR_ORDER.indexOf("mic");

/** Which controls stay in the bar and which go to the hamburger. `widths`: each control that is there, px wide; `room`:
 *  the bar's width left after the name and the hamburger; every control takes its width and one gap. */
export function fitTheBar(widths: Partial<Record<BarSlot, number>>, room: number, gap = BAR_GAP): { bar: BarSlot[]; menu: BarSlot[] } {
  const there = BAR_ORDER.filter((s) => widths[s] !== undefined);
  const out = new Set<BarSlot>();
  let need = there.reduce((n, s) => n + widths[s]! + gap, 0);
  for (const s of SPILL_ORDER) {
    if (need <= room) break;
    if (widths[s] === undefined) continue;
    out.add(s);
    need -= widths[s]! + gap;
  }
  return { bar: there.filter((s) => !out.has(s)), menu: there.filter((s) => out.has(s)) };
}

/** A control's place among the hamburger's rows: before the menu's own (Mine is 0), in the bar's order. */
export function menuOrderOf(slot: BarSlot): number {
  return BAR_ORDER.indexOf(slot) - BAR_ORDER.length;
}

export interface OneBar {
  /** Put a control (or a span holding one a step renders) at its place; it moves to the hamburger and back by itself. */
  place(slot: BarSlot, el: HTMLElement): void;
  /** A span at a place, for a step that renders its control into it. */
  slot(slot: BarSlot, id: string, className?: string): HTMLElement;
  /** Measure again: a control's words changed, or one came or went. */
  refit(): void;
  /** Where a control is now (null: not placed). */
  where(slot: BarSlot): "bar" | "menu" | null;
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

/** Make index.html's toolbar the one bar. The hamburger (`#layers-button`, its old id) goes beside the name; the
 *  microphone's slot (`#voice-slot`) is placed, and what it says (`#voice-says`) is the row under the bar, as before. */
export function keepOneBar(toolbar: HTMLElement, hooks: Pick<ChromeHooks, "zoom">): OneBar {
  document.body.dataset.oneBar = "on";
  toolbar.classList.add("one-bar");
  const logo = toolbar.querySelector<HTMLElement>(".logo")!;
  const more = document.getElementById("layers-button")!;
  more.innerHTML = MENU;
  more.setAttribute("aria-label", "More");
  more.title = "More";
  logo.after(more);
  const spacer = Object.assign(document.createElement("span"), { className: "bar-spacer", id: "bar-spacer" });
  toolbar.append(spacer);
  if (!document.getElementById("voice-says")) toolbar.after(Object.assign(document.createElement("div"), { id: "voice-says" }));
  document.getElementById("dock")?.remove(); // the dock is gone: its controls are in the bar and the cluster
  document.getElementById("zoom")?.remove();

  const rows = document.getElementById("more-actions") ?? document.getElementById("layers")!;
  const placed = new Map<BarSlot, { el: HTMLElement; where: "bar" | "menu" }>();
  /** Each control's width while it was last in the bar. */
  const widths = new Map<BarSlot, number>();

  /** The bar's children in their order: the name, the hamburger, the left controls, the spacer, the live dot, the right ones. */
  const arrange = (): void => {
    let prev: Element = more;
    const step = (el: HTMLElement) => { if (prev.nextElementSibling !== el) prev.after(el); prev = el; };
    BAR_ORDER.forEach((s, i) => { const p = placed.get(s); if (i < RIGHT_FROM && p?.where === "bar") step(p.el); });
    step(spacer);
    const live = toolbar.querySelector<HTMLElement>(":scope > #live");
    if (live) step(live);
    BAR_ORDER.forEach((s, i) => { const p = placed.get(s); if (i >= RIGHT_FROM && p?.where === "bar") step(p.el); });
  };
  const put = (slot: BarSlot, where: "bar" | "menu"): void => {
    const p = placed.get(slot)!;
    p.where = where;
    p.el.dataset.bar = where;
    if (where === "menu") { p.el.style.order = String(menuOrderOf(slot)); if (p.el.parentElement !== rows) rows.appendChild(p.el); }
    else p.el.style.order = "";
  };

  let fitting = false;
  const px = (v: string) => parseFloat(v) || 0;
  function refit(): void {
    if (fitting) return;
    fitting = true;
    try {
      // a control that came back is measured where it stands, and the bar is fitted once more: three passes settle it
      for (let pass = 0; pass < 3; pass++) {
        arrange();
        for (const [slot, p] of placed) if (p.where === "bar") widths.set(slot, p.el.getBoundingClientRect().width);
        const s = getComputedStyle(toolbar);
        const live = toolbar.querySelector<HTMLElement>(":scope > #live");
        const liveW = live && !live.hidden ? live.getBoundingClientRect().width + BAR_GAP : 0;
        const room = toolbar.clientWidth - px(s.paddingLeft) - px(s.paddingRight) - logo.getBoundingClientRect().width - BAR_GAP - more.getBoundingClientRect().width - BAR_GAP - liveW;
        // a control with no width is not showing (an empty slot): it stays where it is and takes no room
        const shown: Partial<Record<BarSlot, number>> = {};
        for (const [slot] of placed) { const w = widths.get(slot) ?? 0; if (w > 0) shown[slot] = Math.ceil(w); }
        const plan = fitTheBar(shown, Math.floor(room));
        let moved = false;
        for (const slot of plan.menu) if (placed.get(slot)!.where !== "menu") { put(slot, "menu"); moved = true; }
        for (const slot of plan.bar) if (placed.get(slot)!.where !== "bar") { put(slot, "bar"); moved = true; }
        if (!moved) break;
      }
      arrange();
    } finally { fitting = false; }
  }
  // the panel and the popovers hang 8 px under the bar, however tall it is
  const top = () => document.documentElement.style.setProperty("--windows-top", `${Math.round(toolbar.getBoundingClientRect().bottom + BAR_GAP)}px`);
  new ResizeObserver(() => { top(); refit(); }).observe(toolbar);
  window.addEventListener("resize", () => { top(); refit(); });
  void document.fonts?.ready.then(refit);
  top();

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

  const bar: OneBar = {
    place(slot, el) {
      el.dataset.slot = slot;
      placed.set(slot, { el, where: "bar" });
      el.dataset.bar = "bar";
      widths.delete(slot);
      refit();
    },
    slot(slot, id, className = "") {
      const el = Object.assign(document.createElement("span"), { id, className: `bar-slot ${className}`.trim() });
      bar.place(slot, el);
      return el;
    },
    refit,
    where: (slot) => placed.get(slot)?.where ?? null,
    cluster, line,
  };
  bar.slot("mic", "voice-slot", "voice-slot");
  return bar;
}
