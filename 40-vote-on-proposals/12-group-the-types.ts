// The proposal types in two levels, so the heat can find agreement: families (Greening,
// Cycling, ...), each with one hue, 30° apart around the wheel and anchored on the bike-lane
// green (#00a650, FHWA IA-14, City Edit's bike colour), and the types in each family. A type's
// colour is its family's hue with a lightness step of its own, so a family reads as one colour
// from afar and its types separate up close; a family may pin a type to an exact colour (the
// tennis and basketball courts take the colours of the courts drawn on the map). The data (families, hues, members, the resolver's
// synonyms and keywords, Exit 12N's presets) is proposal-families.json, read here and by
// 52-resolve-the-type.py.
import { z } from "zod";
import { AREA } from "@show-the-ground/12-know-the-area";
import data from "./proposal-families.json";

export interface Family {
  id: string;
  label: string;
  /** Degrees on the colour wheel. */
  hue: number;
  /** Member type ids, darkest first. */
  typeIds: string[];
}

interface FamilyData { id: string; label: string; hue: number; keywords: string[]; types: Record<string, string[]>; colours?: Record<string, string> }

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
/** Types pinned to an exact colour (the courts, to match the courts drawn on the map). */
const PINNED = new Map<string, string>(FAMILY_DATA.flatMap((f) => Object.entries(f.colours ?? {})));

/** The family a type belongs to (Other for an unknown id or the unresolved create-your-own). */
export function familyOf(typeId: string): Family {
  return FAMILY_OF_TYPE.get(typeId) ?? OTHER_FAMILY;
}

/** Saturation of every family colour, and the lightness band its types spread over. */
const SATURATION = 0.72;
const MID_LIGHTNESS = 0.5;
const MAX_STEP = 0.08;
const BAND = 0.3;

/** A type's lightness: its family's types spread evenly around MID_LIGHTNESS, at most MAX_STEP apart and within BAND. */
export function lightnessOf(typeId: string): number {
  const f = familyOf(typeId);
  const n = f.typeIds.length;
  const i = Math.max(0, f.typeIds.indexOf(typeId));
  if (n <= 1) return MID_LIGHTNESS;
  const step = Math.min(MAX_STEP, BAND / (n - 1));
  return MID_LIGHTNESS + (i - (n - 1) / 2) * step;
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

/** A type's colour: its family's hue at its own lightness (Other is a neutral grey), unless the family pins it. */
export function typeColor(typeId: string): string {
  const pinned = PINNED.get(typeId);
  if (pinned) return pinned;
  const f = familyOf(typeId);
  return hslHex(f.hue, f === OTHER_FAMILY ? 0 : SATURATION, f === OTHER_FAMILY ? 0.62 : lightnessOf(typeId));
}

/** A family's own colour (its middle lightness): the swatch for the family as a whole. */
export function familyColor(familyId: string): string {
  const f = FAMILIES_BY_ID.get(familyId) ?? OTHER_FAMILY;
  return hslHex(f.hue, f === OTHER_FAMILY ? 0 : SATURATION, f === OTHER_FAMILY ? 0.62 : MID_LIGHTNESS);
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
  const r = await fetchImpl(`${apiBase}/resolve-type`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ label, note, kind }) });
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
