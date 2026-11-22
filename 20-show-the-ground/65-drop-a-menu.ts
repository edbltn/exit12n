// The dropdown, once (Eric, 2026-11-22: "style What shows like a dropdown, like the Add dropdown"). A plate that hangs under
// a button in the bar, open by the app's one menu state (`app.setMenu(name)`: one menu at a time), anchored at its button's
// left edge on a desk and a sheet from the foot of the screen on a phone (90's CSS), shut by a press anywhere else and by
// Escape. The Add menu (30/60) and the What shows menu (67) both mount it; what each holds is its own.
import type { App, MenuName } from "./05-keep-the-app-state";

/** The classes of a dropdown's plate: the app's plate look and its popover place (90's `.plate`, `.popover`). */
export const DROPDOWN_CLASS = "plate popover";

/** Where a dropdown's left edge goes: under its button's, kept on the screen (pulled back from the right edge, never left of the gutter). */
export function dropdownLeft(o: { buttonLeft: number; width: number; screen: number; gutter: number }): number {
  return Math.max(o.gutter, Math.min(o.buttonLeft, o.screen - o.width - o.gutter));
}

/** Whether a press closes the dropdown: anywhere but the dropdown, its button and the camera's tip (a press on the tip's ×
 *  leaves the menu as it was: Morwenna, 2026-11-19). */
export function pressClosesTheDropdown(e: { target: unknown }, dropdown: { contains(t: unknown): boolean }, button: { contains(t: unknown): boolean } | null): boolean {
  const t = e.target as { closest?: (sel: string) => unknown } | null;
  return !dropdown.contains(t) && !button?.contains(t) && !t?.closest?.("#camera-tip");
}

export interface Dropdown { readonly el: HTMLElement; isOpen(): boolean; open(): void; close(): void; toggle(): void }

/** Mount `el` (a plate the caller made, hidden) as the dropdown `name`, hanging under the button `buttonId`.
 *  `onOpen` runs as it opens, before it is anchored (the Add menu draws its list; the eye focuses its first switch). */
export function mountDropdown(app: App, o: { name: MenuName; el: HTMLElement; buttonId: string; narrow: string; onOpen?: () => void }): Dropdown {
  const { name, el } = o;
  el.classList.add(...DROPDOWN_CLASS.split(" "));
  el.hidden = true;
  const button = () => document.getElementById(o.buttonId);
  const isOpen = () => app.state.menu === name;
  app.on("menu", () => {
    const open = isOpen();
    el.hidden = !open;
    button()?.setAttribute("aria-expanded", String(open));
    if (!open) return;
    o.onOpen?.(); // what it holds is drawn first, so its width is known to the anchoring
    el.style.left = "";
    const b = button();
    if (b && !window.matchMedia(o.narrow).matches) {
      const gutter = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--float-gutter")) || 8;
      el.style.left = `${Math.round(dropdownLeft({ buttonLeft: b.getBoundingClientRect().left, width: el.offsetWidth, screen: window.innerWidth, gutter }))}px`;
    }
  });
  document.addEventListener("pointerdown", (e) => { if (isOpen() && pressClosesTheDropdown(e, el, button())) app.setMenu(null); });
  document.addEventListener("keydown", (e) => { if (isOpen() && e.key === "Escape") { app.setMenu(null); button()?.focus(); } });
  return { el, isOpen, open: () => app.setMenu(name), close: () => { if (isOpen()) app.setMenu(null); }, toggle: () => app.setMenu(isOpen() ? null : name) };
}
