// The one panel (panel+phases, 2026-11-19; contract section 8). The windows of before (the drawing's
// card, the top list's popover) are views of one panel: a proposal, a joint (two or more proposals selected together),
// the top proposals, Mine (what I voted for, and my phase), and with the one bar the menu (the hamburger's
// rows; Eric, 2026-11-20: "More is itself a side panel"). The × of every view is Back: it reveals the view that was
// there before, and with none before it the panel closes (a blank map is a state too). On a desk it is 380 px at the right under
// the toolbar; on a phone it is a bottom panel with two detents, peek (the title and the vote row, the map usable) and
// open (60 % of the height), dragged by its handle.
//
// Every change of view is an entry of the browser's own history, carrying its index and the view in `history.state`
// (`{ x12: { idx, view } }`) and its address (`?p=`, `?j=`, `?panel=top|mine|menu`, `&phase=`), so the panel's ‹ and
// ›, the browser's Back and a phone's back gesture are one stack, as `?p=` was alone before. ‹ › are history.back() and
// history.forward(); the panel knows whether forward exists from the highest index it pushed. The camera's own `?view=`
// is never touched.
//
// Pure and tested here: the address of each view (`addressOf`, `viewOfAddress`), the stack (`PanelStack`, over any
// history), the detents and what the panel covers of the map. The DOM (`mountPanel`) sits on the rail (#rail), which
// is the panel's element: it keeps the place, the sheet height the map's controls stand over, and the cards inside it.

import { paneHeadHtml } from "@show-the-ground/78-build-a-pane";

export type PanelView =
  | { kind: "proposal"; id: string }
  | { kind: "joint"; ids: string[] }
  | { kind: "top"; phase: number | null }
  | { kind: "mine" }
  /** A signed-out visitor's account action; it is a panel view so its head has the same ×. */
  | { kind: "sign-in" }
  /** A signed-in visitor's name, Mine shortcut, account actions and (where allowed) Admin. */
  | { kind: "account" }
  /** The hamburger's rows (the one bar; Eric, 2026-11-20: "More is itself a side panel"). */
  | { kind: "menu" }
  /** The plates of before, as views of the window (Eric, 2026-11-21: every pane the same): the map's sources, how to
   *  move the view, and the admin's switch and debug lines. */
  | { kind: "about" } | { kind: "help" } | { kind: "admin" };
export type ViewKind = PanelView["kind"];

export interface Panel {
  /** Show a view; `push` (default true) adds a history entry, false replaces the current one. null closes the panel. */
  open(view: PanelView | null, how?: { push?: boolean }): void;
  current(): PanelView | null;
  back(): void; forward(): void; canBack(): boolean; canForward(): boolean;
  /** The ×: Back to the view that was there before; with none before it, the panel closes (a blank map is a state too). */
  dismiss(): void;
  /** Phone: "peek" or "open"; desk: always "open". */
  detent(): "peek" | "open";
  /** What the panel covers of the map, in CSS px (desk: at its side; phone: bottom at the current detent). */
  inset(): { left: number; right: number; bottom: number };
  /** The side of a desk's map the panel stands at: the left under Exit 12N's one bar, else the right. */
  readonly side: "left" | "right";
  on(listener: (view: PanelView | null, cause: "open" | "pop") => void): () => void;
}

export const PANEL_PARAMS = ["p", "j", "panel", "phase"] as const;

export function sameView(a: PanelView | null, b: PanelView | null): boolean {
  if (!a || !b) return a === b;
  if (a.kind !== b.kind) return false;
  if (a.kind === "proposal") return a.id === (b as typeof a).id;
  if (a.kind === "joint") { const o = b as typeof a; return a.ids.length === o.ids.length && a.ids.every((id, i) => id === o.ids[i]); }
  if (a.kind === "top") return a.phase === (b as typeof a).phase;
  return true;
}

/** The page's address for a view: its own parameters set, every other (the camera's `?view=`, the name) left as it is.
 *  A here-today thing (no link of its own) and a closed panel carry none. */
