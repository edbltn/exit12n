/** Whether the buildings show on arrival (Eric, 2026-11-22: everything on by default; this replaces 11/20's "buildings off on a
 *  first visit"). A visitor's own choice is kept: a switch press is the only thing that writes the kept value ("0" off,
 *  "1" on), so "0" was chosen by the visitor and stays off; with nothing kept the buildings show. */
export function buildingsStartOn(stored: string | null): boolean {
  return stored !== "0";
}
