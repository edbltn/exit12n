// npx vite build --config 47-show-the-final-map/35-build-the-module.config.ts   (FINAL_MODULE_OUT=<folder>, VITE_API_URL=<votes API>)
// Build final/top-proposals.js: 30-share-the-top-proposals.ts and what it imports (10's finalMapOf, step 45's top map)
// as one ES module, from the same commit and the same files as the page beside it.
import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import { storyAliases } from "../vite.config";

export default defineConfig({
  resolve: { alias: storyAliases },
  envPrefix: ["VITE_"],
  publicDir: false,
  build: {
    target: "es2022",
    outDir: process.env.FINAL_MODULE_OUT ?? "dist-final-module",
    emptyOutDir: false,
    lib: { entry: fileURLToPath(new URL("./30-share-the-top-proposals.ts", import.meta.url)), formats: ["es"], fileName: () => "top-proposals.js" },
  },
});