export function addressOf(view: PanelView | null, href: string, linkOf: (id: string) => string | null): string {
  const url = new URL(href);
  for (const k of PANEL_PARAMS) url.searchParams.delete(k);
  if (view?.kind === "proposal") { const l = linkOf(view.id); if (l) url.searchParams.set("p", l); }
  else if (view?.kind === "joint") { const ls = view.ids.map(linkOf); if (ls.every((l): l is string => !!l)) url.searchParams.set("j", ls.join(".")); }
  else if (view?.kind === "top") { url.searchParams.set("panel", "top"); if (view.phase !== null) url.searchParams.set("phase", String(view.phase)); }
  else if (view) url.searchParams.set("panel", view.kind);
  return url.toString();
}

/** The view an address names, or null. `idOf` turns a link's value into a proposal id (null for one not known). */
export function viewOfAddress(search: string, idOf: (link: string) => string | null): PanelView | null {
  const q = new URLSearchParams(search);
  const j = q.get("j");
  if (j) {
    const ids = j.split(".").map(idOf).filter((id): id is string => !!id);
    return ids.length >= 2 ? { kind: "joint", ids } : null;
  }
  const p = q.get("p");
  if (p) { const id = idOf(p); return id ? { kind: "proposal", id } : null; }
  const panel = q.get("panel");
  if (panel === "top") { const n = Number(q.get("phase")); return { kind: "top", phase: q.has("phase") && Number.isInteger(n) && n >= 0 ? n : null }; }
  if (panel === "mine" || panel === "menu" || panel === "sign-in" || panel === "account" || panel === "about" || panel === "help" || panel === "admin") return { kind: panel };
  return null;
}

/** What `history` offers the stack (the browser's, or a fake). */
export interface HistoryLike {
  readonly state: unknown;
  pushState(state: unknown, title: string, url?: string): void;
  replaceState(state: unknown, title: string, url?: string): void;
  back(): void; forward(): void;
}
interface Kept { x12: { idx: number; view: PanelView | null } }
const keptOf = (state: unknown): Kept["x12"] | null => {
  const k = (state as Kept | null)?.x12;
  return k && typeof k.idx === "number" ? k : null;
};

type Listener = (view: PanelView | null, cause: "open" | "pop") => void;

/** The panel's views as entries of the session history: an index and a view on each, so Back, Forward and the panel's
 *  ‹ › are one stack. `pop()` is for the page's popstate. */
export class PanelStack {
  private idx = 0;
  private max = 0;
  private view: PanelView | null = null;
  private readonly listeners: Listener[] = [];
  constructor(private readonly hist: HistoryLike, private readonly where: { href(): string; linkOf(id: string): string | null; idOf(link: string): string | null }) {}

  current(): PanelView | null { return this.view; }
  canBack(): boolean { return this.idx > 0; }
  canForward(): boolean { return this.idx < this.max; }
  index(): number { return this.idx; }
  on(l: Listener): () => void { this.listeners.push(l); return () => { const i = this.listeners.indexOf(l); if (i >= 0) this.listeners.splice(i, 1); }; }
  private emit(cause: "open" | "pop"): void { for (const l of [...this.listeners]) l(this.view, cause); }

  /** On start-up: the page's own entry takes an index (a reload keeps the one it had), and the view it holds, or the
   *  address names, is current. Does not emit: the caller reads the answer. */
  start(): PanelView | null {
    const kept = keptOf(this.hist.state);
    if (kept) { this.idx = kept.idx; this.max = kept.idx; this.view = kept.view; return this.view; }
    this.idx = 0; this.max = 0;
    this.view = viewOfAddress(new URL(this.where.href()).search, this.where.idOf);
    this.hist.replaceState({ x12: { idx: 0, view: this.view } } satisfies Kept, "");
    return this.view;
  }

  open(view: PanelView | null, how: { push?: boolean } = {}): void {
    if (sameView(view, this.view)) return;
    const url = addressOf(view, this.where.href(), this.where.linkOf);
    if (how.push === false) { this.hist.replaceState({ x12: { idx: this.idx, view } } satisfies Kept, "", url); }
    else { this.idx += 1; this.max = this.idx; this.hist.pushState({ x12: { idx: this.idx, view } } satisfies Kept, "", url); }
    this.view = view;
    this.emit("open");
  }
  /** The current view's address again (a rename changed its slug), in place: no new entry. */
  resync(): void {
    const url = addressOf(this.view, this.where.href(), this.where.linkOf);
    if (url !== this.where.href()) this.hist.replaceState({ x12: { idx: this.idx, view: this.view } } satisfies Kept, "", url);
  }
  back(): void { this.hist.back(); }
  forward(): void { this.hist.forward(); }
  /** The ×, the same for every view (Eric, 2026-11-20: "clicking X is the same as back; it reveals the panel that was
   *  there before, until there was no panel before; blank state is also a valid state"): a step back when an entry came
   *  before this one, else the panel closes, the blank map an entry of its own. */
  dismiss(): void { if (this.canBack()) this.back(); else this.open(null); }

