// Carry the data the viewer fetches into a production build, wherever --outDir points, and refuse to build
// without it (vite.config.ts uses the plugin). The web copies of the data (int16 heights, web orthos, the
// compact structures and the streets' meshes, each binary as its .gz) and three's Draco decoder are fetched
// by URL, not imported, so the bundler would not copy them on its own.
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, URL } from "node:url";
import type { Plugin } from "vite";
import { packHeightDifferences } from "./25-pack-height-differences";
import { packJsonData } from "./26-pack-json-data";
import { packStreetBuffers } from "./27-pack-street-buffers";

/** A path under the project root. */
const here = (p: string) => fileURLToPath(new URL(`../${p.replace(/^\.\//, "")}`, import.meta.url));

/** The site's digitisation is optional: the build writes an empty one when there is none. */
const isOptional = (f: string) => /^10-fetch-the-ground\/data(\/[^/]+)?\/site-features\.geojson$/.test(f);

/** The area the build is for (EXIT12N_AREA, 10-fetch-the-ground/05-pick-the-area.py), "" for Exit 12N. */
const areaOfTheBuild = () => (process.env.EXIT12N_AREA ?? "").trim();

/** Every data file the viewer fetches, by folder, present or not: what a build must carry (an area's are in a folder of its key). */
function listWebDataFiles(exists: (f: string) => boolean = (f) => existsSync(here(`./${f}`)), area: string = areaOfTheBuild()): string[] {
  const under = area ? `/${area}` : "";
  const ground = `10-fetch-the-ground/data${under}`, scan = `15-scan-the-structures/data${under}`;
  // streets.json carries the walk paths people can propose to move or remove (30-draw-proposals/65-pick-what-is-there.ts)
  const files: string[] = [`${ground}/region.json`, `${ground}/${area ? "site.json" : "site-view.json"}`, `${ground}/site-features.geojson`, `${ground}/${area ? "streets.json" : "streets-view.json"}`];
  if (area && exists(`${ground}/provenance.json`)) files.push(`${ground}/provenance.json`);
  if (area) files.push(`${ground}/in-the-park.json`); // the park area's facilities and buildings (10-fetch-the-ground/57-find-what-is-in-the-park.py)
  // Ship the inner grid and only the coarser grids it names.  Pipeline-only
  // grids stay on disk; copying one cannot improve the first view.
  const addGrid = (meta: string) => {
    files.push(`${ground}/${meta}`);
    if (!exists(`${ground}/${meta}`)) return; // the metadata itself is reported missing
    const m = JSON.parse(readFileSync(here(`./${ground}/${meta}`), "utf8")) as { heightsFile: string; int16?: { file: string }; orthoFile: string; orthoWebFile?: string; coarserFiles?: string[] };
    files.push(`${ground}/${m.int16 ? `${m.int16.file}.gz` : m.heightsFile}`, `${ground}/${m.orthoWebFile ?? m.orthoFile}`);
    for (const next of m.coarserFiles ?? []) addGrid(next);
  };
  addGrid("heights.json");
  for (const f of ["scan.json", "trees-web.json", "trees.i16.gz", "buildings-web.json", "buildings.i16.gz", "decks.json", "piers.json",
    "surfaces-ground.json", "surfaces-ground.i16.gz", "surfaces-ground.u16.gz", "surfaces-lines.json", "surfaces-lines.i16.gz", "surfaces-lines.u16.gz",
    "street-names.json", "play-areas.json"]) files.push(`${scan}/${f}`);
  return files;
}

/** Source files to copy; Exit 12N then packs its height grids losslessly (25). */
export function webDataFiles(): string[] {
  return listWebDataFiles().filter((f) => existsSync(here(`./${f}`)));
}

/** The required data files `exists` says are absent: a build without any of them would ship a board missing that layer. */
export function missingRequiredFiles(exists: (f: string) => boolean = (f) => existsSync(here(`./${f}`)), area: string = areaOfTheBuild()): string[] {
  return listWebDataFiles(exists, area).filter((f) => !isOptional(f) && !exists(f));
}

/** Copy the data and the Draco decoder into the build (they are fetched by URL, not imported). */
export function copyTheData(): Plugin {
  let dest = here("./dist");
  return {
    name: "exit12n-copy-the-data",
    apply: "build",
    // an absolute --outDir stays absolute; a relative one is under the root
    configResolved(c) { dest = resolve(c.root, c.build.outDir); },
    closeBundle() {
      const missing = missingRequiredFiles();
      if (missing.length) {
        throw new Error(`The build would ship without ${missing.length} data file(s) the viewer needs:\n  ${missing.join("\n  ")}\n`
          + "Make them with 10-fetch-the-ground/00-fetch-the-ground.py and 15-scan-the-structures/00-scan-the-structures.py (--pack-only from existing data).");
      }
      for (const f of webDataFiles()) {
        const to = join(dest, f);
        mkdirSync(dirname(to), { recursive: true });
        cpSync(here(`./${f}`), to);
      }
      const area = areaOfTheBuild();
      const profile = area ? JSON.parse(readFileSync(here(`10-fetch-the-ground/areas/${area}.json`), "utf8")).renderProfile : "exit12n";
      if (profile === "exit12n") {
        const suffix = area ? `/${area}` : "";
        packHeightDifferences(join(dest, "10-fetch-the-ground/data" + suffix));
        packStreetBuffers(join(dest, "15-scan-the-structures/data" + suffix));
        for (const step of ["10-fetch-the-ground", "15-scan-the-structures"]) packJsonData(join(dest, step, "data" + suffix));
      }
      // The site's digitisation is optional; a static host answers a missing file with a 404 the
      // console reports, so the build always carries one (empty when there is none).
      const digitised = join(dest, `10-fetch-the-ground/data${areaOfTheBuild() ? `/${areaOfTheBuild()}` : ""}/site-features.geojson`);
      if (!existsSync(digitised)) {
        mkdirSync(dirname(digitised), { recursive: true });
        writeFileSync(digitised, JSON.stringify({ type: "FeatureCollection", features: [] }));
      }
      const draco = here("./node_modules/three/examples/jsm/libs/draco/gltf");
      mkdirSync(join(dest, "draco"), { recursive: true });
      for (const f of ["draco_decoder.js", "draco_decoder.wasm", "draco_wasm_wrapper.js"]) cpSync(join(draco, f), join(dest, "draco", f));
    },
  };
}
