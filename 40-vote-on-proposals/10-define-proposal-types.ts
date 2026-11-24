// Proposal types: City Edit's NYC list (nyc-proposal-types.json, see
// BORROWED.md), Exit 12N's own presets from the 2026-10-23 meeting (the placeable
// things a city-builder would offer, and "create your own"), and per-type drawing
// defaults. Standards and sources for the numbers are tabulated in this folder's README.md.
import { AREA, type Area, type AreaType } from "@show-the-ground/12-know-the-area";
import hierarchy from "./nyc-proposal-types.json";
import families from "./proposal-families.json";
import sizes from "./proposal-sizes.json";
import { CHANGES_FAMILY_ID, familyOf, typeColor } from "./12-group-the-types";

export type Kind = "point" | "line";
export type Shape = "circle" | "square";

export interface ProposalType {
  id: string;          // slug of the label, stable across City Edit re-exports
  cityEditId: string;  // v01..v38 in City Edit's hierarchy; x01.. for Exit 12N's own presets
  label: string;
  description: string;
  kind: Kind;
  defaultWidthM: number;
  shape: Shape;        // points only; lines ignore it
  color: string;       // the family hue at the type's own lightness (12-group-the-types.ts)
}

/** The general limits of a kind (m): a place's width and length, a line's width. A type's own row is never wider. */
export const WIDTH_LIMITS: Record<Kind, { min: number; max: number }> = sizes.kinds;

/** The smallest and largest size each type may be given (proposal-sizes.json, with the reason for each row): a real
 *  food truck is 5 to 9 m, a tree's crown at most 20 m, a drinking fountain one size. Brook and Morwenna, 2026-11-20:
 *  every place could be drawn to 40 m, and past three times its default a model stopped growing inside its outline. A
 *  model follows its drawing from the row's smallest to its largest (15-model-each-proposal.ts; the test there holds
 *  it), so within the limits the two agree. A stored proposal beyond its row is left as it is, never clamped on a read. */
const SIZE_ROWS = sizes.types as Record<string, { kind: string; min: number; max: number; why: string }>;
export interface SizeLimits { min: number; max: number }
/** The limits for a drawing of `kind` and this type: the type's row when it is a row for that kind, else the kind's
 *  general limits (no type named, a change to what is there, an area's own type, a named path resolved to a place's type). */
export function sizeLimitsOf(typeId: string | null | undefined, kind: Kind): SizeLimits {
  const row = typeId ? SIZE_ROWS[typeId] : undefined;
  return row && row.kind === kind ? { min: row.min, max: row.max } : WIDTH_LIMITS[kind];
}
/** Whether a drawing is within its type's limits, as `clampSide` holds it: no side over the largest, and its longer
 *  side not under the smallest. One that is not was stored before the limits (or by another client). */
export function withinLimits(s: { kind: Kind; typeId: string; widthM: number; lengthM?: number | null }): boolean {
  const { min, max } = sizeLimitsOf(s.typeId, s.kind), l = s.kind === "point" && s.lengthM ? s.lengthM : s.widthM;
  return Math.max(s.widthM, l) <= max + 1e-6 && Math.max(s.widthM, l) >= min - 1e-6;
}
/** THE SWITCH, off: whether a stored proposal outside its type's limits is drawn within them. On, Morwenna's 40 m
 *  tree stands as a 20 m tree and her 32.8 m food truck as a 9 m one (23 proposals on Exit 12N on 2026-11-20,
 *  render-fixes/over-the-limits.md). Display only: the page draws its object, its strip and its outline at the held
 *  size (`asShown`, in 30-draw-proposals/55 and 50); the proposal in the store, in the page's memory, in the votes and
 *  in every write keeps the size it was given, until someone sets a new one. To turn it on, make this `true`
 *  (a build made with VITE_DRAW_WITHIN_LIMITS=1 has it on too, for trying it). */
export const DRAW_WITHIN_LIMITS: boolean = true;
/** A proposal as it is drawn: itself, or, with the switch on and its size outside its type's row, a copy held to the
 *  row the way a hand's drag is (`clampSide`; one with equal sides stays square). What has no row of its kind (a change
 *  to what is there, an area's own type) is always itself. */
