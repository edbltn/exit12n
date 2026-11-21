// The timing check: N = 1,000 proposals, 5,000 votes and 1,000 ghost votes on a busy street, the overlap table warm,
// every switch setting. The gate (10-time-it.test.ts) is a median under 1.5 ms on the dev machine; phones run 3 to 4
// times slower, inside the plan's 5 ms. Run it on its own for the numbers:
//
//   npx vite-node 45-choose-the-top-map/check-it-works/10-time-it.ts

import type { TopOptions } from "../05-define-the-contract";
import { chooseTopMap, OverlapTable } from "../00-choose-the-top-map";
import { randomMap, type RandomMapOptions } from "./05-make-random-maps";

export interface Timing {
  label: string;
  /** A run with an empty table: every pair measured. */
  coldMs: number;
  medianMs: number;
  /** The same runs by this process's CPU time (user + system): what contention from other work does not inflate. */
  cpuMedianMs: number;
  p90Ms: number;
  runs: number;
  selected: number;
  branchPoints: number;
  approximate: boolean;
  pairs: number;
}

export const SETTINGS: [string, TopOptions][] = [
  ["viewer turn (page)", { viewerId: "timing-visitor", phase: 1000 }],
  ["upto after stack (default)", {}],
  ["upto always stack", { ghosts: "always" }],
  ["upto after pool", { phases: "pool" }],
  ["exact after stack", { phaseVotes: "exact" }],
];

/** The shape the app hands in: topInputOf's output from a feed served ORDER BY created_at, so proposals in that
 *  order and each one's votes together. */
export function feedShaped<T extends ReturnType<typeof randomMap>>(m: T): T {
  const proposals = m.proposals.slice().sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
  const at = new Map(proposals.map((p, i) => [p.id, i]));
  const votes = m.votes.slice().sort((a, b) => at.get(a.proposalId)! - at.get(b.proposalId)!);
  return { ...m, proposals, votes };
}

export function timeIt(seed = 1, n = 1000, map: RandomMapOptions = { votes: 5000, ghosts: 1000 }, runs = 101): Timing[] {
  const { proposals, votes, ghosts } = feedShaped(randomMap(seed, n, map));
  const out: Timing[] = [];
  for (const [label, o] of SETTINGS) {
    const overlaps = new OverlapTable();
    let t = performance.now();
    chooseTopMap(proposals, votes, ghosts, { ...o, overlaps });
    const coldMs = performance.now() - t;
    for (let i = 0; i < 20; i++) chooseTopMap(proposals, votes, ghosts, { ...o, overlaps }); // let the JIT settle
    const ms: number[] = [];
    const cpu: number[] = [];
    let last = chooseTopMap(proposals, votes, ghosts, { ...o, overlaps });
    for (let i = 0; i < runs; i++) {
      const c = process.cpuUsage();
      t = performance.now();
      last = chooseTopMap(proposals, votes, ghosts, { ...o, overlaps });
      ms.push(performance.now() - t);
      const d = process.cpuUsage(c);
      cpu.push((d.user + d.system) / 1000);
    }
    ms.sort((a, b) => a - b);
    cpu.sort((a, b) => a - b);
    out.push({
      label,
      coldMs,
      medianMs: ms[Math.floor(ms.length / 2)]!,
      cpuMedianMs: cpu[Math.floor(cpu.length / 2)]!,
      p90Ms: ms[Math.floor(ms.length * 0.9)]!,
      runs,
      selected: last.selected.length,
      branchPoints: last.branchPoints,
      approximate: last.approximate,
      pairs: overlaps.measured,
    });
  }
  return out;
}

if (!process.env.VITEST) {
  for (const t of timeIt()) {
    console.log(
      `${t.label.padEnd(28)} median ${t.medianMs.toFixed(3)} ms  cpu ${t.cpuMedianMs.toFixed(3)} ms  p90 ${t.p90Ms.toFixed(3)} ms  cold ${t.coldMs.toFixed(1)} ms  ` +
        `selected ${t.selected}  branch points ${t.branchPoints}${t.approximate ? "  APPROXIMATE" : ""}  pairs ${t.pairs}`,
    );
  }
}
