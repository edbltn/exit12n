// Start every download the first look needs at the moment the page's script runs, not when a step first asks for it. The
// ground used to ask one file after another (the grid's description, its heights, the next grid's, the study areas), then the
// photos, then, after the first frame, the textures, the streets and the structures, so for the first ten seconds on a phone the
// connection sat idle between requests while the screen waited. Now the connection is busy from the start: what the ground
// needs first goes at high priority, the rest behind it, and each step takes what has come (15-read-the-data-files'
// `downloadEarly`). The photos and textures are images, started the way a page preloads one: the browser holds the request
// and the step's own request for the same address joins it.
import { GROUND_DATA_URL, SCAN_DATA_URL, downloadEarly } from "./15-read-the-data-files";
import { startTheTextures } from "./42-texture-the-surfaces";
import { startTheTreeModels } from "./55-raise-the-structures";

/** The photos being fetched. */
const held: HTMLImageElement[] = [];

/** Every data file of step 15's scan the first look reads, by name in the scan's folder. */
export const SCAN_FILES = [
  "scan.json", "trees-web.json", "trees.i16.gz", "buildings-web.json", "buildings.i16.gz", "decks.json", "piers.json",
  "surfaces-ground.json", "surfaces-ground.i16.gz", "surfaces-ground.u16.gz", "surfaces-lines.json", "surfaces-lines.i16.gz", "surfaces-lines.u16.gz", "street-names.json",
] as const;
/** And of the ground's folder, besides the two grids (whose files are named inside their descriptions). */
export const GROUND_FILES = ["region.json", "site.json", "streets.json"] as const;

/** A grid's description says which files hold its heights and its photo, and which coarser grids go with it: start those as
 *  soon as it is in (the same choices 20-load-the-ground makes). Anything unexpected is left for that step to say. */
function startTheGrid(metaFile: string): void {
  void downloadEarly(GROUND_DATA_URL + metaFile, "high").then((d) => {
    if (d.status !== 200 || d.type.includes("text/html")) return;
    const m = JSON.parse(new TextDecoder().decode(d.bytes)) as { heightsFile: string; int16?: { file: string }; orthoFile: string; orthoWebFile?: string; coarserFiles?: string[] };
    void downloadEarly(GROUND_DATA_URL + (m.int16 ? `${m.int16.file}.gz` : m.heightsFile), "high");
    // the photo as the step's loader asks for it (three's loaders ask anonymously), so the two requests are one
    const url = GROUND_DATA_URL + (m.orthoWebFile ?? m.orthoFile), photo = new Image();
    photo.crossOrigin = "anonymous";
    const letGo = () => { const i = held.indexOf(photo); if (i >= 0) held.splice(i, 1); };
    photo.onload = photo.onerror = letGo;
    photo.src = url;
    held.push(photo); // kept until it has come, so the request is not let go before the step's own joins it
    for (const coarser of m.coarserFiles ?? []) startTheGrid(coarser);
  }).catch(() => { /* the step that needs it says so */ });
}

/** Start the downloads. Safe to call more than once. */
export function startTheDownloads(): void {
  startTheGrid("heights.json");
  void downloadEarly(GROUND_DATA_URL + "region.json", "high");
  for (const f of GROUND_FILES.slice(1)) void downloadEarly(GROUND_DATA_URL + f, "low");
  for (const f of SCAN_FILES) void downloadEarly(SCAN_DATA_URL + f, "low");
  void startTheTextures();
  startTheTreeModels();
}
