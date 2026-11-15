/// <reference types="vitest" />
// Tool-pinned root config. The numbered story folders are reached through the
// aliases below (kept in step with tsconfig.json "paths").
//
// A production build (`npm run build`) honours VITE_BASE_PATH (where the site lives, e.g. /exit12n/)
// and VITE_API_URL (the votes API on its own host); three.js gets a chunk of its own, and the web copies of the data (int16 heights, web orthos, the compact structures and the
// streets' meshes, each binary as its .gz) and three's Draco decoder are copied next to the bundle.
import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import { copyTheData } from "./00-set-up/20-carry-the-data";
import { nameThePage } from "./00-set-up/30-name-the-page";

// What a build carries and refuses to ship without (00-set-up/20-carry-the-data.ts).
export { missingRequiredFiles, webDataFiles } from "./00-set-up/20-carry-the-data";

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
  "@speak-to-the-map": here("./65-speak-to-the-map"),
};

const base = process.env.VITE_BASE_PATH ?? "/";
// The area the page is built for (10-fetch-the-ground/05-pick-the-area.py): EXIT12N_AREA names it for both the pipelines
// and the viewer, which reads it as VITE_AREA (20-show-the-ground/12-know-the-area.ts). Unset, the page is Exit 12N's.
if (process.env.EXIT12N_AREA && !process.env.VITE_AREA) process.env.VITE_AREA = process.env.EXIT12N_AREA;

export default defineConfig({
  base: base.endsWith("/") ? base : `${base}/`,
  // Nothing from .env crosses into the browser bundle but VITE_ variables.
  envPrefix: ["VITE_"],
  resolve: { alias: storyAliases },
  plugins: [copyTheData(), nameThePage()],
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id) {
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
      "/api": { target: `http://127.0.0.1:${process.env.EXIT12N_API_PORT ?? 5112}`, changeOrigin: true, ws: true }, // ws: the live presence socket
    },
    fs: { allow: ["."] },
  },
  test: {
    include: ["**/*.test.ts"],
    exclude: ["node_modules/**", "dist/**", ".venv/**"],
    environment: "node",
  },
});
