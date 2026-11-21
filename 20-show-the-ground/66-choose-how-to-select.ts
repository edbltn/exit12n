// How to select, as the bar's second row says it (Eric, 2026-11-21: "second row should have a grabby icon (select and
// move mode) and a pointer icon (multi-select mode)"). The two are the states of one choice, drawn as a pair with the
// chosen one pressed: grab is the Select tool with several off (a tap picks one, a drag moves it); the pointer is the
// Select tool with several on (a tap adds or takes out a proposal, a drag draws a box). Each keeps the id of the tool
// it is (`tool-select`, `dock-select-several`), so what reached those reaches these. Pure: which is chosen, what a press
// does, and the markup; 60 (the Select tool) and 86 (Select several) put the buttons in the bar's pair (71).

export type Way = "grab" | "pointer";
/** What the choice depends on: the armed tool, and whether select several is on. */
export interface SelectState { mode: string; groupMode: boolean }
/** The calls a press makes (the drawing tool's `setMode`, the app's `setGroupMode`). */
export interface SelectCalls { setMode(mode: string): unknown; setGroupMode(on: boolean): unknown }

const svg = (body: string) => `<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">${body}</svg>`;
/** An open hand: four fingers and a thumb, a palm. */
export const GRAB = svg(`<path d="M6 9V3.6a1 1 0 0 1 2 0V8m0-.2V2.6a1 1 0 0 1 2 0V8m0-.4V3.4a1 1 0 0 1 2 0V9m0-1.8a1 1 0 0 1 2 0v4.2c0 2.6-1.8 4.6-4.6 4.6H9c-1.6 0-2.6-.8-3.4-2L3.2 10.6a1 1 0 0 1 1.6-1.2L6 11" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`);
/** An arrow cursor, as every pointer is drawn. */
export const POINTER = svg(`<path d="M4 2.5v11l3-2.9 2 4.6 2-.9-2-4.5 4.2-.1z" stroke="currentColor" stroke-width="1.3" fill="none" stroke-linejoin="round"/>`);

/** The way that is chosen: grab or the pointer while the Select tool is in hand, none while Add (or a path) is armed. */
export function chosenWay(s: SelectState): Way | null {
  if (s.mode !== "select") return null;
  return s.groupMode ? "pointer" : "grab";
}

/** What pressing one does. Grab takes the Select tool and leaves several (pressed while chosen, it changes nothing).
 *  The pointer takes the Select tool first (with Add armed a tap would place, and several would do nothing) then turns
 *  several on; pressed while it is on, it turns it off again. */
export function pressWay(way: Way, s: SelectState, calls: SelectCalls): void {
  if (way === "grab") {
    if (s.mode !== "select") calls.setMode("select");
    if (s.groupMode) calls.setGroupMode(false);
    return;
  }
  if (s.groupMode) { calls.setGroupMode(false); return; }
  if (s.mode !== "select") calls.setMode("select");
  calls.setGroupMode(true);
}

/** The pair's two buttons, each an icon alone (a name for a screen reader and a tooltip). */
export function modeButtonsHtml(s: SelectState): Record<Way, string> {
  const way = chosenWay(s);
  const button = (which: Way, id: string, label: string, title: string, icon: string, extra = "") =>
    `<button type="button" class="tool" id="${id}" ${extra}aria-pressed="${way === which}" aria-label="${label}" title="${title}">${icon}</button>`;
  return {
    grab: button("grab", "tool-select", "Select and move", "Select and move: a tap picks a proposal, a drag moves it", GRAB, 'data-mode="select" '),
    pointer: button("pointer", "dock-select-several", "Select several", "Select several: a tap adds or takes out a proposal; a drag draws a box", POINTER, "data-select-several "),
  };
}
