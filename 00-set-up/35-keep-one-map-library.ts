// One library draws every area's map. Exit 12N and the park areas (10-fetch-the-ground/areas/*.json) build their ground, their
// textures, their shaders, their streets and their structures from the same modules; an area is its file (origin, outlines'
// sources, views, menu, types) and its data folder (data/<key>/), nothing else. This finds the ways that could fail: a
// module copied for one area, a file named for an area, a map module that knows an area's key, and a ground or texture module that
// reads the area setting at all. The test beside it runs it over the tree, so a fork fails the suite.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/** The folders that make a map: the viewer's ground and the fetch and scan steps it is built from. */
export const MAP_FOLDERS = ["20-show-the-ground", "10-fetch-the-ground", "15-scan-the-structures"];

/** The only files in the map folders that may read the area setting (the area setting's own reader, the viewer's data URLs and
 *  first views, and the pipeline's entry points that choose the data folder and the study-area builder): none of them
 *  draws or shades the ground. */
export const MAY_READ_THE_AREA = new Set([
  "20-show-the-ground/85-credit-the-sources.ts", // the area file supplies source attribution, not rendering behavior
  "20-show-the-ground/12-know-the-area.ts", // the area's file, its data URLs
  "20-show-the-ground/15-read-the-data-files.ts", // where the data folders are
  "20-show-the-ground/00-show-the-ground.ts", // the area's named views (a camera pose, not a shader)
  "20-show-the-ground/55-raise-the-structures.ts", // Exit 12N's requested low-poly tree profile; Riverside keeps its existing models
  "10-fetch-the-ground/05-pick-the-area.py", // the one Python reader of EXIT12N_AREA
  "10-fetch-the-ground/10-measure-in-local-metres.py", // the origin
  "10-fetch-the-ground/00-fetch-the-ground.py", // the data folder and which study-area builder
  "10-fetch-the-ground/58-gather-montreal.py", // a clipped source-data entry point, using shared serializers
  "10-fetch-the-ground/47-draw-the-park-area.py", // a park area's outline (Exit 12N's is 40-draw-the-study-areas.py)
  "15-scan-the-structures/00-scan-the-structures.py", // the data folder
  "15-scan-the-structures/05-lay-the-scan-grid.py", // the scan box
  "20-show-the-ground/70-lay-out-the-chrome.ts", // the panel+phases round's feature switches: the panel, or the windows
  "20-show-the-ground/80-ask-your-name.ts", // the panel+phases round's feature switches: the sign-in row
  "20-show-the-ground/19-exaggerate-the-heights.ts", // the area's vertical exaggeration and whether it has contour lines (one number, one switch)
]);

const SOURCE = /\.(ts|py|css|glsl|mjs|sh)$/;
const SKIP_DIRS = new Set(["node_modules", "data", "areas", ".venv", "dist", "__pycache__", "fonts", "models", "textures"]);
const isTest = (f: string) => /\.test\.(ts|py)$/.test(f);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}

/** The keys of the areas in 10-fetch-the-ground/areas. */
export function areaKeys(root: string): string[] {
  const dir = join(root, "10-fetch-the-ground", "areas");
  return existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, "")) : [];
}

/** Every way the map code has forked for an area, as sentences; none when there is one library. */
export function areaForks(root: string, keys: string[] = areaKeys(root)): string[] {
  const found: string[] = [];
  const files = MAP_FOLDERS.filter((d) => existsSync(join(root, d))).flatMap((d) => walk(join(root, d))).filter((f) => SOURCE.test(f));
  const seen = new Map<string, string>();
  for (const f of files) {
    const rel = relative(root, f);
    const text = readFileSync(f, "utf8");
    for (const k of keys) {
      const word = k.split("-")[0]!; // "riverside"
      if (rel.toLowerCase().includes(word)) found.push(`${rel}: a file named for the area ${k}`);
      if (!isTest(rel) && text.includes(k)) found.push(`${rel}: names the area ${k} (the area is its file and its data folder, not code)`);
    }
    if (!isTest(rel) && !MAY_READ_THE_AREA.has(rel) && /EXIT12N_AREA|VITE_AREA|12-know-the-area|pick_the_area|current_area/.test(text)) {
      found.push(`${rel}: reads the area setting, and is not one of the files that may (${[...MAY_READ_THE_AREA].length} listed in 35-keep-one-map-library.ts)`);
    }
    if (!isTest(rel) && text.length > 600) {
      const h = createHash("sha1").update(text.replace(/\s+/g, " ")).digest("hex");
      const twin = seen.get(h);
      if (twin) found.push(`${rel}: a copy of ${twin}`); else seen.set(h, rel);
    }
  }
  return found;
}

