// Proposal types: City Edit's NYC list (nyc-proposal-types.json, see
// BORROWED.md), Exit 12N's own presets from the 2026-10-23 meeting (the placeable
// things a city-builder would offer, and "create your own"), and per-type drawing
// defaults. Standards and sources for the numbers are tabulated in this folder's README.md.
import hierarchy from "./nyc-proposal-types.json";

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
  color: string;
}

export const WIDTH_LIMITS: Record<Kind, { min: number; max: number }> = {
  line: { min: 0.3, max: 30 },
  point: { min: 0.3, max: 40 },
};

export function clampWidth(kind: Kind, w: number): number {
  const { min, max } = WIDTH_LIMITS[kind];
  return Math.min(max, Math.max(min, w));
}

export function slug(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

// Colours by family (see README for the standards behind them).
const BIKE_GREEN = "#00a650";   // FHWA IA-14 green-coloured pavement, "daylight green"
const BUS_RED = "#b5523c";      // NYC DOT terra-cotta bus-lane red
const PED_WHITE = "#f5f5f5";    // crosswalk / sidewalk markings
const SAFETY_ORANGE = "#ff8a1e";
const SIGNAL_YELLOW = "#ffd500";
const TREE_OLIVE = "#6f9b2c";
const FURNITURE_PURPLE = "#8e44ad";
const ACCESS_BLUE = "#1e88e5";
const PLACE_PINK = "#e91e63";
const PLAY_TEAL = "#00897b";
const FOOD_RED = "#e53935";
const PATH_SAND = "#c9b48a";
const CUSTOM_GREY = "#9e9e9e";

interface Defaults { widthM: number; shape?: Shape; color: string }
const DEFAULTS: Record<string, Defaults> = {
  // lines (City Edit "route")
  "add-protected-bike-lane": { widthM: 1.8, color: BIKE_GREEN },
  "add-bike-lane": { widthM: 1.5, color: BIKE_GREEN },
  "add-bus-lane": { widthM: 3.35, color: BUS_RED },
  "add-crosswalk": { widthM: 3.0, color: PED_WHITE },
  "add-traffic-calming": { widthM: 3.0, color: SAFETY_ORANGE },
  "lower-speed-limit": { widthM: 3.0, color: SAFETY_ORANGE },
  "widen-sidewalk": { widthM: 1.5, color: PED_WHITE },
  "improve-sidewalk": { widthM: 1.5, color: PED_WHITE },
  "fix-broken-sidewalk": { widthM: 1.5, color: PED_WHITE },
  "improve-accessibility": { widthM: 1.5, color: ACCESS_BLUE },
  "add-tree-lined-street": { widthM: 1.5, color: TREE_OLIVE },
  // points
  "add-tree": { widthM: 1.5, shape: "circle", color: TREE_OLIVE },
  "add-planter-boxes": { widthM: 1.0, shape: "square", color: TREE_OLIVE },
  "add-bench": { widthM: 1.8, shape: "square", color: FURNITURE_PURPLE },
  "add-bus-shelter": { widthM: 4.0, shape: "square", color: BUS_RED },
  "add-bike-parking": { widthM: 1.0, shape: "square", color: BIKE_GREEN },
  "add-citibike-station": { widthM: 8.0, shape: "square", color: BIKE_GREEN },
  "fix-dangerous-intersection": { widthM: 25, shape: "circle", color: SAFETY_ORANGE },
  "add-pedestrian-signal": { widthM: 3.0, shape: "circle", color: SIGNAL_YELLOW },
  "add-audible-pedestrian-signal": { widthM: 3.0, shape: "circle", color: SIGNAL_YELLOW },
  "fix-signal-timing": { widthM: 3.0, shape: "circle", color: SIGNAL_YELLOW },
  "extend-crossing-time": { widthM: 3.0, shape: "circle", color: SIGNAL_YELLOW },
  "ban-turn-on-red": { widthM: 3.0, shape: "circle", color: SAFETY_ORANGE },
  "add-intersection-lighting": { widthM: 3.0, shape: "circle", color: SIGNAL_YELLOW },
  "daylight-this-corner": { widthM: 6.0, shape: "square", color: SAFETY_ORANGE },
  "add-curb-extension": { widthM: 6.0, shape: "square", color: PED_WHITE },
  "add-raised-crosswalk": { widthM: 6.0, shape: "square", color: PED_WHITE },
  "add-pedestrian-refuge-island": { widthM: 2.0, shape: "square", color: PED_WHITE },
  "add-pedestrian-plaza": { widthM: 20, shape: "circle", color: PLACE_PINK },
  "street-redesign": { widthM: 30, shape: "circle", color: PLACE_PINK },
  "add-pedestrian-bridge": { widthM: 10, shape: "circle", color: ACCESS_BLUE },
  "add-curb-cut": { widthM: 1.5, shape: "square", color: ACCESS_BLUE },
  "fix-curb-cut": { widthM: 1.5, shape: "square", color: ACCESS_BLUE },
  "add-tactile-paving": { widthM: 1.5, shape: "square", color: ACCESS_BLUE },
  "add-subway-elevator": { widthM: 3.0, shape: "square", color: ACCESS_BLUE },
  "fix-broken-elevator": { widthM: 3.0, shape: "square", color: ACCESS_BLUE },
  "add-accessible-parking-space": { widthM: 2.5, shape: "square", color: ACCESS_BLUE },
  "clear-sidewalk-obstruction": { widthM: 2.0, shape: "circle", color: ACCESS_BLUE },
  // Exit 12N's own presets
  "food-truck": { widthM: 7.0, shape: "square", color: FOOD_RED },
  "add-seating": { widthM: 5.0, shape: "circle", color: FURNITURE_PURPLE },
  "ping-pong-table": { widthM: 5.0, shape: "square", color: PLAY_TEAL },
  "skate-park": { widthM: 20, shape: "square", color: PLAY_TEAL },
  "add-a-path": { widthM: 2.0, color: PATH_SAND },
  "create-your-own": { widthM: 6.0, shape: "circle", color: CUSTOM_GREY },
};

/** Exit 12N's own presets, beyond City Edit's list: what the meeting wanted to place ("food trucks,
 *  seating, ping-pong tables"; "a skate park"), a footpath, and "create your own", which takes a name. */
const EXIT12N_PRESETS: CityEditVoteType[] = [
  { id: "x01", label: "Food truck", kind: "point", description: "A food truck or a food cart parked here." },
  { id: "x02", label: "Add seating", kind: "point", description: "Movable tables and chairs." },
  { id: "x03", label: "Ping-pong table", kind: "point", description: "An outdoor table-tennis table." },
  { id: "x04", label: "Skate park", kind: "point", description: "A skate park or skate spot." },
  { id: "x05", label: "Add a path", kind: "route", description: "A footpath for people walking." },
  { id: "x06", label: "Create your own", kind: "point", description: "Anything else: give it a name." },
];

const FALLBACK: Record<Kind, Defaults> = {
  line: { widthM: 3.0, color: "#9e9e9e" },
  point: { widthM: 3.0, shape: "circle", color: "#9e9e9e" },
};

interface CityEditVoteType { id: string; label: string; kind: "point" | "route"; description: string }

function voteTypes(): CityEditVoteType[] {
  const root = (hierarchy as { root: { children?: { vote_types: CityEditVoteType[] }[]; vote_types?: CityEditVoteType[] } }).root;
  return [...(root.children ?? []).flatMap((g) => g.vote_types), ...(root.vote_types ?? []), ...EXIT12N_PRESETS];
}

export const PROPOSAL_TYPES: ProposalType[] = voteTypes().map((v) => {
  const kind: Kind = v.kind === "route" ? "line" : "point";
  const id = slug(v.label);
  const d = DEFAULTS[id] ?? FALLBACK[kind];
  return { id, cityEditId: v.id, label: v.label, description: v.description, kind, defaultWidthM: d.widthM, shape: d.shape ?? "circle", color: d.color };
});

export const TYPES_BY_ID: ReadonlyMap<string, ProposalType> = new Map(PROPOSAL_TYPES.map((t) => [t.id, t]));

export function typesOfKind(kind: Kind): ProposalType[] {
  return PROPOSAL_TYPES.filter((t) => t.kind === kind);
}

/** The preset a place has no object for: the person names it (Submission.label). */
export const CUSTOM_TYPE_ID = "create-your-own";

/** The place menu's order: the meeting's placeable things first, City Edit's other point types after,
 *  "create your own" last. */
const PLACE_FIRST = ["add-tree", "add-bench", "add-seating", "food-truck", "ping-pong-table", "skate-park", "add-planter-boxes", "add-intersection-lighting", "add-bus-shelter"];
export const PLACE_PRESETS: ProposalType[] = [
  ...PLACE_FIRST.map((id) => TYPES_BY_ID.get(id)!).filter(Boolean),
  ...typesOfKind("point").filter((t) => !PLACE_FIRST.includes(t.id) && t.id !== CUSTOM_TYPE_ID),
  TYPES_BY_ID.get(CUSTOM_TYPE_ID)!,
];

/** What a drawing is called: its own name for create-your-own, else its type's label. */
export function nameOf(s: { typeId: string; label?: string | null }): string {
  if (s.typeId === CUSTOM_TYPE_ID && s.label?.trim()) return s.label.trim();
  return TYPES_BY_ID.get(s.typeId)?.label ?? s.typeId.replace(/-/g, " ");
}

/** The pre-selected type when switching to a drawing kind. */
export function defaultTypeFor(kind: Kind): ProposalType {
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
  [/fountain|water/, "waterfront"],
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
