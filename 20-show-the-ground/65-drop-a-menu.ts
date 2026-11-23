// The dropdown, once (Eric, 2026-11-22: "style What shows like a dropdown, like the Add dropdown"). A plate that hangs under
// a button in the bar, open by the app's one menu state (`app.setMenu(name)`: one menu at a time), anchored at its button's
// left edge on a desk and a sheet from the foot of the screen on a phone (90's CSS), shut by a press anywhere else and by
// Escape. The Add menu (30/60) and the What shows menu (67) both mount it; what each holds is its own. Add also opens at a
// point on the map (a tap on empty ground, 30/47: Eric, 2026-11-23): on a desk the plate then hangs beside that point instead
// of under its button; a phone's is the sheet either way.
import type { App, MenuName } from "./05-keep-the-app-state";
import { keepOnScreen, onAPhone } from "./63-choose-the-layout";

/** The classes of a dropdown's plate: the app's plate look and its popover place (90's `.plate`, `.popover`). */
export const DROPDOWN_CLASS = "plate popover";

/** Whether a press closes the dropdown: anywhere but the dropdown, its button and the camera's tip (a press on the tip's ×
 *  leaves the menu as it was: Morwenna, 2026-11-19). */
export function pressClosesTheDropdown(e: { target: unknown }, dropdown: { contains(t: unknown): boolean }, button: { contains(t: unknown): boolean } | null): boolean {
  const t = e.target as { closest?: (sel: string) => unknown } | null;
  return !dropdown.contains(t) && !button?.contains(t) && !t?.closest?.("#camera-tip");
}

/** Where a plate opened at a client point stands: just below and right of the point when it fits, else above it or left of
 *  it, else as low and as far left as it fits; never over the bar (`view.top`) nor off the screen. */
export function placeAtAPoint(at: { x: number; y: number }, size: { width: number; height: number }, view: { width: number; height: number; top: number; gutter: number }): { left: number; top: number } {
  const off = 8;
  const fit = (p: number, n: number, lo: number, hi: number) => (p + off + n <= hi ? p + off : p - off - n >= lo ? p - off - n : Math.max(lo, hi - n));
  return { left: Math.round(fit(at.x, size.width, view.gutter, view.width - view.gutter)), top: Math.round(fit(at.y, size.height, view.top, view.height - view.gutter)) };
}

export interface Dropdown { readonly el: HTMLElement; isOpen(): boolean; open(): void; close(): void; toggle(): void; place(): void;
  /** Open it at a client point (a tap on the map) rather than under its button; it is under its button again next time. */
  openAt(at: { x: number; y: number }): void;
  /** The point it was opened at, while it is open there. */
  readonly at: { x: number; y: number } | null }

/** Mount `el` (a plate the caller made, hidden) as the dropdown `name`, hanging under the button `buttonId`.
 *  `onOpen` runs as it opens, before it is placed (the Add menu draws its list; the eye focuses its first switch). The
 *  caller says `place()` again when what it holds changes width (a search) or the window does (63). */
export function mountDropdown(app: App, o: { name: MenuName; el: HTMLElement; buttonId: string; onOpen?: () => void }): Dropdown {
  const { name, el } = o;
  el.classList.add(...DROPDOWN_CLASS.split(" "));
  el.hidden = true;
  const button = () => document.getElementById(o.buttonId);
  const isOpen = () => app.state.menu === name;
  /** Opened at a point on the map (null: under the button). */
  let at: { x: number; y: number } | null = null;
  /** Under the button on a desk, moved left as far as it must to be all on the screen, ending left of the map's buttons (63's
   *  keepOnScreen: on an iPad the button is at the bar's end and the list ran off the right edge); a phone's is the sheet. */
  const place = () => {
    if (el.hidden) return;
    const b = button();
    el.toggleAttribute("data-at-point", !!at);
    if (onAPhone() || (!b && !at)) { el.style.left = ""; el.style.top = ""; return; }
    const gutter = parseFloat(getComputedStyle(el).getPropertyValue("--float-gutter")) || 10;
    if (at) {
      const bar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--windows-top")) || gutter;
      // above an on-screen keyboard (an iPad's: the visual viewport is what it leaves)
      const r = el.getBoundingClientRect(), p = placeAtAPoint(at, { width: r.width, height: r.height }, { width: window.innerWidth, height: Math.min(window.innerHeight, window.visualViewport?.height ?? Infinity), top: bar, gutter });
      el.style.left = `${p.left}px`; el.style.top = `${p.top}px`;
      return;
    }
    el.style.top = "";
    if (!b) return;
    const cluster = document.getElementById("map-cluster")?.getBoundingClientRect(), right = cluster && cluster.width ? cluster.left : window.innerWidth;
    el.style.left = `${keepOnScreen(b.getBoundingClientRect().left, el.getBoundingClientRect().width, right, gutter)}px`;
  };
  app.on("menu", () => {
    const open = isOpen();
    el.hidden = !open;
    button()?.setAttribute("aria-expanded", String(open));
    if (!open) { at = null; el.removeAttribute("data-at-point"); el.style.top = ""; return; }
    o.onOpen?.(); // what it holds is drawn first, so its width is known to the placing
    place();
  });
  document.addEventListener("pointerdown", (e) => { if (isOpen() && pressClosesTheDropdown(e, el, button())) app.setMenu(null); });
  window.visualViewport?.addEventListener("resize", () => { if (at && isOpen()) place(); });
  document.addEventListener("keydown", (e) => { if (isOpen() && e.key === "Escape") { app.setMenu(null); button()?.focus(); } });
  return { el, isOpen, place, open: () => { at = null; app.setMenu(name); }, close: () => { if (isOpen()) app.setMenu(null); }, toggle: () => { at = null; app.setMenu(isOpen() ? null : name); },
    openAt: (p) => { if (isOpen()) app.setMenu(null); at = { x: p.x, y: p.y }; app.setMenu(name); },
    get at() { return isOpen() ? at : null; } };
}
