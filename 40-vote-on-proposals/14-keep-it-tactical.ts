// Exit 12N Tactical (Eric, 2026-12-07, ts 1796653183.558189: "New version, Exit 12N Tactical: tactical urbanism changes
// only. It inherits every existing proposal that can be done tactically, meaning paint or other low-touch changes."). A page
// built with VITE_VIEW=tactical (70-deploy-the-prototype/36-publish-the-tactical-map.sh puts it at exit12n.org/tactical/)
// reads only the proposals of a tactical type and offers only those types to add: no type of one's own, since its name
// could be anything. Every other page is as it was. Which types are tactical, and how each is done that way, is the data's
// (tactical-types.json).
import data from "./tactical-types.json";

/** Whether this page is Exit 12N Tactical. */
export const TACTICAL: boolean = ((import.meta.env.VITE_VIEW as string | undefined) ?? "").trim() === "tactical";

/** What the page says once its proposals are in, so whoever opens it knows which map this is (the bar shows City Edit's mark). */
export const TACTICAL_LINE = "Exit 12N Tactical: only what paint or other low-touch changes can do";

/** The tactical types, by id. */
export const TACTICAL_TYPES: ReadonlySet<string> = new Set(data.types.map((t) => t.id));
const HOW = new Map(data.types.map((t) => [t.id, t.how]));

/** Whether proposals of this type can be done tactically. */
export const isTactical = (typeId: string): boolean => TACTICAL_TYPES.has(typeId);
/** How a type is done tactically ("paint", "set out"), or null for a type that is not tactical. */
export const howTactical = (typeId: string): string | null => HOW.get(typeId) ?? null;

/** The proposals this page shows: with the view on, those of a tactical type (a create-your-own counts by the type it was
 *  resolved to); with it off, the same list. */
export function tacticalOnly<T extends { typeId: string }>(items: T[], on: boolean = TACTICAL): T[] {
  return on ? items.filter((s) => isTactical(s.typeId)) : items;
}

/** A menu of types as this page offers it: with the view on, its tactical types in the same order; with it off, the same list. */
export function tacticalMenu<T extends { id: string }>(types: T[], on: boolean = TACTICAL): T[] {
  return on ? types.filter((t) => isTactical(t.id)) : types;
}