/** The interface's folders: what a visitor presses, reads and is told. */
export const INTERFACE_FOLDERS = ["20-show-the-ground", "30-draw-proposals", "40-vote-on-proposals", "55-show-the-proposals"];

/** The only interface files that may read the area. Each takes something an area's file says: its name (the page's
 *  title and logo, the name a place is called by), its views, its vote types and their help. None of them decides how
 *  a control looks or what a gesture does: those are the same for every area. */
export const INTERFACE_MAY_READ_THE_AREA = new Set([
  "05-start-the-app.ts", // the page's title and logo
  "20-show-the-ground/85-credit-the-sources.ts", // the area file supplies source attribution, not rendering behavior
  "20-show-the-ground/12-know-the-area.ts", // the area's file
  "20-show-the-ground/15-read-the-data-files.ts", // where the data folders are
  "20-show-the-ground/00-show-the-ground.ts", // the area's named views
  "20-show-the-ground/55-raise-the-structures.ts", // shared tree renderer selects the requested model profile
  "30-draw-proposals/60-show-the-drawing-chrome.ts", // a type's one-line help
  "30-draw-proposals/66-find-the-park-things.ts", // the area's report pins
  "30-draw-proposals/86-visit-the-proposals.ts", // what the place is called in a shared link
  "40-vote-on-proposals/10-define-proposal-types.ts", // the area's vote types
  "40-vote-on-proposals/12-group-the-types.ts", // and the families they group under
  "40-vote-on-proposals/13-serve-by-persona.ts", // the neighbours the area has (its personas file), whom its types serve
  "20-show-the-ground/70-lay-out-the-chrome.ts", // the panel+phases round's feature switches: the panel, or the windows
  "20-show-the-ground/80-ask-your-name.ts", // the panel+phases round's feature switches: the sign-in row
  "20-show-the-ground/19-exaggerate-the-heights.ts", // the area's vertical exaggeration and whether it has contour lines (one number, one switch)
  "30-draw-proposals/00-draw-proposals.ts", // the panel+phases round's feature switches, and the area's top-map switches
]);

/** Every way the interface has forked for an area, as sentences: a stylesheet rule keyed to the area (`data-area`) or a
 *  file outside the list that reads the area. None when one interface serves every area. */
export function interfaceForks(root: string): string[] {
  const found: string[] = [];
  const files = [
    ...INTERFACE_FOLDERS.filter((d) => existsSync(join(root, d))).flatMap((d) => walk(join(root, d))),
    ...["05-start-the-app.ts", "index.html"].map((f) => join(root, f)).filter((f) => existsSync(f)),
  ].filter((f) => /\.(ts|css|html)$/.test(f) && !isTest(f));
  for (const f of files) {
    const rel = relative(root, f);
    const text = readFileSync(f, "utf8");
    if (/\.css$/.test(f) && /\[data-area/.test(text)) found.push(`${rel}: a rule keyed to the area (size controls by the device's pointer, not by the area)`);
    if (/\.ts$/.test(f) && !INTERFACE_MAY_READ_THE_AREA.has(rel) && /12-know-the-area|\bAREA(_KEY)?\b/.test(text)) {
      found.push(`${rel}: reads the area, and is not one of the files that may (${INTERFACE_MAY_READ_THE_AREA.size} listed in 35-keep-one-map-library.ts)`);
    }
  }
  return found;
}
