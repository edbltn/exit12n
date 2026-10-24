// Times each phase of findHotspots on the 5,000-submission benchmark, best of N runs
// (the minimum filters out other processes on a shared machine). Run from the project root:
//   npx vite-node 50-find-hotspots/check-it-works/50-time-the-phases.ts [runs]
import { DEFAULT_OPTIONS } from "../05-define-the-contract";
import { findHotspots } from "../60-assemble-hotspots";
import { groupLines } from "../40-group-lines";
import { groupPoints } from "../30-group-points";
import { paintHeat } from "../20-paint-heat";
import { weighSubmissions } from "../10-weigh-submissions";
import { makeSyntheticSubmissions } from "./20-make-synthetic-submissions";

const runs = Number(process.argv[2] ?? 7);
const { subs } = makeSyntheticSubmissions(99, { points: 2500, lines: 2500 });
const o = DEFAULT_OPTIONS;
const best: Record<string, number> = {};
const keep = (k: string, ms: number) => (best[k] = Math.min(best[k] ?? Infinity, ms));
for (let r = 0; r < runs; r++) {
  let t = performance.now();
  const lap = (k: string) => {
    const now = performance.now();
    keep(k, now - t);
    t = now;
  };
  const { items } = weighSubmissions(subs, o);
  lap("weigh");
  paintHeat(items, o);
  lap("heat");
  groupPoints(items.filter((i) => i.sub.kind === "point"), o);
  lap("points");
  groupLines(items.filter((i) => i.sub.kind === "line"), o);
  lap("lines");
  const t0 = performance.now();
  findHotspots(subs);
  keep("findHotspots (whole)", performance.now() - t0);
}
for (const [k, v] of Object.entries(best)) console.log(`${k.padEnd(22)} ${v.toFixed(0).padStart(5)} ms`);
