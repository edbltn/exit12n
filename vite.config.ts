/// <reference types="vitest" />
// Tool-pinned root config. The numbered story folders are reached through the
// aliases below (kept in step with tsconfig.json "paths").
//
// A production build (`npm run build`) is one script with a relative base, honours VITE_API_URL (the votes API on its
// own host) and VITE_BUILD_ID (its name), carries the loader in its page (00-set-up/40-put-in-the-loader.ts), and has the
// web copies of the data (int16 heights, web orthos, the compact structures and the streets' meshes, each binary as its
// .gz) and three's Draco decoder copied next to the bundle. VITE_BASE_PATH is the dev server's path.
import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import { copyTheData } from "./00-set-up/20-carry-the-data";
import { nameThePage } from "./00-set-up/30-name-the-page";
import { putInTheLoader } from "./00-set-up/40-put-in-the-loader";

// What a build carries and refuses to ship without (00-set-up/20-carry-the-data.ts).
export { missingRequiredFiles, webDataFiles } from "./00-set-up/20-carry-the-data";

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export const storyAliases = {
  "@set-up": here("./00-set-up"),
  "@fetch-the-ground": here("./10-fetch-the-ground"),
  "@show-the-ground": here("./20-show-the-ground"),
  "@draw-proposals": here("./30-draw-proposals"),
  "@vote-on-proposals": here("./40-vote-on-proposals"),
  "@choose-the-top-map": here("./45-choose-the-top-map"),
  "@find-areas": here("./50-find-proposal-areas"),
  "@show-the-proposals": here("./55-show-the-proposals"),
  "@speak-to-the-map": here("./65-speak-to-the-map"),
};

const base = process.env.VITE_BASE_PATH ?? "/";
// The area the page is built for (10-fetch-the-ground/05-pick-the-area.py): EXIT12N_AREA names it for both the pipelines
// and the viewer, which reads it as VITE_AREA (20-show-the-ground/12-know-the-area.ts). Unset, the page is Exit 12N's.
if (process.env.EXIT12N_AREA && !process.env.VITE_AREA) process.env.VITE_AREA = process.env.EXIT12N_AREA;

export default defineConfig(({ command }) => ({
  // A build is relative ("./"): its files find one another from wherever they are served (the site's folder, or the
  // fast lane's builds service), and the loader in index.html says where that is. The dev server keeps its path.
  base: command === "build" ? "./" : base.endsWith("/") ? base : `${base}/`,
  // Nothing from .env crosses into the browser bundle but VITE_ variables.
  envPrefix: ["VITE_"],
  resolve: { alias: storyAliases },
  plugins: [copyTheData(), nameThePage(), putInTheLoader()],
  build: {
    target: "es2022",
    // one script: the loader (03-load-the-build.ts) names it with one integrity, so every byte that runs is covered
    chunkSizeWarningLimit: 1600,
    rollupOptions: { output: { inlineDynamicImports: true } },
  },
  // each worker one file too, started from its integrity (20-show-the-ground/14-start-a-worker.ts)
  worker: { format: "es", rollupOptions: { output: { inlineDynamicImports: true } } },
  server: {
    // The Python API (40-vote-on-proposals) and the
    // ground data (10-fetch-the-ground/data) are served through Vite in dev.
    proxy: {
      "/api": { target: `http://127.0.0.1:${process.env.EXIT12N_API_PORT ?? 5112}`, changeOrigin: true, ws: true }, // ws: the live presence socket
    },
    fs: { allow: ["."] },
  },
  test: {
    include: ["**/*.test.ts"],
    exclude: ["node_modules/**", "dist/**", ".venv/**"],
    environment: "node",
    // At most two test workers, each a fork capped at 2 GB of heap, so a runaway worker fails its own test instead of
    // the Mac (2026-11-21: eleven workers reached 26.8 GB and the Mac ran out of memory). --maxWorkers on the command
    // line can lower it. A full run goes through 00-set-up/50-wait-for-room.sh (npm test), one at a time on the Mac.
    pool: "forks",
    maxWorkers: 2,
    minWorkers: 1,
    // Vitest 4 moved fork arguments to the top-level config; this keeps the per-worker heap guard effective.
    execArgv: ["--max-old-space-size=2048"],
  },
}));
