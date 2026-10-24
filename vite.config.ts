/// <reference types="vitest" />
// Tool-pinned root config. The numbered story folders are reached through the
// aliases below (kept in step with tsconfig.json "paths").
//
// A production build (`npm run build`) honours VITE_BASE_PATH (where the site lives, e.g. /exit12n/)
// and VITE_API_URL (the votes API on its own host); three.js and the 3D tiles renderer get chunks of
// their own, and the web copies of the data (int16 heights, web orthos, the compact structures and the
// streets' meshes, each binary as its .gz) and three's Draco decoder are copied next to the bundle.
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, URL } from "node:url";
import { defineConfig, type Plugin } from "vite";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export const storyAliases = {
  "@set-up": here("./00-set-up"),
  "@fetch-the-ground": here("./10-fetch-the-ground"),
  "@show-the-ground": here("./20-show-the-ground"),
  "@draw-proposals": here("./30-draw-proposals"),
  "@vote-on-proposals": here("./40-vote-on-proposals"),
  "@find-hotspots": here("./50-find-hotspots"),
  "@show-hotspots": here("./55-show-hotspots"),
  "@describe-hotspots": here("./60-describe-hotspots"),
};

/** The data files the viewer fetches, by folder: what a build must carry. */
export function webDataFiles(): string[] {
  const ground = "10-fetch-the-ground/data", scan = "15-scan-the-structures/data";
  const files: string[] = [`${ground}/region.json`, `${ground}/site.json`, `${ground}/site-features.geojson`];
  // the inner grid and the neighbourhood's: the context grid stays on disk for the pipelines, the viewer no longer loads it
  for (const meta of ["heights.json", "heights-middle.json"]) {
    files.push(`${ground}/${meta}`);
    const path = here(`./${ground}/${meta}`);
    if (!existsSync(path)) continue;
    const m = JSON.parse(readFileSync(path, "utf8")) as { heightsFile: string; int16?: { file: string }; orthoFile: string; orthoWebFile?: string };
    files.push(`${ground}/${m.int16 ? `${m.int16.file}.gz` : m.heightsFile}`, `${ground}/${m.orthoWebFile ?? m.orthoFile}`);
  }
  for (const f of ["scan.json", "trees-web.json", "trees.i16.gz", "buildings-web.json", "buildings.i16.gz", "decks.json", "piers.json",
    "surfaces-ground.json", "surfaces-ground.i16.gz", "surfaces-ground.u16.gz", "surfaces-lines.json", "surfaces-lines.i16.gz", "surfaces-lines.u16.gz"]) files.push(`${scan}/${f}`);
  return files.filter((f) => existsSync(here(`./${f}`)));
}

/** Copy the data and the Draco decoder into the build (they are fetched by URL, not imported). */
function copyTheData(): Plugin {
  let outDir = "dist";
  return {
    name: "exit12n-copy-the-data",
    apply: "build",
    configResolved(c) { outDir = c.build.outDir; },
    closeBundle() {
      for (const f of webDataFiles()) {
        const to = join(here("./"), outDir, f);
        mkdirSync(dirname(to), { recursive: true });
        cpSync(here(`./${f}`), to);
      }
      // The site's digitisation is optional; a static host answers a missing file with a 404 the
      // console reports, so the build always carries one (empty when there is none).
      const digitised = join(here("./"), outDir, "10-fetch-the-ground/data/site-features.geojson");
      if (!existsSync(digitised)) writeFileSync(digitised, JSON.stringify({ type: "FeatureCollection", features: [] }));
      const draco = here("./node_modules/three/examples/jsm/libs/draco/gltf");
      for (const f of ["draco_decoder.js", "draco_decoder.wasm", "draco_wasm_wrapper.js"]) {
        mkdirSync(join(here("./"), outDir, "draco"), { recursive: true });
        cpSync(join(draco, f), join(here("./"), outDir, "draco", f));
      }
    },
  };
}

const base = process.env.VITE_BASE_PATH ?? "/";

export default defineConfig({
  base: base.endsWith("/") ? base : `${base}/`,
  // Only the Map Tiles key crosses into the browser bundle; nothing else from .env does.
  envPrefix: ["VITE_", "GOOGLE_MAP_TILES_API_KEY"],
  resolve: { alias: storyAliases },
  plugins: [copyTheData()],
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id) {
          // Vite's preload helper is shared by the app and the tiles renderer: kept apart, so loading the
          // app does not pull in the tiles chunk, which only Google 3D needs.
          if (id.includes("vite/preload-helper")) return "preload";
          if (id.includes("node_modules/3d-tiles-renderer")) return "tiles";
          if (id.includes("node_modules/three/")) return "three";
          return undefined;
        },
      },
    },
  },
  worker: { format: "es" },
  server: {
    // The Python API (40-vote-on-proposals + 60-describe-hotspots) and the
    // ground data (10-fetch-the-ground/data) are served through Vite in dev.
    proxy: {
      "/api": { target: `http://127.0.0.1:${process.env.EXIT12N_API_PORT ?? 5112}`, changeOrigin: true },
    },
    fs: { allow: ["."] },
  },
  test: {
    include: ["**/*.test.ts"],
    exclude: ["node_modules/**", "dist/**", ".venv/**"],
    environment: "node",
  },
});