  /** The browser moved (popstate): the entry it landed on says where the stack is and what to show. */
  pop(): void {
    const kept = keptOf(this.hist.state);
    if (kept) { this.idx = kept.idx; this.max = Math.max(this.max, kept.idx); this.view = kept.view; }
    else { this.idx = 0; this.view = viewOfAddress(new URL(this.where.href()).search, this.where.idOf); }
    this.emit("pop");
  }
}

// ── the phone's detents ──────────────────────────────────────────────────────────────────────
export type Detent = "peek" | "open";
/** Where a view lands on a phone: what is one thing (a proposal, a joint) peeks, so the map stays usable; the lists
 *  open. A desk's panel is always open. */
export function defaultDetent(view: PanelView | null, phone: boolean): Detent {
  if (!phone || !view) return "open";
  // (the sign-in view opens by itself on a signed-out load: in peek it is its title and its one button)
  return view.kind === "proposal" || view.kind === "joint" || view.kind === "sign-in" ? "peek" : "open";
}
/** Where a handle ends up after a drag of `dy` px (negative: up) at `velocity` px/ms, or a tap: a flick decides, a tap
 *  toggles, else a drag of a tenth of the screen's height moves it. */
export function detentAfterDrag(from: Detent, dy: number, viewH: number, velocity: number, tap = false): Detent {
  if (tap) return from === "peek" ? "open" : "peek";
  if (Math.abs(velocity) > 0.5) return velocity < 0 ? "open" : "peek";
  if (Math.abs(dy) >= 0.1 * viewH) return dy < 0 ? "open" : "peek";
  return from;
}
/** What the panel covers of the map, in CSS px. */
export function insetOf(o: { phone: boolean; shown: boolean; side?: "left" | "right"; detent: Detent; panelWidth: number; panelHeight: number; viewHeight: number; peekHeight: number }): { left: number; right: number; bottom: number } {
  if (!o.shown) return { left: 0, right: 0, bottom: 0 };
  if (o.phone) return { left: 0, right: 0, bottom: Math.round(Math.min(o.panelHeight, o.viewHeight)) };
  const w = Math.round(o.panelWidth);
  return o.side === "left" ? { left: w, right: 0, bottom: 0 } : { left: 0, right: w, bottom: 0 };
}

/** The panel's title for a view (a proposal's is its name, which the caller knows). */
export function panelTitle(view: PanelView | null, name: string | null): string {
  if (!view) return "";
  if (view.kind === "top") return "Top proposals";
  if (view.kind === "mine") return "Mine";
  if (view.kind === "menu") return "Menu";
  if (view.kind === "sign-in") return "Sign in";
  if (view.kind === "account") return "Account";
  if (view.kind === "about") return "About this map";
  if (view.kind === "help") return "How to move the view";
  if (view.kind === "admin") return "Admin";
  if (view.kind === "joint") return `${view.ids.length} selected`;
  return name ?? "Proposal";
}

// ── the DOM ────────────────────────────────────────────────────────────────────────────────────
export interface PanelShell {
  panel: Panel;
  stack: PanelStack;
  /** The always-reserved suggestion slot, above the current panel view. */
  suggestions: HTMLElement;
  /** Each view's container in the panel's body; a card another step owns is moved into it (`adopt`). */
  hosts: Record<ViewKind, HTMLElement>;
  adopt(kind: ViewKind, element: HTMLElement): void;
  /** The head's slot for a step's own buttons (Select several). */
  actions: HTMLElement;
  /** Re-read the title and the arrows (a proposal was renamed; a view's history changed). */
  refresh(): void;
  /** After the stack's start: land the view it holds (the detent, the visible container). */
  begin(): void;
  setDetent(d: Detent): void;
}
export interface MountOptions {
  stack: PanelStack;
  /** A phone: the panel is a bottom sheet with detents. */
  phone(): boolean;
  /** A proposal's name for the title (null: not known). */
  nameOf(id: string): string | null;
  /** Exit 12N's bar owns history controls; other areas keep them in the panel head. */
  bar?: { place(slot: "back" | "forward", el: HTMLElement): void };
  /** The place's name, the window's heading, on the title's line ("EXIT 12N"); none: not drawn. */
  place?: string | null;
}
/** A chevron as an icon, not a text glyph: the one bar's squares set font-size: 0, which hid the old ‹ ›. Stroke 1.6 in an
 *  18 px box, like the bar's other icons; the arrow's `:disabled` dimming stays the CSS's. */
