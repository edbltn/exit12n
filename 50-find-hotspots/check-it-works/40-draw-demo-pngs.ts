// Render three synthetic datasets to PNG (heat + ranked hotspots) for eyeballing.
//   npx vite-node 50-find-hotspots/check-it-works/40-draw-demo-pngs.ts
// Writes to $HOTSPOT_SHOTS, or the shepherd's shots folder by default.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { findHotspots } from "../60-assemble-hotspots";
import { makeSyntheticSubmissions } from "./20-make-synthetic-submissions";
import { render } from "./30-render-png";

const out = process.env.HOTSPOT_SHOTS ?? "/Users/ericbolton/.local/state/herdr-shepherds/documents/20261019-purpose-tree/shots";
mkdirSync(out, { recursive: true });
const cases = [
  { name: "hotspots-equal-split", seed: 3, points: 300, lines: 300 },
  { name: "hotspots-80-20-split", seed: 11, points: 480, lines: 120 },
  { name: "hotspots-5000", seed: 99, points: 2500, lines: 2500 },
];
for (const c of cases) {
  const { subs } = makeSyntheticSubmissions(c.seed, { points: c.points, lines: c.lines });
  const t0 = performance.now();
  const result = findHotspots(subs);
  const ms = performance.now() - t0;
  const file = join(out, `${c.name}.png`);
  writeFileSync(file, render(result));
  const top = result.hotspots.slice(0, 10).map((h) => h.kind[0]).join("");
  console.log(`${file}: ${subs.length} submissions, ${result.hotspots.length} hotspots, top 10 kinds ${top}, ${ms.toFixed(0)} ms`);
}
