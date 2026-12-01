// The area the page is built for. Exit 12N when nothing says otherwise; with EXIT12N_AREA set when vite starts
// (vite.config.ts hands it on as VITE_AREA) an area from 10-fetch-the-ground/areas: its own data folders, its own
// first view, its own menu. Both pipelines write the same folders (10-fetch-the-ground/05-pick-the-area.py), so the
// viewer and the data cannot disagree about where an area's files are. The area's file is bundled with the page (it is
// a few lines), so what it says is there from the first line that runs.
import { z } from "zod";
import { DATA_ROOT } from "./13-know-the-build";

/** The area's key (the name of its file in 10-fetch-the-ground/areas), or "" for Exit 12N. */
export const AREA_KEY: string = ((import.meta.env.VITE_AREA as string | undefined) ?? "").trim();

/** A step's data folder as a URL under the build's root (the base path; in a published page, wherever the loader found the build): `<step>/data/` for Exit 12N, `<step>/data/<key>/` for an area. */
export function dataUrl(step: string, key: string = AREA_KEY, base: string = DATA_ROOT): string {
  return `${base}${step}/data/${key ? `${key}/` : ""}`;
}

/** Exit 12N's browser sees conservative compact copies; other areas keep their original files. */
export function groundViewName(file: "site.json" | "streets.json", key: string = AREA_KEY): string {
  return key ? file : file.replace(".json", "-view.json");
}

const pose = z.object({ x: z.number(), y: z.number(), headingDeg: z.number(), distance: z.number().positive() });
/** One named view, in local metres like the camera rig's `Pose`: the focus, the bearing from it to the camera, the distance. */
export type AreaView = z.infer<typeof pose>;

/** A type only this area offers (the area's file lists them; Exit 12N's list never sees them): a report pin, no model of a building. */
const areaType = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/), label: z.string(), description: z.string(), kind: z.literal("point"),
  widthM: z.number().positive(), shape: z.enum(["circle", "square"]),
  /** Drawn as a pin (a post with a coloured head) rather than a model. */
  pin: z.boolean().optional(),
  /** Takes one photo (the card's Add a photo; 40-vote-on-proposals/42-keep-the-photos.py). */
  photo: z.boolean().optional(),
  /** Placed on the nearest tree within a few metres, when there is one. */
  snapToTree: z.boolean().optional(),
});
export type AreaType = z.infer<typeof areaType>;
const areaFamily = z.object({ id: z.string(), label: z.string(), hue: z.number(), keywords: z.array(z.string()).optional(), types: z.record(z.string(), z.array(z.string())) });

/** The features of the panel+phases round (2026-11-19), each a switch an area turns on by name; and `oneBar` (2026-11-20): every
 *  control in the one top bar, the hamburger beside the name, and one cluster on the map (71-keep-one-bar.ts). */
export const FEATURE_NAMES = ["panel", "suggestInstead", "accounts", "multiSelect", "jointVotes", "phases", "topMap", "undoFlight", "conditionalMarker", "oneBar"] as const;
export type FeatureName = (typeof FEATURE_NAMES)[number];
export type Features = Record<FeatureName, boolean>;
const featuresSchema = z.object(Object.fromEntries(FEATURE_NAMES.map((n) => [n, z.boolean().optional()])) as Record<FeatureName, z.ZodOptional<z.ZodBoolean>>).strict();

/** The top map's three switches (45-choose-the-top-map): which votes a phase's ranking counts (all up to it, or only its
 *  own), when a joint vote counts (once a co-member is on the map, or at once), and whether phases stack or pool. */
export type PhaseVotes = "upto" | "exact";
export type GhostRule = "after" | "always";
export type PhaseRule = "stack" | "pool";
export interface TopMapSwitches { phaseVotes: PhaseVotes; ghosts: GhostRule; phases: PhaseRule }
const topMapSchema = z.object({ phaseVotes: z.enum(["upto", "exact"]).optional(), ghosts: z.enum(["after", "always"]).optional(), phases: z.enum(["stack", "pool"]).optional() }).strict();

