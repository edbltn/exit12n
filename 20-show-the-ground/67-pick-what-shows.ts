// The eye (Eric, 2026-11-21: "an eye button, that when I drop, lets me toggle trees / buildings / others / mine (don't show
// bridges, include bridges as buildings)"). The bar's second row ends in an eye; pressed, it drops a small plate of four
// switches: Trees, Buildings, Others' proposals, Mine. They are the menu's old "On the map" rows, moved: the same boxes
// and buttons, the same ids and the same state (70 wires them), and the Buildings switch carries the bridges (decks and
// piers) with the buildings (05). The plate is the app's pane (78, 79): its one header with its X, then the rows. It
// closes by the eye again, its X, Escape and a press anywhere else. Pure markup and the drop's state, then the glue.
import { paneHeadHtml, switchInputRow } from "./78-build-a-pane";
import type { OneBar } from "./71-keep-one-bar";

const EYE_ICON = `<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M1.5 9s2.7-5.2 7.5-5.2S16.5 9 16.5 9s-2.7 5.2-7.5 5.2S1.5 9 1.5 9z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><circle cx="9" cy="9" r="2.3" fill="currentColor"/></svg>`;
/** The eye as the bar holds it: an icon alone, naming what it opens. */
export const EYE_BUTTON = `<button type="button" class="tool" id="eye-button" aria-haspopup="dialog" aria-expanded="false" aria-controls="eye-plate" aria-label="What shows" title="What shows: trees, buildings, others' proposals, mine">${EYE_ICON}</button>`;

/** One layer as a switch row over its checkbox (its `data-layer` and its tick are the box's), its count before the switch. */
export function layerRowHtml(l: { layer: string; label: string; count: string; on: boolean }): string {
  return switchInputRow({ label: l.label, checked: l.on, inputAttrs: `data-layer="${l.layer}"`, valueHtml: `<span data-count="${l.count}">…</span>` });
}

/** The plate's inside: the header with its X, then the layers' switches (Trees, Buildings) and the empty slot the hotspot
 *  step's two views' switches fill (Others' proposals, then Mine: 70's `addViewSwitches`). */
export function eyePlateHtml(layers: readonly { layer: string; label: string; count: string; on: boolean }[]): string {
  return paneHeadHtml({ title: "What shows", ids: { title: "eye-title", close: "eye-close" }, closeLabel: "Close what shows" })
    + `<div class="pane-body"><div class="pane-part" id="layers-list" role="group" aria-label="Map layers">${layers.map(layerRowHtml).join("")}</div>`
    + `<div class="pane-part view-switches" id="view-switches" role="group" aria-label="Whose proposals show"></div></div>`;
}

/** Whether a press at `target` closes the plate: anywhere but the plate and its eye. */
export function pressClosesTheEye(target: { closest(selector: string): unknown }): boolean {
  return !target.closest("#eye-plate, #eye-button");
}

/** The drop's state: open or not, told once per change. */
export function keepTheDrop(onChange: (open: boolean) => void): { isOpen(): boolean; toggle(): void; close(): void; key(key: string): void; press(onIt: boolean): void } {
  let open = false;
  const set = (next: boolean) => { if (next === open) return; open = next; onChange(open); };
  return { isOpen: () => open, toggle: () => set(!open), close: () => set(false), key: (k) => { if (k === "Escape") set(false); }, press: (onIt) => { if (!onIt) set(false); } };
}

/** What the eye needs of the app: to put the menus away as it opens, and to hear when one opens. */
export interface Menus { closeAll(): void; onOpen(listener: () => void): void }

/** The eye in the bar and its plate on the page, closed. Returns both, and the plate's two slots' parent for 70's wiring. */
export function mountTheEye(bar: Pick<OneBar, "place">, layers: readonly { layer: string; label: string; count: string; on: boolean }[], menus: Menus): { button: HTMLButtonElement; plate: HTMLElement } {
  const holder = document.createElement("span");
  holder.innerHTML = EYE_BUTTON;
  const button = holder.firstElementChild as HTMLButtonElement;
  bar.place("eye", button);
  const plate = document.createElement("div");
  plate.className = "pane eye-pane"; plate.id = "eye-plate";
  plate.setAttribute("role", "dialog"); plate.setAttribute("aria-labelledby", "eye-title");
  plate.hidden = true;
  plate.innerHTML = eyePlateHtml(layers);
  document.body.append(plate);
  const drop = keepTheDrop((open) => { plate.hidden = !open; button.setAttribute("aria-expanded", String(open)); });
  button.addEventListener("click", () => { if (!drop.isOpen()) menus.closeAll(); drop.toggle(); });
  plate.querySelector("#eye-close")!.addEventListener("click", () => drop.close());
  document.addEventListener("keydown", (e) => drop.key(e.key));
  document.addEventListener("pointerdown", (e) => drop.press(!pressClosesTheEye(e.target as Element)), true);
  menus.onOpen(() => drop.close());
  return { button, plate };
}
