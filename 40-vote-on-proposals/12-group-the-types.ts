import { keptSession } from "@vote-on-proposals/30-identify-the-voter";
// The proposal types in two levels, so the heat can find agreement: families (Greening,
// Cycling, ...), each with one hue, 30° apart around the wheel and anchored on the bike-lane
// green (#00a650, FHWA IA-14, City Edit's bike colour), and the types in each family. The families
// are for the heat and the resolver; the COLOUR of a type is no longer its family's (Eric, 2026-11-23): it is
// the colour of the group of the neighbour the type helps first (13-serve-by-persona.ts), six colours in all,
// the unresolved create-your-own and any type the data does not know staying grey. The data (families, hues,
// members, the resolver's synonyms and keywords, Exit 12N's presets) is proposal-families.json, read here and by
// 52-resolve-the-type.py.
import { z } from "zod";
import { AREA } from "@show-the-ground/12-know-the-area";
import { serving } from "./13-serve-by-persona";
import data from "./proposal-families.json";

export interface Family {
  id: string;
  label: string;
  /** Degrees on the colour wheel. */
  hue: number;
  /** Member type ids, darkest first. */
  typeIds: string[];
}

interface FamilyData { id: string; label: string; hue: number; keywords: string[]; types: Record<string, string[]> }

/** The unnamed "create your own" until it is resolved, and any type id this table does not know: grey. */
export const OTHER_FAMILY: Family = { id: "other", label: "Other", hue: 0, typeIds: ["create-your-own"] };

/** The family of the changes to what's there (`remove-<kind>`, `move-<kind>`; 30-draw-proposals/65-pick-what-is-there.ts):
 *  one hue for every proposal about a thing already on the board, so the heat reads them as one family; its types are
 *  never placed from the Add menu (the place menu leaves this family out). */
export const CHANGES_FAMILY_ID = "changes";

/** The page's area's own families first (its file's `families`, for the types only it offers: they are what the area is
 *  for, so the menu leads with them), then Exit 12N's list. */
const FAMILY_DATA: FamilyData[] = [...((AREA?.families ?? []) as unknown as FamilyData[]), ...(data.families as unknown as FamilyData[])];

export const FAMILIES: Family[] = FAMILY_DATA.map((f) => ({ id: f.id, label: f.label, hue: f.hue, typeIds: Object.keys(f.types) }));
export const FAMILIES_BY_ID: ReadonlyMap<string, Family> = new Map([...FAMILIES, OTHER_FAMILY].map((f) => [f.id, f]));
const FAMILY_OF_TYPE = new Map<string, Family>(FAMILIES.flatMap((f) => f.typeIds.map((t) => [t, f] as const)));
/** The family a type belongs to (Other for an unknown id or the unresolved create-your-own). */
export function familyOf(typeId: string): Family {
  return FAMILY_OF_TYPE.get(typeId) ?? OTHER_FAMILY;
}

/** #rrggbb for an HSL colour (h in degrees, s and l in [0, 1]). */
export function hslHex(h: number, s: number, l: number): string {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const v = l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return Math.round(255 * v).toString(16).padStart(2, "0");
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

/** What no group colours: the unresolved create-your-own, and a type the persona data does not know. */
export const OTHER_COLOUR = hslHex(0, 0, 0.62);

/** A type's colour: its group's (the group of the neighbour it helps first at this site; 13-serve-by-persona.ts), grey for
 *  the unresolved create-your-own, which is not yet sorted into anyone's group. The map's objects, paths and pins, the
 *  lists' swatches, the Add menu's group rows and the colour key all take it from here. */
export function typeColor(typeId: string): string {
  return groupOfType(typeId).color;
}

/** The group a type's colour belongs to, as the key and the card name it: the persona group's id, name and colour, or Other
 *  (grey) for the unresolved create-your-own and a type the persona data does not know. */
export function groupOfType(typeId: string): { id: string; label: string; color: string } {
  const g = familyOf(typeId) === OTHER_FAMILY ? null : serving.groupOf(typeId);
  return g ? { id: g.id, label: g.label, color: g.colour } : { id: OTHER_FAMILY.id, label: OTHER_FAMILY.label, color: OTHER_COLOUR };
}

/** What the type resolver (52-resolve-the-type.py, POST /api/resolve-type) answers. */
export interface ResolvedType {
  typeId: string;
  familyId: string;
  confidence: number;
  by: "clef" | "fallback";
  /** Whether the name reads as a route (a stretch of street) rather than a spot. */
  route: boolean;
}

/** Ask the API which type a create-your-own name is ("reading garden" → add-planter-boxes, Greening).
 *  Throws on a network or HTTP failure; the caller reports it and the drawing stays Other meanwhile. */
export async function resolveType(apiBase: string, label: string, note = "", kind: "point" | "line" = "point", fetchImpl: typeof fetch = fetch): Promise<ResolvedType> {
  const r = await fetchImpl(`${apiBase}/resolve-type`, { method: "POST", headers: { "Content-Type": "application/json", ...(keptSession() ? { Authorization: `Bearer ${keptSession()}` } : {}) }, body: JSON.stringify({ label, note, kind }) });
  if (!r.ok) throw new Error(`resolve-type: HTTP ${r.status}`);
  return resolvedTypeSchema.parse(await r.json());
}

export const resolvedTypeSchema: z.ZodType<ResolvedType, z.ZodTypeDef, unknown> = z.object({
  typeId: z.string(),
  familyId: z.string(),
  confidence: z.number(),
  by: z.enum(["clef", "fallback"]),
  route: z.boolean(),
});