/** areas/<key>.json: what the page takes from it (the pipelines read the rest). */
export const areaSchema = z.object({
  key: z.string(),
  /** Turn-based filtering; off on Exit 12N, explicit per area to preserve existing sites. */
  turnBased: z.boolean().optional(),
  renderProfile: z.enum(["exit12n", "legacy"]).optional(),
  name: z.string(),
  /** What the toolbar's logo says (the name, when absent). */
  shortName: z.string().optional(),
  views: z.record(z.string(), pose).refine((v) => "start" in v, "an area's views name a `start`"),
  /** The ids of the proposal types the Add menu offers (40-vote-on-proposals/10-define-proposal-types.ts); absent, all of them. */
  placeable: z.array(z.string()).optional(),
  /** Types of its own, and the families they group under. */
  types: z.array(areaType).optional(),
  families: z.array(areaFamily).optional(),
  /** Whether the things that are one real object (a bench, a fountain, a bin, a sign: the FIXED_SIZE_TYPES of
   *  40-vote-on-proposals/10-define-proposal-types.ts) are placed at the type's own size here, never resized, and read back at
   *  it. Absent, every point is sized by hand and a stored size is never changed: Exit 12N. */
  fixedSizes: z.boolean().optional(),
  /** Whether a first visit is asked what to call it (80-ask-your-name.ts). Absent, nobody is asked: Exit 12N. */
  askName: z.boolean().optional(),
  /** Whether a first visit is welcomed with the plate "Tap anywhere on the map to add a proposal" (83-welcome-the-first-visit.ts). Absent, no:
   *  the plate is Exit 12N's (the page with no area file), whose `welcomesThisSite` says yes. */
  welcome: z.boolean().optional(),
  /** One-line help the page shows where it matters. */
  help: z.record(z.string(), z.string()).optional(),
  /** The panel+phases round's features this area turns on; absent, every one is off (Riverside). Exit 12N has them all. */
  features: featuresSchema.optional(),
  /** How much the ground's heights are stretched (19-exaggerate-the-heights); absent, Exit 12N's. */
  verticalExaggeration: z.number().min(1).max(3).optional(),
  /** Whether the ground carries contour lines (40-drape-the-ortho); absent, yes. */
  contours: z.boolean().optional(),
  /** This area's defaults for the top map's switches (absent: Eric's answers). */
  topMap: topMapSchema.optional(),
}).passthrough();
export type Area = z.infer<typeof areaSchema>;

const FILES = import.meta.glob<unknown>("../10-fetch-the-ground/areas/*.json", { eager: true, import: "default" });

/** The area named, parsed from its file; a key with no file, or a file that does not fit, is an error that says which. */
export function areaOf(key: string, files: Record<string, unknown> = FILES): Area | null {
  if (!key) return null;
  const file = Object.entries(files).find(([path]) => path.endsWith(`/areas/${key}.json`))?.[1];
  if (file === undefined) throw new Error(`VITE_AREA=${key}: no 10-fetch-the-ground/areas/${key}.json`);
  const got = areaSchema.safeParse(file);
  if (!got.success) throw new Error(`areas/${key}.json does not fit: ${got.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")}`);
  return got.data;
}

/** The area this page is for, or null for Exit 12N. */
export const AREA: Area | null = areaOf(AREA_KEY);

/** Exit 12N's shared features, with turn-based filtering disabled. The circle that marks a conditional vote came on with the pins of 2026-11-21: a
 *  pin wears it on the map, so the panel's mark agrees. */
export const EXIT12N_FEATURES: Features = ({ ...Object.fromEntries(FEATURE_NAMES.map((n) => [n, true])), phases: false }) as Features;

/** Shared interface features; turn filtering is a per-site policy. Eric, 11/24: "Riverside must have exactly the
 *  same menus and functionality as Exit 12N"; an area differs only by its extent and its catalogue. An area file's
 *  `features` remains readable for old files; `turnBased` is the explicit site policy. */
export function featuresOf(area: Area | null): Features {
  return { ...EXIT12N_FEATURES, phases: area ? area.turnBased ?? true : false };
}
/** This page's features. */
export const FEATURES: Features = featuresOf(AREA);

/** The top map's switches: Eric's answers (votes up to the phase, joint votes pending, phases stacked), then the area's
 *  defaults, then the address's `phaseVotes`, `ghosts` and `phases` (a value not known is ignored). */
export function topMapSwitchesOf(area: Area | null, search: string): TopMapSwitches {
  const out: TopMapSwitches = { phaseVotes: "upto", ghosts: "after", phases: "stack", ...area?.topMap };
  const q = new URLSearchParams(search);
  const phaseVotes = q.get("phaseVotes"), ghosts = q.get("ghosts"), phases = q.get("phases");
  if (phaseVotes === "upto" || phaseVotes === "exact") out.phaseVotes = phaseVotes;
  if (ghosts === "after" || ghosts === "always") out.ghosts = ghosts;
  if (phases === "stack" || phases === "pool") out.phases = phases;
  return featuresOf(area).phases ? out : { ...out, phaseVotes: "upto", phases: "pool" };
}

/** Shared render and loading profile; existing areas retain their published assets unless explicitly changed. */
export function exit12nProfileOf(area: Pick<Area, "renderProfile"> | null): boolean { return !area || area.renderProfile === "exit12n"; }
export const EXIT12N_PROFILE = exit12nProfileOf(AREA);
