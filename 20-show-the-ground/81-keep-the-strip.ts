// The strip under the bar (Eric, 2026-11-21: "the info panes (Connecting, signed in, etc.) should appear directly below
// the menu always, and pop the pane down. also so should tool tips suggesting actions"). One strip, as wide as the bar and
// in the bar's plate, directly under it: the status notices (each one line, the newest first, gone when their condition
// ends), then at most one suggested action (30/68 draws it in the slot this strip holds). The window starts under it:
// when the strip grows or empties, the window moves down or up with it, so nothing overlaps; the map is under the chrome
// and does not move. Pure but for `mountTheStrip`, which owns the one `--windows-top` of the one bar (71 mounts it).

/** Px between the bar (or the strip) and the window under it. */
export const STRIP_GAP = 8;

/** What the strip knows of a row it holds: what it said when it last changed, and in which order it came. */
export interface Stamp { text: string; since: number; seq: number }
/** A row as it is now: whether it is up, and what it says. */
export interface RowNow { key: string; shown: boolean; text: string }

/** The rows' stamps, kept up to date: a row that comes up, or says something new, is stamped now (and goes above the
 *  rest); one that says the same keeps its place; one that goes is let go, and is stamped again when it comes back. */
export function stampRows(prev: ReadonlyMap<string, Stamp>, rows: readonly RowNow[], now: number): Map<string, Stamp> {
  const next = new Map<string, Stamp>();
  let seq = Math.max(0, ...[...prev.values()].map((s) => s.seq));
  for (const r of rows) {
    if (!r.shown) continue;
    const was = prev.get(r.key);
    next.set(r.key, was && was.text === r.text ? was : { text: r.text, since: now, seq: ++seq });
  }
  return next;
}

/** The keys of the rows that are up, the newest first. */
export function newestFirst(stamps: ReadonlyMap<string, Stamp>): string[] {
  return [...stamps.entries()].sort((a, b) => b[1].since - a[1].since || b[1].seq - a[1].seq).map(([key]) => key);
}

/** Whether the strip is there: while a notice or a suggestion is. */
export function stripShows(c: { notices: number; suggestion: boolean }): boolean {
  return c.notices > 0 || c.suggestion;
}

/** Where the window starts (px from the top of the page): a gap under the bar, or under the strip where it is there and
 *  lower. An empty strip is not there (its box has no height at the bar's foot). */
export function windowsTopOf(barBottom: number, stripBottom: number | null): number {
  return Math.max(barBottom, stripBottom ?? 0) + STRIP_GAP;
}

/** How long an action notice stays (ms): about 6 s, 10 s if it carries a button; none for a line that is a state (busy, an
 *  error) or has no words. */
export function noticeLifeMs(s: { level: "info" | "busy" | "error"; text: string; action?: unknown }): number | null {
  if (s.level !== "info" || !s.text) return null;
  return s.action ? 10_000 : 6000;
}
/** After `ms`, call `expire`, unless `held()` (the pointer or focus is in the notice): then look again every 2 s. Returns cancel. */
export function expireAfter(ms: number, held: () => boolean, expire: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const look = (): void => { timer = null; if (held()) timer = setTimeout(look, 2000); else expire(); };
  timer = setTimeout(look, ms);
  return () => { if (timer) clearTimeout(timer); timer = null; };
}

/** Call `then` once the press under way is over: after its click, or shortly after a drag or a scroll ends without one. What
 *  comes up at the pointer's way down moves what is under it, and the press then lands on nothing. */
export function afterThePress(then: () => void, page: EventTarget = document): void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stop = (): void => { if (timer) clearTimeout(timer); timer = null; };
  const over = (): void => { for (const [type, f] of heard) page.removeEventListener(type, f, { capture: true }); then(); };
  const wait = (ms: number): void => { stop(); timer = setTimeout(over, ms); };
  const up = (): void => wait(400);        // a touch's click comes a little after its way up
  const clicked = (): void => wait(0);     // once the click's own handlers have run
  const heard = [["pointerdown", stop], ["pointerup", up], ["pointercancel", up], ["click", clicked]] as const;
  for (const [type, f] of heard) page.addEventListener(type, f, { capture: true });
}