const chevron = (d: string) => `<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="${d}" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
/** The window's head: a phone's handle; Back and Forward (the bar takes the two away where there is one, since history
 *  holds views that were closed too); then the panes' one header (78): the view's title, the place's name on its line,
 *  a slot for a step's small button, and the close, an X at the far end. */
export function panelHeadHtml(place: string | null): string {
  return `<div class="panel-grabber"><button type="button" id="panel-handle" class="panel-handle" aria-label="Resize the panel" aria-expanded="false"></button></div>`
    + `<div class="panel-nav"><button type="button" id="panel-back" class="panel-arrow" title="Back" aria-label="Back">${chevron("M11 4 6 9l5 5")}</button><button type="button" id="panel-forward" class="panel-arrow" title="Forward" aria-label="Forward">${chevron("M7 4l5 5-5 5")}</button></div>`
    + paneHeadHtml({ title: "", place, ids: { title: "panel-title", place: "panel-place", slot: "panel-actions", close: "panel-close" }, closeLabel: "Close the panel" });
}
const KINDS: ViewKind[] = ["proposal", "joint", "top", "mine", "menu", "sign-in", "account", "about", "help", "admin"];

/** Make the rail the panel: a head (‹ ›, the title, a slot, ×; on a phone a handle), one container per view, and the
 *  detents. The rail stays `#rail`, so the map's controls that stand over its height keep doing so. */
