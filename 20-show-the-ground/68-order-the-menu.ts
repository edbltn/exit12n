// The menu's sections and what stands in each (Eric, 2026-11-21: "redesign of the Hamburger Menu to have clearer visual
// hierarchy and sections"). Four sections in the order a newcomer scans: You (who I am: one row, my name, which
// opens the account view), then Add a proposal and Top proposals together under no label (Eric, 2026-11-21: they are
// the only ones in their section; "Make" and "See" are gone) with Vote mode after them (Eric, 2026-11-23; 30/87), Colours (the family key) and Help and about (How to move the view, About this map, the download, Export CSV); the build line stands last. Nothing in the menu is not a
// menu row: Undo and Redo, grab and the pointer (Select and move, Select several) and the eye's four switches (Trees,
// Buildings, Others' proposals, Mine) are the bar's, my votes, Log out and Admin are the account view's, and the list
// of every proposal is a section of Top proposals. Pure: the order, which row an element is, where a row goes among those already there,
// and the frame's markup (78's sections, each empty until the steps bring their rows).

/** The most a phone's menu sheet takes of the screen's height, in vh; what does not fit scrolls inside it (Eric, 11/21:
 *  "make the menu smaller too"; the 40 is the shepherd's reading of "smaller": change it here, 61 publishes it as
 *  --menu-sheet-max and 79 holds the sheet to it). */
export const MENU_SHEET_VH = 40;

export const MENU_SECTIONS = [
  { key: "you", label: "You", rows: ["account"] },
  { key: "propose", label: "", rows: ["add", "top", "vote"] },
  { key: "colours", label: "Colours", rows: ["key"] },
  { key: "help", label: "Help and about", rows: ["help", "about", "export", "csv"] },
] as const;
export type MenuSectionKey = (typeof MENU_SECTIONS)[number]["key"];
export type MenuRowKey = (typeof MENU_SECTIONS)[number]["rows"][number];

/** A row's section and its place in it; null for a row the menu does not hold. */
export function placeOf(row: string): { section: MenuSectionKey; at: number } | null {
  for (const s of MENU_SECTIONS) { const at = (s.rows as readonly string[]).indexOf(row); if (at >= 0) return { section: s.key, at }; }
  return null;
}

/** The rows other steps make, by their ids (80's name, 86's Top proposals, 55's Hotspots and export, 75's tip, 85's About). */
const ROW_IDS: Record<string, MenuRowKey> = {
  "name-chip": "account", "menu-add": "add", "top-button": "top", "menu-vote": "vote",
  "help-button": "help", "about-button": "about", "more-export": "export", "more-csv": "csv",
};
/** Which row an element of the menu is: the one it was placed as, else the one its id names, else none. */
export function menuRowOf(el: { id: string; row?: string }): MenuRowKey | null {
  if (el.row && placeOf(el.row)) return el.row as MenuRowKey;
  return ROW_IDS[el.id] ?? null;
}

/** Among the rows already in a row's section (`present`, in the order they stand), the one the new row goes after;
 *  null when it goes first. Steps arrive in any order, so each row finds its place by the section's own order; a row
 *  that may come several times (a layer) goes after the last of its kind. */
export function afterWhich(row: string, present: readonly string[]): string | null {
  const place = placeOf(row);
  if (!place) return present[present.length - 1] ?? null;
  let after: string | null = null;
  for (const p of present) { const at = placeOf(p); if (at && at.section === place.section && at.at <= place.at) after = p; }
  return after;
}

/** The menu's frame: each section with its label, empty until the steps bring their rows (an empty one is not drawn:
 *  79), or starting with what the caller stands in it (`within`: the layers' place, the colour key's). The build line
 *  is put after the frame by the step that knows the build (16). */
export function menuFrameHtml(within: Partial<Record<MenuSectionKey, string>> = {}): string {
  return MENU_SECTIONS.map((s) => `<section class="pane-section" id="menu-${s.key}" data-section="${s.key}">${s.label ? `<h3 class="pane-label">${s.label}</h3>` : ""}${within[s.key] ?? ""}</section>`).join("");
}