export function asShown<T extends { kind: Kind; typeId: string; widthM: number; lengthM?: number | null }>(s: T, on: boolean = DRAW_WITHIN_LIMITS): T {
  if (!on || SIZE_ROWS[s.typeId]?.kind !== s.kind || withinLimits(s)) return s;
  if (s.kind === "line" || !s.lengthM || s.lengthM === s.widthM) {
    const widthM = clampWidth(s.kind, s.widthM, s.typeId);
    return { ...s, widthM, ...(s.kind === "point" && s.lengthM ? { lengthM: widthM } : {}) };
  }
  const widthM = clampSide(s.kind, s.typeId, s.widthM, s.lengthM);
  return { ...s, widthM, lengthM: clampSide(s.kind, s.typeId, s.lengthM, widthM) };
}
/** Whether a type has one size only (a signal pole, a drinking fountain): nothing to drag. */
export function isOneSize(typeId: string): boolean {
  const row = SIZE_ROWS[typeId];
  return !!row && row.min === row.max;
}

/** A size held to what its type may be given (`sizeLimitsOf`); without a type, to the kind's general limits. */
export function clampWidth(kind: Kind, w: number, typeId?: string | null): number {
  const { min, max } = sizeLimitsOf(typeId, kind);
  return Math.min(max, Math.max(min, w));
}

/** One side of a rectangle (its width or its length) held to its type, given the other side. A type's smallest is the
 *  thing's size, its longer side: a bench 1.8 m long is 0.6 m deep, a tennis court 23.77 by 10.97 m. So the largest
 *  holds for both sides, the smallest for the longer one, and the shorter side keeps the kind's general smallest; a
 *  side may not shrink so far that the longer of the two falls under the type's smallest. The API's check reads the
 *  same (50-serve-the-votes.py). A type of one size has one size both ways. */
export function clampSide(kind: Kind, typeId: string | null | undefined, side: number, other: number): number {
  const { min, max } = sizeLimitsOf(typeId, kind);
  if (min === max) return min;
  const least = other >= min - 1e-9 ? WIDTH_LIMITS[kind].min : min;
  return Math.min(max, Math.max(least, side));
}

