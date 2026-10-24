import { describe, expect, it } from "vitest";
import { findHotspots } from "./00-find-hotspots";
import type { Hotspot } from "./05-define-the-contract";
import { ln, pt } from "./check-it-works/10-build-test-submissions";
import { makeSyntheticSubmissions } from "./check-it-works/20-make-synthetic-submissions";

const byKind = (hs: Hotspot[], kind: "point" | "line") => hs.filter((h) => h.kind === kind);

describe("fair ranking", () => {
  const share = (hs: Hotspot[], k: number) => {
    const top = hs.slice(0, k);
    return top.filter((h) => h.kind === "point").length / top.length;
  };

  it("an equal point/line split puts points and lines in the top 10 equally often (200 seeded datasets)", () => {
    let sum = 0;
    let rawSum = 0;
    const N = 200;
    for (let seed = 1; seed <= N; seed++) {
      const { subs } = makeSyntheticSubmissions(seed, { points: 150, lines: 150 });
      sum += share(findHotspots(subs).hotspots, 10);
      rawSum += share(findHotspots(subs, { fairness: "score" }).hotspots, 10);
    }
    const mean = sum / N;
    console.log(`top-10 point share, equal split: quota ${mean.toFixed(3)}, raw score ${(rawSum / N).toFixed(3)}`);
    expect(mean).toBeGreaterThanOrEqual(0.45);
    expect(mean).toBeLessThanOrEqual(0.55);
  }, 60_000);

  it("an 80/20 split gets top-10 slots in proportion to submission share", () => {
    let sum = 0;
    const N = 100;
    for (let seed = 1; seed <= N; seed++) {
      const { subs } = makeSyntheticSubmissions(1000 + seed, { points: 240, lines: 60 });
      sum += share(findHotspots(subs).hotspots, 10);
    }
    const mean = sum / N;
    console.log(`top-10 point share, 80/20 split: ${mean.toFixed(3)}`);
    expect(mean).toBeGreaterThanOrEqual(0.75);
    expect(mean).toBeLessThanOrEqual(0.85);
  }, 60_000);

  it("corrects a layout where raw scores favour one kind: tight point crowds, diffuse lines", () => {
    // 150 points in 10 crowds of 15 people; 150 lines on 50 streets, 3 people each.
    const subs = [
      ...Array.from({ length: 150 }, (_, i) => pt(`q${i}`, (i % 10) * 100, 0)),
      ...Array.from({ length: 150 }, (_, i) => ln(`r${i}`, 0, 200 + (i % 50) * 40, 300, 200 + (i % 50) * 40)),
    ];
    expect(share(findHotspots(subs, { fairness: "score" }).hotspots, 10)).toBe(1); // 15-person crowds beat 3-person streets
    expect(share(findHotspots(subs).hotspots, 10)).toBe(0.5);
  });

  it("ranks are 1..n, consensus falls within each kind, and the best of each kind normalizes to 1", () => {
    const { subs } = makeSyntheticSubmissions(7, { points: 200, lines: 200 });
    const { hotspots } = findHotspots(subs);
    expect(hotspots.map((h) => h.rank)).toEqual(hotspots.map((_, i) => i + 1));
    for (const kind of ["point", "line"] as const) {
      const ks = byKind(hotspots, kind);
      for (let i = 1; i < ks.length; i++) expect(ks[i]!.consensus).toBeLessThanOrEqual(ks[i - 1]!.consensus);
      expect(ks[0]!.kindNormalizedScore).toBe(1);
    }
  });

  it("counts people, not submissions: one person's 20 benches do not outrank 5 people", () => {
    const spam = Array.from({ length: 20 }, (_, i) => pt(`sp${i}`, i * 0.2, 0, { authorId: "spammer" }));
    const crowd = Array.from({ length: 5 }, (_, i) => pt(`cr${i}`, 300 + i * 0.2, 0));
    const { hotspots } = findHotspots([...spam, ...crowd]);
    expect(hotspots[0]!.memberIds[0]).toBe("cr0");
    expect(hotspots[0]!.score).toBe(5);
    expect(hotspots[1]!.score).toBe(1);
  });
});
