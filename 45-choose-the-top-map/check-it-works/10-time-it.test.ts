import { describe, expect, it } from "vitest";
import { timeIt } from "./10-time-it";

describe("the timing gate", () => {
  it("chooses the top map in under 1.5 ms median: N = 1,000, 5,000 votes, 1,000 ghost votes, warm table", () => {
    // the dev machine is shared with other work (other panes, other test files): the best of up to five medians, each
    // over 61 runs, so a burst of load elsewhere does not fail it; a slow algorithm still fails every attempt
    let best = Infinity;
    let rows: ReturnType<typeof timeIt> = [];
    for (let attempt = 0; attempt < 5 && best >= 1.5; attempt++) {
      rows = timeIt(1, 1000, { votes: 5000, ghosts: 1000 }, 61);
      best = Math.min(best, rows[0]!.medianMs);
    }
    for (const t of rows) console.log(`${t.label}: median ${t.medianMs.toFixed(3)} ms (cpu ${t.cpuMedianMs.toFixed(3)}), p90 ${t.p90Ms.toFixed(3)} ms, cold ${t.coldMs.toFixed(1)} ms${t.approximate ? ", APPROXIMATE" : ""}`);
    expect(best).toBeLessThan(1.5);
    expect(rows.every((t) => !t.approximate)).toBe(true);
  }, 60_000);
});