export function slug(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

// Colours come from the type's family (12-group-the-types.ts); widths and shapes are per type
// (see README for the standards behind them). Every type has an entry of its own (the test checks it).
export interface Defaults { widthM: number; shape?: Shape }
export const TYPE_DEFAULTS: Record<string, Defaults> = {
  // lines (City Edit "route")
  "add-protected-bike-lane": { widthM: 1.8 },
  "add-bike-lane": { widthM: 1.5 },
  "add-bus-lane": { widthM: 3.35 },
  "add-crosswalk": { widthM: 3.0 },
  "add-traffic-calming": { widthM: 3.0 },
  "lower-speed-limit": { widthM: 3.0 },
  "widen-sidewalk": { widthM: 1.5 },
  "improve-sidewalk": { widthM: 1.5 },
  "fix-broken-sidewalk": { widthM: 1.5 },
  "improve-accessibility": { widthM: 1.5 },
  "add-tree-lined-street": { widthM: 1.5 },
  // points
  "add-tree": { widthM: 1.5, shape: "circle" },
  "add-planter-boxes": { widthM: 1.0, shape: "square" },
  "add-bench": { widthM: 1.8, shape: "square" },
  "add-bus-shelter": { widthM: 4.0, shape: "square" },
  "add-bike-parking": { widthM: 1.0, shape: "square" },
  "add-citibike-station": { widthM: 8.0, shape: "square" },
  "fix-dangerous-intersection": { widthM: 25, shape: "circle" },
  "add-pedestrian-signal": { widthM: 3.0, shape: "circle" },
  "add-audible-pedestrian-signal": { widthM: 3.0, shape: "circle" },
  "fix-signal-timing": { widthM: 3.0, shape: "circle" },
  "extend-crossing-time": { widthM: 3.0, shape: "circle" },
  "ban-turn-on-red": { widthM: 3.0, shape: "circle" },
  "add-intersection-lighting": { widthM: 3.0, shape: "circle" },
  "daylight-this-corner": { widthM: 6.0, shape: "square" },
  "add-curb-extension": { widthM: 6.0, shape: "square" },
  "add-raised-crosswalk": { widthM: 6.0, shape: "square" },
  "add-pedestrian-refuge-island": { widthM: 2.0, shape: "square" },
  "add-pedestrian-plaza": { widthM: 20, shape: "circle" },
  "street-redesign": { widthM: 30, shape: "circle" },
  "add-pedestrian-bridge": { widthM: 10, shape: "circle" },
  "add-curb-cut": { widthM: 1.5, shape: "square" },
  "fix-curb-cut": { widthM: 1.5, shape: "square" },
  "add-tactile-paving": { widthM: 1.5, shape: "square" },
  "add-subway-elevator": { widthM: 3.0, shape: "square" },
  "fix-broken-elevator": { widthM: 3.0, shape: "square" },
  "add-accessible-parking-space": { widthM: 2.5, shape: "square" },
  "clear-sidewalk-obstruction": { widthM: 2.0, shape: "circle" },
  // Exit 12N's own presets
  "food-truck": { widthM: 7.0, shape: "square" },
  "add-seating": { widthM: 5.0, shape: "circle" },
  "ping-pong-table": { widthM: 5.0, shape: "square" },
  "skate-park": { widthM: 20, shape: "square" },
  "add-a-path": { widthM: 2.0 },
  "create-your-own": { widthM: 6.0, shape: "circle" },
  "public-art": { widthM: 4.0, shape: "circle" },
  "rain-garden": { widthM: 6.0, shape: "square" },
  "playground": { widthM: 15, shape: "square" },
  "market-stalls": { widthM: 12, shape: "square" },
  "tennis-court": { widthM: 16, shape: "square" },
  "clay-tennis-court": { widthM: 16, shape: "square" },
  "basketball-court": { widthM: 20, shape: "square" },
  // the NYC parkitecture of 2026-11-01 (parkitecture-research.md): for a court or a pit the square is the outline and
  // the stamp, the side its envelope's long side; the model paves the real envelope inside it
  "pickleball-court": { widthM: 18.3, shape: "square" },
  "sand-volleyball-court": { widthM: 20, shape: "square" },
  "handball-court": { widthM: 10.4, shape: "square" },
  "bocce-court": { widthM: 18.3, shape: "square" },
  "ring-trek": { widthM: 5.0, shape: "square" },
  "fitness-station": { widthM: 10, shape: "square" },
  swings: { widthM: 6.0, shape: "square" },
  "climbing-boulder": { widthM: 4.0, shape: "circle" },
  "chess-tables": { widthM: 4.0, shape: "square" },
  "spray-shower": { widthM: 8.0, shape: "circle" },
  "mini-pitch": { widthM: 25, shape: "square" },
  "jogging-loop": { widthM: 2.5 },
  "picnic-area": { widthM: 8.0, shape: "square" },
  pergola: { widthM: 6.0, shape: "square" },
  "shade-sail": { widthM: 8.0, shape: "circle" },
  "scenic-overlook": { widthM: 8.0, shape: "square" },
  "performance-stage": { widthM: 10, shape: "square" },
  amphitheater: { widthM: 16, shape: "circle" },
  "community-garden": { widthM: 12, shape: "square" },
  lawn: { widthM: 15, shape: "circle" },
  "pollinator-meadow": { widthM: 12, shape: "circle" },
  "kayak-launch": { widthM: 10, shape: "square" },
  "barbecue-area": { widthM: 8.0, shape: "square" },
  "cafe-kiosk": { widthM: 5.0, shape: "square" },
  "bike-repair-stand": { widthM: 1.5, shape: "square" },
  "wayfinding-sign": { widthM: 1.5, shape: "circle" },
  "add-stairs": { widthM: 2.5 },
  boardwalk: { widthM: 3.0 },
  "comfort-station": { widthM: 10, shape: "square" },
  "drinking-fountain": { widthM: 1.5, shape: "circle" },
  "litter-and-recycling-bins": { widthM: 1.5, shape: "square" },
  "dog-run": { widthM: 24, shape: "square" },
  "granite-blocks": { widthM: 6.0, shape: "square" },
  // changes to what's there (30-draw-proposals/65-pick-what-is-there.ts): the drawing takes the thing's own size; these only name a shape
  "remove-tree": { widthM: 6.0, shape: "circle" }, "move-tree": { widthM: 6.0, shape: "circle" },
  "remove-court": { widthM: 23, shape: "circle" }, "move-court": { widthM: 23, shape: "circle" },
  "remove-playground": { widthM: 15, shape: "circle" }, "move-playground": { widthM: 15, shape: "circle" },
  "remove-plaza": { widthM: 20, shape: "circle" }, "move-plaza": { widthM: 20, shape: "circle" },
  "remove-path": { widthM: 2.5, shape: "circle" }, "move-path": { widthM: 2.5, shape: "circle" },
  "remove-road": { widthM: 6.5, shape: "circle" },
  "remove-building": { widthM: 10, shape: "circle" },
};

/** Exit 12N's own presets, beyond City Edit's list (proposal-families.json, so the type resolver reads them too):
 *  what the meeting wanted to place ("food trucks, seating, ping-pong tables"; "a skate park"), a footpath,
 *  "create your own", which takes a name, and one placeable thing for each family City Edit's list leaves empty. */
const EXIT12N_PRESETS = families.presets as CityEditVoteType[];

const FALLBACK: Record<Kind, Defaults> = {
  line: { widthM: 3.0 },
  point: { widthM: 3.0, shape: "circle" },
};

interface CityEditVoteType { id: string; label: string; kind: "point" | "route"; description: string; /** an area's own type: its id as written, not the label's slug */ slug?: string }

/** The types only the page's area offers (its file's `types`): none on Exit 12N's page. */
export const AREA_TYPES: readonly AreaType[] = AREA?.types ?? [];
const AREA_DEFAULTS = new Map<string, Defaults>(AREA_TYPES.map((t) => [t.id, { widthM: t.widthM, shape: t.shape }]));

function voteTypes(): CityEditVoteType[] {
  const root = (hierarchy as { root: { children?: { vote_types: CityEditVoteType[] }[]; vote_types?: CityEditVoteType[] } }).root;
  const own = AREA_TYPES.map((t): CityEditVoteType => ({ id: `r-${t.id}`, label: t.label, kind: "point", description: t.description, slug: t.id }));
  return [...(root.children ?? []).flatMap((g) => g.vote_types), ...(root.vote_types ?? []), ...EXIT12N_PRESETS, ...own];
}

export const PROPOSAL_TYPES: ProposalType[] = voteTypes().map((v) => {
  const kind: Kind = v.kind === "route" ? "line" : "point";
  const id = v.slug ?? slug(v.label);
  const d = TYPE_DEFAULTS[id] ?? AREA_DEFAULTS.get(id) ?? FALLBACK[kind];
  return { id, cityEditId: v.id, label: v.label, description: v.description, kind, defaultWidthM: d.widthM, shape: d.shape ?? "circle", color: typeColor(id) };
});

export const TYPES_BY_ID: ReadonlyMap<string, ProposalType> = new Map(PROPOSAL_TYPES.map((t) => [t.id, t]));

export function typesOfKind(kind: Kind): ProposalType[] {
  return PROPOSAL_TYPES.filter((t) => t.kind === kind);
}

/** The preset a place has no object for: the person names it (Submission.label). */
export const CUSTOM_TYPE_ID = "create-your-own";

/** The place menu's order: the meeting's placeable things first, then Exit 12N's family presets, Eric's three of
 *  2026-11-01 (pickleball, the sand pit, the rings) and the rest of the parkitecture, City Edit's other point types
 *  after, "create your own" last. */
const PLACE_FIRST = ["add-tree", "add-bench", "add-seating", "food-truck", "ping-pong-table", "skate-park", "add-planter-boxes", "add-intersection-lighting", "add-bus-shelter",
  "playground", "tennis-court", "clay-tennis-court", "basketball-court", "market-stalls", "public-art", "rain-garden",
  "pickleball-court", "sand-volleyball-court", "ring-trek", "handball-court", "bocce-court", "mini-pitch", "fitness-station", "swings", "climbing-boulder", "chess-tables", "spray-shower",
  "picnic-area", "pergola", "shade-sail", "scenic-overlook", "performance-stage", "amphitheater", "community-garden", "lawn", "pollinator-meadow", "kayak-launch",
  "barbecue-area", "cafe-kiosk", "bike-repair-stand", "wayfinding-sign", "comfort-station", "drinking-fountain", "litter-and-recycling-bins", "dog-run", "granite-blocks"];
/** Whether a type can be placed from the Add menu: the change proposals (remove or move what is there, the `changes`
 *  family) are made by selecting the thing on the board, never placed. */
export function placeable(t: ProposalType): boolean {
  return t.kind === "point" && familyOf(t.id).id !== CHANGES_FAMILY_ID;
}
/** The place menu an area allows (its file's `placeable`): exactly the types listed, in that order. A listed id that is no
 *  placeable type is an error that names it, so a typo is caught when the page opens, not as a missing row. */
export function placeMenuOf(ids: readonly string[]): ProposalType[] {
  return ids.map((id) => {
    const t = TYPES_BY_ID.get(id);
    if (!t || !placeable(t)) throw new Error(`the area's menu lists "${id}", which is not a placeable type`);
    return t;
  });
}

/** The paths an area allows (its file's `paths`): exactly the route types listed, in that order; an id that is no route type
 *  is an error that names it. */
export function pathMenuOf(ids: readonly string[]): ProposalType[] {
  return ids.map((id) => {
    const t = TYPES_BY_ID.get(id);
    if (!t || t.kind !== "line") throw new Error(`the area's paths list "${id}", which is not a path type`);
    return t;
  });
}

/** Types of one real object whose size is its model's: a drinking fountain, a bench, a bin, a sign, a bike rack, a signal pole,
 *  a tree pit. Where the area has fixed sizes (below) they are placed at the type's own size, never resized (no resize squares
 *  on the map, no size row on the card), and read back at that size whatever a stored row says: Eric's 40 m drinking fountain
 *  of 2026-11-16 is a 1.5 m one. Anything that stands for an area (a court, a lawn, a plaza, a stage, a dog run) is not here,
 *  and neither is a "create your own". */
export const FIXED_SIZE_TYPES: ReadonlySet<string> = new Set([
  "drinking-fountain", "litter-and-recycling-bins", "wayfinding-sign", "bike-repair-stand", "add-bench", "add-planter-boxes", "add-bike-parking",
  "add-curb-cut", "fix-curb-cut", "add-tactile-paving", "add-pedestrian-signal", "add-audible-pedestrian-signal", "add-intersection-lighting",
  "fix-signal-timing", "extend-crossing-time", "ban-turn-on-red", "add-tree", "add-accessible-parking-space", "add-subway-elevator", "fix-broken-elevator",
  "ping-pong-table",
]);
/** An area's rule about sizes. Fixed sizes are the area's own choice (its file's `fixedSizes`; Riverside's): where it is absent,
 *  as on Exit 12N, nothing in the list above is fixed, every point is sized by hand, and a read changes no stored size (the
 *  review of 2026-11-16: applied everywhere, the rule would have shrunk two proposals live on Exit 12N, and their owners' next
 *  edit would have saved them so). An area's own report pins have no size to change, with or without it. */
export function fixedSizesOf(area: Pick<Area, "fixedSizes" | "types"> | null) {
  const on = !!area?.fixedSizes;
  const pins = new Set((area?.types ?? []).filter((t) => t.pin).map((t) => t.id));
  /** Whether a type is a fixed-size object here. */
  const isFixedSize = (typeId: string): boolean => (on && FIXED_SIZE_TYPES.has(typeId)) || pins.has(typeId);
  /** A point drawing of a fixed-size type at the type's own size (a stored width or length that says otherwise is set aside);
   *  anything else as it is. */
  function atItsOwnSize<T extends { kind: Kind; typeId: string; widthM: number; lengthM?: number | null }>(s: T): T {
    if (s.kind !== "point" || !isFixedSize(s.typeId)) return s;
    const own = TYPES_BY_ID.get(s.typeId)?.defaultWidthM;
    if (!own || (s.widthM === own && !s.lengthM)) return s;
    return { ...s, widthM: own, lengthM: null };
  }
  return { isFixedSize, atItsOwnSize };
}
/** The rule of the area this page is for. */
export const { isFixedSize, atItsOwnSize } = fixedSizesOf(AREA);

/** Whether a type is put on the nearest tree when one stands close (an area's `snapToTree`: "This tree is not doing well"). */
/** Whether a type is one of the area's report pins (a post with a head, not a model of a thing). */
export const isReportPin = (typeId: string): boolean => AREA_TYPES.some((t) => t.id === typeId && t.pin);
export const snapsToTree = (typeId: string): boolean => AREA_TYPES.some((t) => t.id === typeId && t.snapToTree);

/** Whether the page's area limits what can be placed to a list of its own: then there are no types of one's own, and only the
 *  paths its file's `paths` names (none on Riverside's, the greenway lanes on Harlem's). */
export const MENU_IS_LIMITED: boolean = !!AREA?.placeable;
/** The paths this page offers: every route type on Exit 12N's, an area's own list on an area's with a limited menu. */
export const PATH_PRESETS: ProposalType[] = MENU_IS_LIMITED ? pathMenuOf(AREA?.paths ?? []) : typesOfKind("line");
/** Whether this page has paths at all. */
export const HAS_PATHS: boolean = PATH_PRESETS.length > 0;

export const PLACE_PRESETS: ProposalType[] = AREA?.placeable ? placeMenuOf(AREA.placeable) : [
  ...PLACE_FIRST.map((id) => TYPES_BY_ID.get(id)!).filter(Boolean),
  ...typesOfKind("point").filter((t) => placeable(t) && !PLACE_FIRST.includes(t.id) && t.id !== CUSTOM_TYPE_ID),
  TYPES_BY_ID.get(CUSTOM_TYPE_ID)!,
];

/** Whether a drawing was made with create-your-own: it has its own name (and, once 52-resolve-the-type.py has
 *  answered, the resolved type as its typeId), or it is still the unnamed create-your-own. */
export function isCustom(s: { typeId: string; label?: string | null }): boolean {
  return s.typeId === CUSTOM_TYPE_ID || !!s.label?.trim();
}

/** What a drawing is called: its own name when it has one (create-your-own), else its type's label. */
export function nameOf(s: { typeId: string; label?: string | null }): string {
  if (s.label?.trim()) return s.label.trim();
  return TYPES_BY_ID.get(s.typeId)?.label ?? s.typeId.replace(/-/g, " ");
}

/** The pre-selected type when switching to a drawing kind. */
export function defaultTypeFor(kind: Kind): ProposalType {
  if (MENU_IS_LIMITED && kind === "point") return PLACE_PRESETS[0]!; // an area's menu has no add-tree unless it lists it
  if (MENU_IS_LIMITED && kind === "line" && PATH_PRESETS[0]) return PATH_PRESETS[0];
  return TYPES_BY_ID.get(kind === "line" ? "add-bike-lane" : "add-tree") ?? typesOfKind(kind)[0]!;
}

// City Edit's icons (client-react/public/icons, copied verbatim into ./icons, see BORROWED.md) and
// its label → icon table (server/presets.py), extended by keyword for the types that table lacks.
const ICON_RULES: [RegExp, string][] = [
  [/protected bike|dangerous intersection|daylight|ban turn|lower speed/, "safety"],
  [/bike|citibike/, "bikes"],
  [/tree|planter|pruning/, "trees"],
  [/bus/, "transit"],
  [/crosswalk|refuge|curb extension/, "pedestrian-streets"],
  [/traffic calming|signal|crossing time|lighting/, "traffic-reduction"],
  [/sidewalk/, "walkways"],
  [/accessib|curb cut|tactile|elevator|parking space/, "accessibility"],
  [/greenway|bioswale|garden|green/, "parks"],
  [/fountain|water|rain garden|ponding/, "waterfront"],
  [/playground|court|public art|market|pitch|ring trek|fitness|swings|boulder|chess|picnic|pergola|shade|overlook|stage|amphitheater|kiosk|barbecue|dog run|granite|stairs|boardwalk|jogging/, "public-space"],
  [/garden|lawn|meadow/, "parks"],
  [/fountain|kayak|spray/, "waterfront"],
  [/comfort station|bins|sign|repair|bathroom/, "community"],
  [/bench|restroom|plaza|redesign|de-pave|public|seating|ping-pong|skate|food truck/, "public-space"],
  [/path/, "walkways"],
  [/bridge/, "walkways"],
];

// The icons as bundled URLs (hashed under the base path in a build, served as they are in dev).
const ICON_URLS: Record<string, string> = Object.fromEntries(
  Object.entries(import.meta.glob<string>("./icons/*.svg", { eager: true, query: "?url", import: "default" }))
    .map(([path, url]) => [path.replace(/^.*\/(.+)\.svg$/, "$1"), url]),
);

/** URL of the City Edit icon for a proposal type. */
export function iconFor(typeId: string): string {
  const label = (TYPES_BY_ID.get(typeId)?.label ?? typeId).toLowerCase();
  const rule = ICON_RULES.find(([re]) => re.test(label));
  const name = rule ? rule[1] : "mapping";
  const url = ICON_URLS[name];
  if (!url) throw new Error(`no icon ${name}.svg in 40-vote-on-proposals/icons`);
  return url;
}
