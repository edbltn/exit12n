// Group lines into hotspots by how much of each runs along the other, then
// average each group into one line.
//
// Similarity. Every line is resampled every lineSampleM. A sample of A "runs
// along" B when it lies within wB/2 + lineMatchM of B (B's own half-width plus
// a tolerance), so wide lines reach further. With cov(A→B) the fraction of A's
// samples that run along B, the similarity is the length-weighted Dice overlap
//   dice(A, B) = (cov(A→B)·len A + cov(B→A)·len B) / (len A + len B)
// which ignores drawing direction, is 1 for two copies of a line, 0.5 for a
// line lying inside one three times its length, and near 0 for a crossing.
// It is a partial Hausdorff distance in disguise: "A is within τ of B" for a
// fraction of A rather than all of it, so a stray end does not break a match.
// Coverage is read at up to lineMatchProbes evenly spaced samples ("probes").
//
// Everything is a raster join on a lineSampleM/2 grid. Each line stamps its
// run-along zone (cells within wB/2 + lineMatchM of it).
//
// Grouping is the same density-peak non-max suppression as the points:
//   1. density(A) = Σ_B weight_B · cov(A→B), read in one pass from a raster
//      where every line adds its weight to its zone's cells;
//   2. walking lines from densest to sparsest (canonical order breaks ties), a
//      line becomes a seed unless dice with an existing seed reaches
//      lineLinkDice;
//   3. every line joins the seed it has the highest dice with.
// Steps 2 and 3 only ever compare a line with seeds, found through per-cell
// lists of seed zones and seed probes, so a corridor of 500 overlapping lines
// costs 500 × (a few seeds), not 500².
//
// Average. Start from the longest member's samples. Each pass moves every
// sample to the weighted mean of its nearest point on each member that runs
// along it (direction-agnostic, so no flipping is needed), trims ends that
// fewer than half the group's weight reaches, and resamples by arc length. So
// the average spans exactly where a majority of the group runs: starting from
// the longest line lets the trim decide the extent, where starting from the
// seed (often a short line wholly inside the crowd) would cap it. That is
// DTW-barycenter averaging with nearest-point matching in place of DTW. Width is
// the weighted median, and the result is oriented west to east.

import type { HotspotOptions, XY, XYZ } from "./05-define-the-contract";
import { capsuleRowSpan, nearestOnPolyline, resample, strokeOutline, weightedMedian } from "./07-measure-geometry";
import type { Item } from "./10-weigh-submissions";

export interface LineGroup {
  members: Item[];
  representative: { coords: XYZ[]; widthM: number };
  footprint: XY[];
}

/** Per-cell singly linked lists in typed arrays: head[cell] → entry → next entry, each naming a seed. */
class CellLists {
  head: Int32Array;
  next = new Int32Array(1024);
  seed = new Int32Array(1024);
  size = 0;
  constructor(cells: number) {
    this.head = new Int32Array(cells).fill(-1);
  }
  add(cell: number, seed: number): void {
    if (this.size === this.next.length) {
      const grow = (a: Int32Array) => {
        const b = new Int32Array(a.length * 2)!;
        b.set(a);
        return b;
      };
      this.next = grow(this.next);
      this.seed = grow(this.seed);
    }
    this.next[this.size] = this.head[cell]!;
    this.seed[this.size] = seed;
    this.head[cell] = this.size++;
  }
}

