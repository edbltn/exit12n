// The dropdown, once (Eric, 2026-11-22: "style What shows like a dropdown, like the Add dropdown"). A plate that hangs under
// a button in the bar, open by the app's one menu state (`app.setMenu(name)`: one menu at a time), anchored at its button's
// left edge on a desk and a sheet from the foot of the screen on a phone (90's CSS), shut by a press anywhere else and by
// Escape. The Add menu (30/60) and the What shows menu (67) both mount it; what each holds is its own.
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

export interface Dropdown { readonly el: HTMLElement; isOpen(): boolean; open(): void; close(): void; toggle(): void; place(): void }

/** Mount `el` (a plate the caller made, hidden) as the dropdown `name`, hanging under the button `buttonId`.
 *  `onOpen` runs as it opens, before it is placed (the Add menu draws its list; the eye focuses its first switch). The
 *  caller says `place()` again when what it holds changes width (a search) or the window does (63). */
export function mountDropdown(app: App, o: { name: MenuName; el: HTMLElement; buttonId: string; onOpen?: () => void }): Dropdown {
  const { name, el } = o;
  el.classList.add(...DROPDOWN_CLASS.split(" "));
  el.hidden = true;
  const button = () => document.getElementById(o.buttonId);
  const isOpen = () => app.state.menu === name;
  /** Under the button on a desk, moved left as far as it must to be all on the screen, ending left of the map's buttons (63's
   *  keepOnScreen: on an iPad the button is at the bar's end and the list ran off the right edge); a phone's is the sheet. */
  const place = () => {
    if (el.hidden) return;
    const b = button();
    if (!b || onAPhone()) { el.style.left = ""; return; }
    const gutter = parseFloat(getComputedStyle(el).getPropertyValue("--float-gutter")) || 10;
    const cluster = document.getElementById("map-cluster")?.getBoundingClientRect(), right = cluster && cluster.width ? cluster.left : window.innerWidth;
    el.style.left = `${keepOnScreen(b.getBoundingClientRect().left, el.getBoundingClientRect().width, right, gutter)}px`;
  };
  app.on("menu", () => {
    const open = isOpen();
    el.hidden = !open;
    button()?.setAttribute("aria-expanded", String(open));
    if (!open) return;
    o.onOpen?.(); // what it holds is drawn first, so its width is known to the placing
    place();
  });
  document.addEventListener("pointerdown", (e) => { if (isOpen() && pressClosesTheDropdown(e, el, button())) app.setMenu(null); });
  document.addEventListener("keydown", (e) => { if (isOpen() && e.key === "Escape") { app.setMenu(null); button()?.focus(); } });
  return { el, isOpen, place, open: () => app.setMenu(name), close: () => { if (isOpen()) app.setMenu(null); }, toggle: () => app.setMenu(isOpen() ? null : name) };
}
