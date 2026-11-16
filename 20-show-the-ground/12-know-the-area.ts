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

/** areas/<key>.json: what the page takes from it (the pipelines read the rest). */
export const areaSchema = z.object({
  key: z.string(),
  name: z.string(),
  /** What the toolbar's logo says (the name, when absent). */
  shortName: z.string().optional(),
  views: z.record(z.string(), pose).refine((v) => "start" in v, "an area's views name a `start`"),
  /** The ids of the proposal types the Add menu offers (40-vote-on-proposals/10-define-proposal-types.ts); absent, all of them. */
  placeable: z.array(z.string()).optional(),
  /** Types of its own, and the families they group under in the hotspots. */
  types: z.array(areaType).optional(),
  families: z.array(areaFamily).optional(),
  /** Whether the things that are one real object (a bench, a fountain, a bin, a sign: the FIXED_SIZE_TYPES of
   *  40-vote-on-proposals/10-define-proposal-types.ts) are placed at the type's own size here, never resized, and read back at
   *  it. Absent, every point is sized by hand and a stored size is never changed: Exit 12N. */
  fixedSizes: z.boolean().optional(),
  /** Whether a first visit is asked what to call it (80-ask-your-name.ts). Absent, nobody is asked: Exit 12N. */
  askName: z.boolean().optional(),
  /** One-line help the page shows where it matters. */
  help: z.record(z.string(), z.string()).optional(),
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