export function groupLines(lines: Item[], o: HotspotOptions): LineGroup[] {
  const n = lines.length;
  if (n === 0) return [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxReach = 0;
  for (const l of lines) {
    maxReach = Math.max(maxReach, l.half + o.lineMatchM);
    for (const [x, y] of l.samples!) {
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
    }
  }
  // Half a sample step, coarsened only if the box would need more than 4M cells (the dense
  // arrays below then stay under ~60 MB, even for one stray line kilometres away).
  const MAX_CELLS = 4_000_000;
  const spanX = maxX - minX + 2 * maxReach;
  const spanY = maxY - minY + 2 * maxReach;
  const g = Math.max(o.lineSampleM / 2, Math.sqrt((spanX * spanY) / MAX_CELLS), Math.max(spanX, spanY) / 8192);
  const ox = minX - maxReach - g;
  const oy = minY - maxReach - g;
  const W = Math.ceil((maxX + maxReach + g - ox) / g) + 1;
  const H = Math.ceil((maxY + maxReach + g - oy) / g) + 1;
  const cellOf = (x: number, y: number) => Math.floor((y - oy) / g) * W + Math.floor((x - ox) / g);

  // Zones (each line's cells, each once) and the weight raster they add up to.
  const stamp = new Int32Array(W * H).fill(-1);
  const zoneWeight = new Float32Array(W * H);
  const zones: Int32Array[] = [];
  const cells: number[] = [];
  const span = new Float64Array(2);
  for (let li = 0; li < n; li++) {
    const reach = lines[li]!.half + o.lineMatchM;
    const s = lines[li]!.samples!;
    cells.length = 0;
    for (let k = 0; k < s.length - 1; k++) {
      const ax = s[k]![0];
      const ay = s[k]![1];
      const dx = s[k + 1]![0] - ax;
      const dy = s[k + 1]![1] - ay;
      const r0 = Math.floor((Math.min(ay, ay + dy) - reach - oy) / g);
      const r1 = Math.floor((Math.max(ay, ay + dy) + reach - oy) / g);
      for (let r = r0; r <= r1; r++) {
        if (!capsuleRowSpan(span, oy + (r + 0.5) * g, ax, ay, dx, dy, reach, k === 0, true)) continue;
        const c0 = Math.ceil((span[0]! - ox) / g - 0.5);
        const c1 = Math.floor((span[1]! - ox) / g - 0.5);
        for (let c = c0; c <= c1; c++) {
          const idx = r * W + c;
          if (stamp[idx] === li) continue;
          stamp[idx] = li;
          cells.push(idx);
        }
      }
    }
    const zone = Int32Array.from(cells);
    zones.push(zone);
    const w = lines[li]!.weight;
    for (let k = 0; k < zone.length; k++) zoneWeight[zone[k]!]! += w;
  }
  const probes = lines.map((l) => {
    const s = l.samples!;
    const step = Math.max(1, Math.ceil(s.length / o.lineMatchProbes));
    const out: number[] = [];
    for (let i = 0; i < s.length; i += step) out.push(cellOf(s[i]![0], s[i]![1]));
    return Int32Array.from(out);
  });

  const density = new Float64Array(n);
  for (let a = 0; a < n; a++) {
    let d = 0;
    for (const c of probes[a]!) d += zoneWeight[c]!;
    density[a] = d / probes[a]!.length;
  }
  const order = Int32Array.from(lines, (_, i) => i).sort((a, b) => density[b]! - density[a]! || a - b);

  // dice(a, s) for every seed s that a reaches or that reaches a.
  const seedZones = new CellLists(W * H);
  const seedProbes = new CellLists(W * H);
  const seedLines: number[] = [];
  const hitsAS = new Int32Array(n);
  const hitsSA = new Int32Array(n);
  const touched: number[] = [];
  const diceWithSeeds = (a: number, visit: (seedRank: number, dice: number) => void) => {
    for (const c of probes[a]!) {
      for (let e = seedZones.head[c]!; e >= 0; e = seedZones.next[e]!) {
        const sr = seedZones.seed[e]!;
        if (hitsAS[sr] === 0 && hitsSA[sr] === 0) touched.push(sr);
        hitsAS[sr]!++;
      }
    }
    for (const c of zones[a]!) {
      for (let e = seedProbes.head[c]!; e >= 0; e = seedProbes.next[e]!) {
        const sr = seedProbes.seed[e]!;
        if (hitsAS[sr] === 0 && hitsSA[sr] === 0) touched.push(sr);
        hitsSA[sr]!++;
      }
    }
    touched.sort((p, q) => p - q);
    const la = lines[a]!.lengthM!;
    for (const sr of touched) {
      const b = seedLines[sr]!;
      const lb = lines[b]!.lengthM!;
      const d = ((hitsAS[sr]! / probes[a]!.length) * la + (hitsSA[sr]! / probes[b]!.length) * lb) / (la + lb || 1);
      hitsAS[sr] = 0;
      hitsSA[sr] = 0;
      visit(sr, d);
    }
    touched.length = 0;
  };

  const seedRankOf = new Int32Array(n).fill(-1);
  for (const a of order) {
    let linked = false;
    diceWithSeeds(a, (_, d) => {
      if (d >= o.lineLinkDice) linked = true;
    });
    if (linked) continue;
    const sr = seedLines.length;
    seedRankOf[a] = sr;
    seedLines.push(a);
    for (const c of zones[a]!) seedZones.add(c, sr);
    for (const c of probes[a]!) seedProbes.add(c, sr);
  }
  const groups: Item[][] = seedLines.map(() => []);
  for (let a = 0; a < n; a++) {
    if (seedRankOf[a]! >= 0) {
      groups[seedRankOf[a]!]!.push(lines[a]!);
      continue;
    }
    let best = -1;
    let bestD = -1;
    diceWithSeeds(a, (sr, d) => {
      // Visited in seed order, so a tie keeps the earlier (denser) seed.
      if (d >= o.lineLinkDice && d > bestD) {
        best = sr;
        bestD = d;
      }
    });
    groups[best]!.push(lines[a]!);
  }
  return groups.map((members) => averageLines(members, o));
}

function averageLines(members: Item[], o: HotspotOptions): LineGroup {
  const weights = members.map((m) => m.weight);
  // The average reads the heaviest members only (weight, then canonical order): past a few
  // dozen lines more of them stop moving the mean, and the cost is linear in how many.
  const voices = members
    .map((_, k) => k)
    .sort((a, b) => weights[b]! - weights[a]! || members[a]!.idx - members[b]!.idx)
    .slice(0, o.lineAverageMaxMembers)
    .sort((a, b) => a - b)
    .map((k) => {
      const s = members[k]!.samples!;
      let x0 = Infinity;
      let y0 = Infinity;
      let x1 = -Infinity;
      let y1 = -Infinity;
      for (const [x, y] of s) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
      const reach = members[k]!.half + o.lineMatchM;
      return { s, w: weights[k], len: members[k]!.lengthM!, reach, x0: x0 - reach, y0: y0 - reach, x1: x1 + reach, y1: y1 + reach };
    });
  const total = voices.reduce((s, v) => s + v.w!, 0);
  const longest = voices.reduce((a, b) => (b.len > a.len ? b : a));
  let ref: XYZ[] = longest.s.map((c) => [c[0], c[1], c[2]] as XYZ);
  if (voices.length > 1) {
    for (let it = 0; it < o.lineAverageIterations; it++) {
      const moved: XYZ[] = [];
      const reached: number[] = [];
      for (const [px, py, pz] of ref) {
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let sw = 0;
        for (const v of voices) {
          if (px < v.x0 || px > v.x1 || py < v.y0 || py > v.y1) continue;
          const { q, d } = nearestOnPolyline(px, py, v.s);
          if (d > v.reach) continue;
          sx += q[0] * v.w!;
          sy += q[1] * v.w!;
          sz += q[2] * v.w!;
          sw += v.w!;
        }
        moved.push(sw > 0 ? [sx / sw, sy / sw, sz / sw] : [px, py, pz]);
        reached.push(sw);
      }
      let first = 0;
      let last = moved.length - 1;
      while (first < last && reached[first]! < total / 2) first++;
      while (last > first && reached[last]! < total / 2) last--;
      const kept = moved.slice(first, last + 1);
      if (kept.length < 2) break;
      const distinct = kept.filter((c, i) => i === 0 || c[0] !== kept[i - 1]![0] || c[1] !== kept[i - 1]![1]);
      if (distinct.length < 2) break;
      ref = resample(distinct, o.lineSampleM);
    }
  }
  const a = ref[0]!;
  const b = ref[ref.length - 1]!;
  if (a[0] > b[0] || (a[0] === b[0] && a[1] > b[1])) ref.reverse();
  const widthM = weightedMedian(members.map((m) => m.widthM), weights);
  return { members, representative: { coords: ref, widthM }, footprint: strokeOutline(ref, widthM / 2 + o.lineMatchM / 2) };
}
