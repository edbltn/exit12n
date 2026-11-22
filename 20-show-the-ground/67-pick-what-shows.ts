// The eye (Eric, 2026-11-21: "an eye button, that when I drop, lets me toggle trees / buildings / others / mine (don't show
// bridges, include bridges as buildings)"). The bar's second row ends in an eye; pressed, it drops a menu of four switches:
// Trees, Buildings, Others' proposals, Mine. They are the menu's old "On the map" rows, moved: the same boxes and buttons,
// the same ids and the same state (70 wires them), and the Buildings switch carries the bridges (decks and piers) with
// the buildings (05). Eric, 2026-11-22: "style it like a dropdown, like the Add dropdown": it is the Add menu's dropdown
// (65: the same plate, place, close by a press outside and by Escape), with the Add menu's small title line over its rows
// and no window header or X. Pure markup, then the glue.
import type { App } from "./05-keep-the-app-state";
import { onAPhone, pointerNow } from "./63-choose-the-layout";
import { DROPDOWN_CLASS, mountDropdown } from "./65-drop-a-menu";
import { switchInputRow } from "./78-build-a-pane";
import type { OneBar } from "./71-keep-one-bar";

const EYE_ICON = `<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M1.5 9s2.7-5.2 7.5-5.2S16.5 9 16.5 9s-2.7 5.2-7.5 5.2S1.5 9 1.5 9z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><circle cx="9" cy="9" r="2.3" fill="currentColor"/></svg>`;
/** The eye as the bar holds it: an icon alone, naming what it opens. */
export const EYE_BUTTON = `<button type="button" class="tool" id="eye-button" aria-haspopup="dialog" aria-expanded="false" aria-controls="eye-plate" aria-label="What shows" title="What shows: trees, buildings, others' proposals, mine">${EYE_ICON}</button>`;

/** One layer as a switch row over its checkbox (its `data-layer` and its tick are the box's), its count before the switch. */
export function layerRowHtml(l: { layer: string; label: string; count: string; on: boolean }): string {
  return switchInputRow({ label: l.label, checked: l.on, inputAttrs: `data-layer="${l.layer}"`, valueHtml: `<span data-count="${l.count}">…</span>` });
}

/** The menu's inside: the Add menu's title line, then the layers' switches (Trees, Buildings) and the empty slot the two
 *  views' switches fill (Others' proposals, then Mine: 70's `addViewSwitches`). */
export function eyePlateHtml(layers: readonly { layer: string; label: string; count: string; on: boolean }[]): string {
  return `<div class="eyebrow" id="eye-title">What shows</div>`
    + `<div class="pane-part" id="layers-list" role="group" aria-label="Map layers">${layers.map(layerRowHtml).join("")}</div>`
    + `<div class="pane-part view-switches" id="view-switches" role="group" aria-label="Whose proposals show"></div>`;
}

/** The menu's plate: the dropdown's classes (65), and its own for the switches' look (90). */
export const EYE_PLATE_CLASS = `${DROPDOWN_CLASS} eye-menu`;

/** The eye in the bar and its menu on the page, closed. Returns both, and the plate's two slots' parent for 70's wiring. */
export function mountTheEye(bar: Pick<OneBar, "place">, layers: readonly { layer: string; label: string; count: string; on: boolean }[], app: App): { button: HTMLButtonElement; plate: HTMLElement } {
  const holder = document.createElement("span");
  holder.innerHTML = EYE_BUTTON;
  const button = holder.firstElementChild as HTMLButtonElement;
  bar.place("eye", button);
  const plate = document.createElement("div");
  plate.className = EYE_PLATE_CLASS; plate.id = "eye-plate";
  plate.setAttribute("role", "dialog"); plate.setAttribute("aria-labelledby", "eye-title");
  plate.innerHTML = eyePlateHtml(layers);
  document.body.append(plate);
  // on a desk with a mouse the first switch takes the focus, as the Add menu's search field does; under a finger it does not
  const drop = mountDropdown(app, { name: "eye", el: plate, buttonId: "eye-button", onOpen: () => { if (!onAPhone() && pointerNow() === "fine") plate.querySelector<HTMLInputElement>("input")?.focus(); } });
  button.addEventListener("click", () => drop.toggle());
  return { button, plate };
}
