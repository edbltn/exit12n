// What is already in a park area, as things the Select tool can pick (65): its sports facilities (courts, fields, tracks,
// cross-checked across OpenStreetMap, NYC Parks' athletic facilities and the planimetrics) and the buildings inside the park
// (comfort stations, Parks buildings, monuments; the Drive's apartment houses are not in it). Both come from
// 10-fetch-the-ground/data/<area>/in-the-park.json (57-find-what-is-in-the-park.py). A facility is a court of its sport, so
// it stands as the court object and takes the same votes as any court; a building is a thing of its own kind, removed
// by a vote, never moved. Exit 12N has no such file and none of this runs.
import { z } from "zod";
import { AREA_KEY } from "@show-the-ground/12-know-the-area";
import { GROUND_DATA_URL, fetchOptionalJson } from "@show-the-ground/15-read-the-data-files";
import type { Ground } from "@show-the-ground/00-show-the-ground";
import { courtKindOfSport } from "@vote-on-proposals/15-model-each-proposal";
import { areaThing, type Thing } from "./65-pick-what-is-there";

const xy = z.tuple([z.number(), z.number()]);
const source = z.object({ source: z.string(), ref: z.string(), detail: z.string().nullable().optional(), sport: z.string().optional() });
export const inTheParkSchema = z.object({
  origin: z.object({ lat: z.number(), lon: z.number() }),
  answered: z.record(z.string(), z.string()),
  report: z.unknown(),
  facilities: z.array(z.object({
    id: z.string(), sport: z.string(), label: z.string(), name: z.string().nullable(), place: z.string().nullable(), surface: z.string().nullable(),
    ring: z.array(xy).min(3), sources: z.array(source).min(1),
  })),
  buildings: z.array(z.object({
    id: z.string(), name: z.string().nullable(), use: z.string(), heightM: z.number().nullable(), builtYear: z.number().nullable(),
    ring: z.array(xy).min(3), sources: z.array(source).min(1),
  })),
});
export type InTheParkFile = z.infer<typeof inTheParkSchema>;

export { courtKindOfSport };

const SOURCE_WORDS: Record<string, string> = { parks: "NYC Parks athletic facilities", planimetrics: "NYC planimetrics", osm: "OpenStreetMap", footprints: "NYC building footprints" };
const words = (list: string[]) => (list.length <= 1 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`);

/** Where a thing in the park was found, in words, each source once: "NYC Parks athletic facilities and OpenStreetMap",
 *  "OpenStreetMap only" for a facility only one source shows, "NYC building footprints (BIN 1089101) and OpenStreetMap". */
export function sourcesLine(t: Pick<Thing, "kind" | "sources">): string {
  const seen: string[] = [];
  for (const s of t.sources ?? []) if (!seen.includes(s.source)) seen.push(s.source);
  const named = seen.map((k) => {
    const ref = k === "footprints" ? t.sources?.find((s) => s.source === k)?.ref : null;
    return `${SOURCE_WORDS[k] ?? k}${ref ? ` (${ref})` : ""}`;
  });
  return t.kind === "court" && named.length === 1 ? `${named[0]} only` : words(named);
}

export function facilityThing(f: InTheParkFile["facilities"][number]): Thing {
  const t = areaThing("court", f.ring);
  // a tennis court whose surface is clay (NYC Parks' "Tennis, Clay", OpenStreetMap's surface=clay) is a clay tennis court (Eric, 2026-11-16)
  const clay = f.sport === "tennis" && f.surface?.toLowerCase() === "clay";
  return { ...t, label: clay ? "clay tennis court" : f.label.toLowerCase(), name: f.name, sport: f.sport, place: f.place ?? undefined, surface: f.surface ?? undefined, sources: f.sources };
}

export function buildingThing(b: InTheParkFile["buildings"][number]): Thing {
  const t = areaThing("building", b.ring);
  return { ...t, label: b.use.toLowerCase(), name: b.name, use: b.use, builtYear: b.builtYear ?? undefined, heightM: b.heightM ?? undefined, sources: b.sources };
}

/** The file's facilities and buildings as things, those on the board only. */
export function thingsFromTheParkFile(file: InTheParkFile, onBoard: (x: number, y: number) => boolean): Thing[] {
  const out: Thing[] = [];
  for (const f of file.facilities) { const t = facilityThing(f); if (onBoard(t.x, t.y)) out.push(t); }
  for (const b of file.buildings) { const t = buildingThing(b); if (onBoard(t.x, t.y)) out.push(t); }
  return out;
}

/** The park's things from its file; none when there is no file (an area not yet run through step 10). */
export async function loadParkThings(ground: Ground): Promise<Thing[]> {
  if (!AREA_KEY) return []; // Exit 12N has no such file and its build does not carry one: no request at all
  const file = await fetchOptionalJson(GROUND_DATA_URL + "in-the-park.json", inTheParkSchema);
  return file ? thingsFromTheParkFile(file, (x, y) => ground.region.contains(x, y)) : [];
}
