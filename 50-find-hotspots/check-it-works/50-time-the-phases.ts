// Times each phase of findHotspots on the 5,000-submission benchmark, best of N runs
// (the minimum filters out other processes on a shared machine). Run from the project root:
//   npx vite-node 50-find-hotspots/check-it-works/50-time-the-phases.ts [runs]
import { DEFAULT_OPTIONS } from "../05-define-the-contract";
import { findHotspots } from "../60-assemble-hotspots";
import { weighSubmissions } from "../10-weigh-submissions";
import { stampAll } from "../20-stamp-footprints";
import { joinFootprints } from "../30-join-the-footprints";
import { carveClusters } from "../40-carve-the-clusters";
import { paintConsensus } from "../45-paint-the-consensus";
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
  const stamps = stampAll(items, o);
  lap("stamp");
  const patches = joinFootprints(stamps);
  lap("join");
  const carving = carveClusters(items, stamps, patches);
  lap("carve");
  paintConsensus(items, stamps, carving, o);
  lap("consensus");
  const t0 = performance.now();
  findHotspots(subs);
  keep("findHotspots (whole)", performance.now() - t0);
}
for (const [k, v] of Object.entries(best)) console.log(`${k.padEnd(22)} ${v.toFixed(0).padStart(5)} ms`);
