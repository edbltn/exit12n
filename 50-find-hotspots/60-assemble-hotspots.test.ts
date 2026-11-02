import { describe, expect, it } from "vitest";
import { findHotspots } from "./00-find-hotspots";
import type { HotspotResult } from "./05-define-the-contract";
import { ln, pt } from "./check-it-works/10-build-test-submissions";
import { makeSyntheticSubmissions, shuffled } from "./check-it-works/20-make-synthetic-submissions";

describe("determinism and identity", () => {
  const canon = (r: HotspotResult) => JSON.stringify({ h: r.hotspots, p: Array.from(r.heat.point), l: Array.from(r.heat.line), c: Array.from(r.heat.combined), k: Array.from(r.heat.cluster), d: Array.from(r.heat.dominant) });

  it("gives identical output for any input order", () => {
    const { subs } = makeSyntheticSubmissions(42, { points: 300, lines: 300 });
    const ref = canon(findHotspots(subs));
    for (let s = 1; s <= 3; s++) {
      const sh = shuffled(subs, s).map((x) => ({ ...x, votes: shuffled(x.votes, s + 100) }));
      expect(canon(findHotspots(sh))).toBe(ref);
    }
  });

  it("keeps hotspot ids when a member joins and when unrelated submissions arrive", () => {
    const { subs } = makeSyntheticSubmissions(43, { points: 200, lines: 200 });
    const before = findHotspots(subs).hotspots;
    const big = before.filter((h) => h.memberIds.length >= 4);
    expect(big.length).toBeGreaterThan(3);
    const target = big[0]!;
    const [cx, cy] = target.center;
    // a new drawing of the cluster's type, on its top drawing
    const joiner =
      target.kind === "point"
        ? pt("new-member", cx + 0.3, cy + 0.3, { typeId: target.typeId, widthM: target.representative.widthM, shape: target.representative.shape, createdAt: 9e15 })
        : { ...ln("new-member", 0, 0, 1, 1, { typeId: target.typeId, widthM: target.representative.widthM, createdAt: 9e15 }), coords: target.representative.coords.map((c) => [c[0], c[1] + 0.3, c[2]] as [number, number, number]) };
    const far = pt("far-away", 5000, 5000, { createdAt: 9e15 + 1 });
    const after = findHotspots([...subs, joiner, far]).hotspots;
    const joined = after.find((h) => h.memberIds.includes("new-member"))!;
    expect(joined.id).toBe(target.id);
    const beforeIds = new Set(before.map((h) => h.id));
    const kept = after.filter((h) => beforeIds.has(h.id)).length;
    // a joiner adds to its type's votes, which can let that type take every free cell of a weaker type in the same patch
    expect(kept / before.length).toBeGreaterThan(0.8);
  });

});

describe("performance", () => {
  // Version 1 (points and lines grouped apart) took 483 ms best of 7 on the same machine at load 13 where this takes 555 ms
  // (2026-10-24): stamping keeps every footprint, and the carving, consensus, outlines and the cluster grid come on top.
  it("handles 5,000 submissions in under 900 ms", () => {
    const { subs } = makeSyntheticSubmissions(99, { points: 2500, lines: 2500 });
    findHotspots(subs.slice(0, 500)); // warm the JIT
    // Best of 3: vitest runs the test files in parallel and this machine is shared, so a
    // single run measures the neighbours as much as the code. Every run is logged.
    const runs: number[] = [];
    let r = findHotspots(subs.slice(0, 1));
    for (let k = 0; k < 3; k++) {
      const t0 = performance.now();
      r = findHotspots(subs);
      runs.push(performance.now() - t0);
    }
    const ms = Math.min(...runs);
    console.log(`5,000 submissions: best ${ms.toFixed(0)} ms (runs ${runs.map((x) => x.toFixed(0)).join(", ")}), ${r.hotspots.length} hotspots, grid ${r.heat.width}×${r.heat.height} @ ${r.heat.cellM} m`);
    expect(ms).toBeLessThan(process.env.CI ? 2000 : 900); // 900: the consensus score and width fade (2026-11-01) cost ~15 % at load 40 // CI runners: a gross-regression check only
  }, 30_000);
});