export function mountPanel(rail: HTMLElement, o: MountOptions): PanelShell {
  rail.classList.add("panel");
  rail.dataset.panel = "on";
  rail.setAttribute("role", "complementary");
  rail.setAttribute("aria-label", "Panel");
  const head = Object.assign(document.createElement("div"), { className: "panel-head", id: "panel-head", innerHTML: panelHeadHtml(o.place ?? null) });
  const suggestions = Object.assign(document.createElement("section"), { className: "suggest-slot", id: "suggest-slot", "aria-label": "Suggested action" });
  const body = Object.assign(document.createElement("div"), { className: "panel-body", id: "panel-body" });
  const hosts = {} as Record<ViewKind, HTMLElement>;
  for (const k of KINDS) {
    const s = Object.assign(document.createElement("section"), { id: `panel-${k}`, className: "panel-view" });
    s.dataset.view = k; s.hidden = true;
    hosts[k] = s; body.appendChild(s);
  }
  rail.prepend(body); rail.prepend(suggestions); rail.prepend(head);
  const $ = <T extends HTMLElement>(id: string) => head.querySelector<T>(`#${id}`)!;
  const back = $<HTMLButtonElement>("panel-back"), fwd = $<HTMLButtonElement>("panel-forward"), title = $("panel-title"), handle = $<HTMLButtonElement>("panel-handle"), close = $<HTMLButtonElement>("panel-close");
  if (o.bar) {
    o.bar.place("back", back);
    o.bar.place("forward", fwd);
    head.querySelector(".panel-nav")?.remove();
  }
  let detent: Detent = "open", userDetent: Detent | null = null;
  const stack = o.stack;
  const listeners: ((v: PanelView | null, c: "open" | "pop") => void)[] = [];

  const side: "left" | "right" = o.bar ? "left" : "right";
  const inset = (): { left: number; right: number; bottom: number } => {
    const r = rail.getBoundingClientRect();
    // at the left, what is covered runs from the map's edge to the window's far edge (its margin with it)
    return insetOf({ phone: o.phone(), side, shown: !rail.hidden && r.width > 0 && !!stack.current(), detent, panelWidth: side === "left" ? r.right : r.width, panelHeight: r.height, viewHeight: window.innerHeight, peekHeight: 0 });
  };
  let lastInset = "";
  const publishInset = () => {
    const i = inset(), key = `${i.left}/${i.right}/${i.bottom}`;
    if (key === lastInset) return;
    lastInset = key;
    const root = document.documentElement.style;
    root.setProperty("--panel-inset-left", `${i.left}px`);
    root.setProperty("--panel-inset-right", `${i.right}px`);
    root.setProperty("--panel-inset-bottom", `${i.bottom}px`);
  };
  new ResizeObserver(publishInset).observe(rail);

  const paint = () => {
    const view = stack.current();
    rail.dataset.view = view?.kind ?? "closed";
    rail.dataset.detent = o.phone() ? detent : "open";
    handle.setAttribute("aria-expanded", String(detent === "open"));
    for (const k of KINDS) hosts[k].hidden = view?.kind !== k;
    title.textContent = panelTitle(view, view?.kind === "proposal" ? o.nameOf(view.id) : null);
    back.disabled = !stack.canBack(); fwd.disabled = !stack.canForward();
    publishInset();
  };
  let lastKind: ViewKind | null = null;
  stack.on((view, cause) => {
    // a view of another kind lands where its kind lands; the same kind keeps the detent the hand chose
    const kind = view?.kind ?? null;
    if (kind !== lastKind) userDetent = null;
    lastKind = kind;
    if (view) detent = userDetent ?? defaultDetent(view, o.phone());
    if (!view) rail.dataset.closed = "1"; else delete rail.dataset.closed;
    paint();
    body.scrollTop = 0; // a view starts at its top: the views share one scrolling body, and the last one's place is not this one's
    for (const l of [...listeners]) l(view, cause);
  });

  back.addEventListener("click", () => stack.back());
  fwd.addEventListener("click", () => stack.forward());
  close.addEventListener("click", () => stack.dismiss()); // × is Back, for every view

  // the handle: a tap toggles the detents, a drag follows the finger and settles on the nearer
  const phoneDetent = (d: Detent) => { detent = d; userDetent = d; paint(); };
  let drag: { y: number; t: number; from: Detent; moved: boolean } | null = null;
  handle.addEventListener("pointerdown", (e) => { drag = { y: e.clientY, t: e.timeStamp, from: detent, moved: false }; try { handle.setPointerCapture(e.pointerId); } catch { /* a synthetic pointer */ } });
  handle.addEventListener("pointermove", (e) => { if (drag && Math.abs(e.clientY - drag.y) > 6) drag.moved = true; });
  const release = (e: PointerEvent) => {
    const d = drag; drag = null;
    if (!d) return;
    const dy = e.clientY - d.y, ms = Math.max(1, e.timeStamp - d.t);
    phoneDetent(detentAfterDrag(d.from, dy, window.innerHeight, dy / ms, !d.moved));
  };
  handle.addEventListener("pointerup", release);
  handle.addEventListener("pointercancel", () => { drag = null; });
  handle.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); phoneDetent(detent === "peek" ? "open" : "peek"); } });
  window.matchMedia("(max-width: 900px)").addEventListener("change", () => { userDetent = null; detent = defaultDetent(stack.current(), o.phone()); paint(); });

  const panel: Panel = {
    open: (v, how) => stack.open(v, how),
    current: () => stack.current(),
    back: () => stack.back(), forward: () => stack.forward(), dismiss: () => stack.dismiss(),
    canBack: () => stack.canBack(), canForward: () => stack.canForward(),
    detent: () => (o.phone() ? detent : "open"),
    inset, side,
    on(l) { listeners.push(l); return () => { const i = listeners.indexOf(l); if (i >= 0) listeners.splice(i, 1); }; },
  };
  paint();
  return {
    panel, stack, suggestions, hosts,
    adopt(kind, element) { if (element.parentElement !== hosts[kind]) hosts[kind].appendChild(element); element.hidden = false; },
    actions: $("panel-actions"),
    refresh: paint,
    begin() { detent = defaultDetent(stack.current(), o.phone()); lastKind = stack.current()?.kind ?? null; if (!stack.current()) rail.dataset.closed = "1"; else delete rail.dataset.closed; paint(); },
    setDetent: phoneDetent,
  };
}