/** The one place for whatever proposes something to the visitor: the first visit's welcome, a line with a button (Undo), a
 *  placement's nearby offer, a voice question. It holds one at a time: taking it takes down the one before, for good (Eric,
 *  12/26: "suggestions pile on instead of replacing previous"). The suggestion that comes by itself (30/86's vote or move)
 *  shows only while it is free. */
export class OneOffer {
  private held: { key: string; drop: () => void } | null = null;
  private readonly heard: (() => void)[] = [];
  get free(): boolean { return !this.held; }
  /** `key` is up now; `drop` takes it down when another kind comes. The same key again only says something new. */
  take(key: string, drop: () => void): void {
    const was = this.held;
    this.held = { key, drop };
    if (was?.key === key) return;
    was?.drop();
    for (const f of this.heard) f();
  }
  /** `key` is closed or over (nothing happens if another took its place). */
  letGo(key: string): void {
    if (this.held?.key !== key) return;
    this.held = null;
    for (const f of this.heard) f();
  }
  onChange(f: () => void): void { this.heard.push(f); }
}
/** The page's one. */
export const theOffer = new OneOffer();

export interface Strip {
  /** The strip itself, a section under the bar. */
  el: HTMLElement;
  /** A row of notice (the status line, the drawing step's line): kept in the strip, newest first, one line each. */
  adopt(key: string, row: HTMLElement): void;
  /** The suggestion's slot (30/68 draws in it). */
  holdSuggestion(slot: HTMLElement): void;
}

/** Put the strip directly under `toolbar`, and keep `--windows-top` (where the panel and the popovers start) under
 *  whichever of the two reaches lower. */
export function mountTheStrip(toolbar: HTMLElement): Strip {
  const el = Object.assign(document.createElement("section"), { id: "notice-strip", hidden: true });
  el.setAttribute("aria-label", "Notices and suggestions");
  const notices = Object.assign(document.createElement("div"), { id: "strip-notices" });
  el.append(notices);
  toolbar.after(el);
  const rows = new Map<string, HTMLElement>();
  let stamps = new Map<string, Stamp>(), slot: HTMLElement | null = null;
  const place = (): void => {
    stamps = stampRows(stamps, [...rows].map(([key, row]) => ({ key, shown: !row.hidden, text: row.textContent ?? "" })), performance.now());
    newestFirst(stamps).forEach((key, i) => { rows.get(key)!.style.order = String(i); });
    el.hidden = !stripShows({ notices: stamps.size, suggestion: !!slot && !slot.hidden && slot.childElementCount > 0 });
    settle();
  };
  const settle = (): void => {
    const square = toolbar.style.getPropertyValue("--bar-square");   // the bar's own square (71 sets it on the bar): the suggestion's buttons are the same size
    if (square) { el.style.setProperty("--bar-square", square); document.getElementById("rail")?.style.setProperty("--bar-square", square); }   // and the window's: its proposal view's buttons too
    const strip = el.hidden ? null : el.getBoundingClientRect().bottom;
    document.documentElement.style.setProperty("--windows-top", `${Math.round(windowsTopOf(toolbar.getBoundingClientRect().bottom, strip))}px`);
  };
  const watch = new MutationObserver(place);
  const resize = new ResizeObserver(settle);
  resize.observe(toolbar); resize.observe(el);
  window.addEventListener("resize", settle);
  settle();
  return {
    el,
    adopt(key, row) {
      rows.set(key, row);
      notices.append(row);
      watch.observe(row, { attributes: true, attributeFilter: ["hidden"], childList: true, characterData: true, subtree: true });
      place();
    },
    holdSuggestion(s) {
      slot = s;
      el.append(s);
      watch.observe(s, { attributes: true, attributeFilter: ["hidden"], childList: true });
      place();
    },
  };
}
