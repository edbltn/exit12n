// A phone's sheet keeps the height it had when Details opens (Eric, 2026-11-21: "if I expand details it should extend
// below and be scrollable. not expand the size on mobile"): the closed height is pinned (79's [data-hold] rule) and the
// details scroll inside it. On a desk the window grows to its usual max height and then scrolls, so nothing is pinned.
interface Sheet { offsetHeight: number; dataset: Record<string, string | undefined>; style: { setProperty(k: string, v: string): void; removeProperty(k: string): void } }
/** Call with the sheet as it is before the change: `open` says whether Details is about to be open. A closed sheet whose
 *  content fills it leaves the details no room to scroll in, so `floor` (the least that shows some of them) lifts the
 *  pinned height when the closed one is lower; with floor 0 the sheet keeps exactly its closed height. */
export function holdSheetHeight(sheet: Sheet, open: boolean, phone: boolean, floor = 0): void {
  if (open && phone) { sheet.style.setProperty("--sheet-hold", `${Math.max(sheet.offsetHeight, floor)}px`); sheet.dataset.hold = ""; }
  else { sheet.style.removeProperty("--sheet-hold"); delete sheet.dataset.hold; }
}

/** Details now stands on the vote line, which a phone's peek keeps (`peek-keep`), so the button can be pressed while the sheet is in peek, and in peek
 *  everything but the vote row is display: none. Opening Details there must raise the sheet first or it opens onto nothing (Eric, 2026-11-21: "details looks
 *  empty on mobile"). True when Details is about to open on a phone whose sheet is in peek. */
export function detailsNeedTheSheetOpen(detent: string | undefined, open: boolean, phone: boolean): boolean { return open && phone && detent === "peek"; }
/** The card asks, the panel (61) answers: it listens for this on the rail and takes the open detent. */
export const RAISE_THE_SHEET = "raise-the-sheet";
