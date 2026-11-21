// Start every download the first look needs at the moment the page's script runs, not when a step first asks for it. The
// ground used to ask one file after another (the grid's description, its heights, the next grid's, the study areas), then the
// photos, then, after the first frame, the textures, the streets and the structures, so for the first ten seconds on a phone the
// connection sat idle between requests while the screen waited. Now the connection is busy from the start, in two waves: what
// the ground is built from goes first and alone (so building it, the slow part on a phone, starts as early as it can), then
// everything else, and each step takes what has come (15-read-the-data-files' `downloadEarly`). The photos and textures are
// images, started the way a page preloads one: the browser holds the request and the step's own request for the same address
// joins it.
import { COMPACT_STARTUP, GROUND_PHOTO, GROUND_DATA_URL, SCAN_DATA_URL, downloadEarly, groundFileList } from "./15-read-the-data-files";
import { streetWireName } from "./22-restore-street-buffers";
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
export const GROUND_FILES = groundFileList();

/** A grid's description says which files hold its heights and its photo, and which coarser grids go with it: start those as
 *  soon as it is in (the same choices 20-load-the-ground makes). Resolves when its heights have come for Exit 12N;
 *  other areas also await the photos. A failed file is reported by the step that needs it. */
function startTheGrid(metaFile: string): Promise<unknown> {
  return downloadEarly(GROUND_DATA_URL + metaFile, "high").then((d): Promise<unknown> => {
    if (d.status !== 200 || d.type.includes("text/html")) return Promise.resolve();
    const m = JSON.parse(new TextDecoder().decode(d.bytes)) as { heightsFile: string; int16?: { file: string }; orthoFile: string; orthoWebFile?: string; coarserFiles?: string[] };
    const heights = downloadEarly(GROUND_DATA_URL + (m.int16 ? `${m.int16.file}.gz` : m.heightsFile), "high");
    if (!GROUND_PHOTO) return Promise.allSettled([heights, ...(m.coarserFiles ?? []).map(startTheGrid)]);
    // the photo as the step's loader asks for it (three's loaders ask anonymously), so the two requests are one
    const photo = new Image(), came = new Promise<void>((resolve) => { photo.onload = photo.onerror = () => { const i = held.indexOf(photo); if (i >= 0) held.splice(i, 1); resolve(); }; });
    photo.crossOrigin = "anonymous";
    photo.src = GROUND_DATA_URL + (m.orthoWebFile ?? m.orthoFile);
    held.push(photo); // kept until it has come, so the request is not let go before the step's own joins it
    // A smaller height download can finish before the photo's load event.
    // Building terrain then delays that event: waiting for it would hold the
    // second wave behind CPU work, and even start duplicate late preloads.
    // The curtain still waits for decoded photos before revealing the map.
    return Promise.allSettled(!COMPACT_STARTUP
      ? [heights, came, ...(m.coarserFiles ?? []).map(startTheGrid)]
      : [heights, ...(m.coarserFiles ?? []).map(startTheGrid)]);
  }).catch(() => { /* the step that needs it says so */ });
}

/** The second wave goes at the latest this long after the first, whatever has come. */
const SECOND_WAVE_AFTER_MS = 8000;

/** Start the downloads, in two waves: what the ground is built from (the grids' heights and photos, the study areas) first and
 *  alone, then everything else the first look needs. Alone on the connection the first arrives sooner, so building the ground
 *  (the slow part on a phone) starts while the second is still coming, instead of everything arriving together at the end. The
 *  second goes as soon as the first has come. (Three waves, the streets before the structures, measured no better.) Safe to
 *  call more than once. */
export function startTheDownloads(): void {
  if (started) return;
  started = true;
  const first = Promise.allSettled([startTheGrid("heights.json"), downloadEarly(GROUND_DATA_URL + "region.json", "high")]);
  const second = () => {
    for (const f of GROUND_FILES.slice(1)) void downloadEarly(GROUND_DATA_URL + f, "low");
    for (const f of SCAN_FILES) void downloadEarly(SCAN_DATA_URL + (COMPACT_STARTUP && import.meta.env.PROD ? streetWireName(f) : f), "low");
    void startTheTextures();
    startTheTreeModels();
  };
  void Promise.race([first, new Promise((resolve) => setTimeout(resolve, SECOND_WAVE_AFTER_MS))]).then(second);
}
let started = false;
