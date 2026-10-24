// Group points into hotspots by position, brush size and shape.
//
// Distance between two points is the gap between their brushes (centre
// distance minus both radii, never below 0), widened by a size term and a
// shape term:
//   d² = gap² + (pointSizeScaleM · ln(wA / wB))² + (shapes differ ? pointShapeSeparationM : 0)²
// so two 30 m plaza circles 40 m apart touch, two 2 m tree pits 40 m apart do
// not, and a bench square sits a little further from a tree circle than
// another bench would.
//
// Seeds are density peaks: each point's density is Σ weight · exp(−d² / 2σ²)
// over neighbours within pointRadiusM (σ = pointRadiusM / 2). Walking points
// from densest to sparsest (id breaks ties), a point becomes a seed unless a
// seed already lies within pointRadiusM. Every point then joins its nearest
// seed (the earlier seed on a tie). This is greedy non-max suppression, the
// same move as City Edit's spaceOutWinners/takeSpacedBlocks, applied to the
// crowd instead of the winners; it cannot chain the way single linkage does,
// so a row of trees along a whole avenue does not become one hotspot.

import type { HotspotOptions, Shape, XY, XYZ } from "./05-define-the-contract";
import { convexHull, geometricMedian, weightedMedian } from "./07-measure-geometry";
import type { Item } from "./10-weigh-submissions";

export interface PointGroup {
  members: Item[];
  representative: { coords: XYZ[]; widthM: number; shape: Shape };
  footprint: XY[];
}

const shapeOf = (it: Item): Shape => (it.sub.shape === "square" ? "square" : "circle");

export function groupPoints(points: Item[], o: HotspotOptions): PointGroup[] {
  const n = points.length;
  if (n === 0) return [];
  const R = o.pointRadiusM;
  let maxHalf = 0;
  for (const p of points) maxHalf = Math.max(maxHalf, p.half);
  // Neighbour search on a hash grid: anything within R of the gap is within R + 2·maxHalf of the centre.
  const cell = R + 2 * maxHalf;
  const key = (cx: number, cy: number) => `${cx},${cy}`;
  const buckets = new Map<string, number[]>();
  for (let i = 0; i < n; i++) {
    const k = key(Math.floor(points[i]!.x / cell)!, Math.floor(points[i]!.y / cell));
    const b = buckets.get(k);
    if (b) b.push(i);
    else buckets.set(k, [i]);
  }
  const logW = Float64Array.from(points, (p) => Math.log(p.widthM));
  const square = Uint8Array.from(points, (p) => (shapeOf(p) === "square" ? 1 : 0));
  const shape2 = o.pointShapeSeparationM * o.pointShapeSeparationM;
  const sizeScale = o.pointSizeScaleM;
  const R2 = R * R;
  const px = Float64Array.from(points, (p) => p.x);
  const py = Float64Array.from(points, (p) => p.y);
  const ph = Float64Array.from(points, (p) => p.half);
  // Neighbours as CSR (index j and squared distance), in bucket order: deterministic for a canonical item order.
  const nearStart = new Int32Array(n + 1);
  let nearJ = new Int32Array(Math.max(16, n * 8));
  let nearD2 = new Float64Array(nearJ.length);
  let m = 0;
  for (let i = 0; i < n; i++) {
    const ax = px[i]!;
    const ay = py[i]!;
    const ah = ph[i]!;
    const cx = Math.floor(ax / cell);
    const cy = Math.floor(ay / cell);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = buckets.get(key(cx + dx, cy + dy));
        if (!bucket) continue;
        for (let q = 0; q < bucket.length; q++) {
          const j = bucket[q]!;
          const ex = ax - px[j]!;
          const ey = ay - py[j]!;
          const reach = R + ah + ph[j]!;
          const c2 = ex * ex + ey * ey;
          if (c2 > reach * reach) continue;
          const gap = Math.sqrt(c2) - ah - ph[j]!;
          const size = sizeScale * (logW[i]! - logW[j]!);
          const d2 = (gap > 0 ? gap * gap : 0) + size * size + (square[i] === square[j] ? 0 : shape2);
          if (d2 > R2) continue;
          if (m === nearJ.length) {
            const j2 = new Int32Array(m * 2);
            j2.set(nearJ);
            nearJ = j2;
            const d22 = new Float64Array(m * 2);
            d22.set(nearD2);
            nearD2 = d22;
          }
          nearJ[m]! = j;
          nearD2[m++] = d2;
        }
      }
    }
    nearStart[i + 1] = m;
  }
  const sigma2 = (R / 2) ** 2;
  const density = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = nearStart[i]!; k < nearStart[i + 1]!; k++) s += points[nearJ[k]!]!.weight * Math.exp(-nearD2[k]! / (2 * sigma2));
    density[i] = s;
  }
  const order = points.map((_, i) => i).sort((a, b) => density[b]! - density[a]! || a - b);

  const seedRank = new Int32Array(n).fill(-1);
  const seeds: number[] = [];
  for (const i of order) {
    let covered = false;
    for (let k = nearStart[i]!; k < nearStart[i + 1]! && !covered; k++) covered = seedRank[nearJ[k]!]! >= 0;
    if (covered) continue;
    seedRank[i] = seeds.length;
    seeds.push(i);
  }
  const groupOf = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    if (seedRank[i]! >= 0) {
      groupOf[i] = seedRank[i]!;
      continue;
    }
    let best = -1;
    let bestD = Infinity;
    for (let k = nearStart[i]!; k < nearStart[i + 1]!; k++) {
      const j = nearJ[k]!;
      if (seedRank[j]! < 0) continue;
      if (nearD2[k]! < bestD || (nearD2[k]! === bestD && seedRank[j]! < seedRank[best]!)) {
        best = j!;
        bestD = nearD2[k]!;
      }
    }
    groupOf[i] = seedRank[best]!;
  }
  const groups: Item[][] = seeds.map(() => []);
  for (let i = 0; i < n; i++) groups[groupOf[i]!]!.push(points[i]!);
  return groups.map((members) => describePointGroup(members));
}

function describePointGroup(members: Item[]): PointGroup {
  const weights = members.map((m) => m.weight);
  const [x, y] = geometricMedian(members.map((m) => [m.x, m.y] as XY), weights);
  const W = weights.reduce((s, w) => s + w, 0);
  const z = members.reduce((s, m) => s + m.z * m.weight, 0) / W;
  const widthM = weightedMedian(members.map((m) => m.widthM), weights);
  let square = 0;
  let circle = 0;
  for (const m of members) {
    if (shapeOf(m) === "square") square += m.weight;
    else circle += m.weight;
  }
  const shape: Shape = square > circle ? "square" : "circle";
  const outline: XY[] = [];
  for (const m of members) {
    if (shapeOf(m) === "square") {
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) outline.push([m.x + sx! * m.half, m.y + sy! * m.half]);
    } else {
      for (let k = 0; k < 16; k++) {
        const a = (k * Math.PI) / 8;
        outline.push([m.x + Math.cos(a) * m.half, m.y + Math.sin(a) * m.half]);
      }
    }
  }
  return { members, representative: { coords: [[x, y, z]], widthM, shape }, footprint: convexHull(outline) };
}
