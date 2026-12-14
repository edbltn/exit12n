// The final map (Eric, 2026-12-14, ts 1797280988.362339: "the exact same UI as exit12n.org/map ... but as a view that forces
// the top proposals to be visible: the placeable, non-conflicting ones"). A page built with VITE_VIEW=final
// (70-deploy-the-prototype/36-publish-the-tactical-map.sh --final puts it at exit12n.org/final/) is the map, with the same
// controls, held to the top map (step 45): Top proposals only cannot be turned off, the lists hold the same proposals, and
// what a visitor hid on /map/ (the two pages share this browser's storage) does not hide anything here, nor the reverse.
// Every other page is as it was.

/** Whether this page is the final map. */
export const FINAL: boolean = ((import.meta.env?.VITE_VIEW as string | undefined) ?? "").trim() === "final";

/** What the page says once its proposals are in: how many of those someone is for it shows. */
export function finalLine(top: number, all: number): string {
  return `The final map: the top ${top} of ${all} proposals, the most voted that fit together`;
}

/** The proposals this page lists: with the view on, the top map's alone (all of them until it is chosen); off, the same list. */
export function chosenOnly<T extends { id: string }>(items: T[], chosen: ReadonlySet<string> | null, on: boolean = FINAL): T[] {
  return on && chosen ? items.filter((s) => chosen.has(s.id)) : items;
}

// ── what this browser added here ────────────────────────────────────────────────────────────────
// A proposal that overlaps a more voted one is not in the top map, so it would go from under the person who has just added
// it. The ones added on this page stay on it for that person alone, after a reload too; everyone else sees the top map,
// and so does their author for whatever they drew elsewhere, so the page still opens as one set with no two colliding.
export const MADE_KEY = "exit12n.final.made";
const made = new Set<string>(readMade());
function readMade(): string[] {
  if (!FINAL) return [];
  try {
    const kept: unknown = JSON.parse(globalThis.localStorage?.getItem(MADE_KEY) ?? "[]");
    return Array.isArray(kept) ? kept.filter((id): id is string => typeof id === "string") : [];
  } catch { return []; }   // no storage, or nonsense kept
}
/** A proposal of this browser's has been saved: on the final map it stays for them. */
export function madeHere(id: string): void {
  if (!FINAL) return;
  made.add(id);
  try { globalThis.localStorage?.setItem(MADE_KEY, JSON.stringify([...made])); } catch { /* a private window: until the page goes */ }
}
/** What the final map shows this visitor: the chosen, and what they added here themselves (`mine`: still theirs). */
export function withMadeHere<S extends { id: string }>(chosen: ReadonlySet<string>, subs: readonly S[], mine: (s: S) => boolean, on: boolean = FINAL): ReadonlySet<string> {
  return on && made.size ? new Set([...chosen, ...subs.filter((s) => made.has(s.id) && mine(s)).map((s) => s.id)]) : chosen;
}
