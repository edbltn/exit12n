// Paint every submission onto a plan-view grid, points and lines on separate
// layers. Heat means demand, so every submission adds the same total heat
// however wide its brush is: as much as a heatReferenceWidthM (2 m) brush
// would. A wider brush spreads that heat over more ground, thinner. A cell gets
//   weight × (fraction of the cell the brush covers) × intensity,
// with intensity = reference width / width for lines and reference area /
// brush area for points (a 2 m-wide circle is the reference area). One
// person's 8 m line therefore reads as one person over a wide strip, not as
// four people, and five overlapping 1.8 m bike lanes read hotter. The brush
// still decides where the heat lands, and how wide. Each line is first painted
// into a scratch layer by max, so its own joints and overlaps count once.
//
// The combined view borrows borderline's exposure (The Drawn World, weighAll):
// values are first raised to `exposureGamma` (borderline divides by a square
// root for the same reason: one drawing should still show beside a crowd), each
// layer is scaled so its busiest cells (the `exposurePercentile`) reach darkness
// `exposure`, and the two are stacked as optical depth,
// 1 − exp(−(kp·P^γ + kl·L^γ)). Neither kind can drown the other, and adding
// more submissions never turns the map solid.

import type { HeatGrid, HotspotOptions } from "./05-define-the-contract";
import { capsuleRowSpan, hyp } from "./07-measure-geometry";
import type { Item } from "./10-weigh-submissions";

interface Frame {
  originX: number;
  originY: number;
  cellM: number;
  width: number;
  height: number;
}

export function chooseFrame(items: Item[], o: HotspotOptions): Frame {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  if (o.bounds) {
    ({ minX, minY, maxX, maxY } = o.bounds);
  } else {
    for (const it of items) {
      const pts = it.painted ?? [[it.x, it.y, it.z]];
      for (const c of pts) {
        minX = Math.min(minX, c[0] - it.half);
        minY = Math.min(minY, c[1] - it.half);
        maxX = Math.max(maxX, c[0] + it.half);
        maxY = Math.max(maxY, c[1] + it.half);
      }
    }
    if (!Number.isFinite(minX)) {
      minX = minY = 0;
      maxX = maxY = 1;
    }
  }
  // Data extents get one cell of margin; a caller's bounds are taken as given.
  const pad = o.bounds ? 0 : 1;
  const extent = Math.max(maxX - minX, maxY - minY);
  for (let k = Math.max(1, Math.floor(extent / (o.maxGridSide * o.cellM))); ; k++) {
    const cellM = o.cellM * k;
    const originX = (Math.floor(minX / cellM) - pad) * cellM;
    const originY = (Math.floor(minY / cellM) - pad) * cellM;
    const width = Math.max(1, Math.ceil((maxX - originX) / cellM) + pad);
    const height = Math.max(1, Math.ceil((maxY - originY) / cellM) + pad);
    if (Math.max(width, height) <= o.maxGridSide) return { originX, originY, cellM, width, height };
  }
}

/** Fraction of [c − cell/2, c + cell/2] inside [−half, half], for a centre offset d. */
function cover1d(d: number, half: number, cell: number): number {
  const lo = Math.max(d - cell / 2, -half);
  const hi = Math.min(d + cell / 2, half);
  return hi > lo ? (hi - lo) / cell : 0;
}

function paintPoint(layer: Float32Array, f: Frame, it: Item, refArea: number): void {
  const { originX, originY, cellM, width, height } = f;
  const r = it.half;
  const shape = it.sub.shape === "square" ? "square" : "circle";
  const w = (it.weight * refArea) / (4 * r * r); // squares only; circles are normalized below
  if (shape === "circle" && r < cellM) {
    // Smaller than a cell: deposit the brush's heat bilinearly so its total is kept.
    const mass = (it.weight * refArea) / (cellM * cellM);
    const gx = (it.x - originX) / cellM - 0.5;
    const gy = (it.y - originY) / cellM - 0.5;
    const c0 = Math.floor(gx);
    const r0 = Math.floor(gy);
    const fx = gx - c0;
    const fy = gy - r0;
    const put = (c: number, rr: number, w: number) => {
      if (c >= 0 && rr >= 0 && c < width && rr < height) layer[rr * width + c]! += mass * w;
    };
    put(c0, r0, (1 - fx) * (1 - fy));
    put(c0 + 1, r0, fx * (1 - fy));
    put(c0, r0 + 1, (1 - fx) * fy);
    put(c0 + 1, r0 + 1, fx * fy);
    return;
  }
  const c0 = Math.max(0, Math.floor((it.x - r - originX) / cellM));
  const c1 = Math.min(width - 1, Math.floor((it.x + r - originX) / cellM));
  const r0 = Math.max(0, Math.floor((it.y - r - originY) / cellM));
  const r1 = Math.min(height - 1, Math.floor((it.y + r - originY) / cellM));
  if (shape === "square") {
    // Exact: the product of the two 1D overlaps.
    for (let row = r0; row <= r1; row++) {
      const cy = originY + (row + 0.5) * cellM;
      for (let col = c0; col <= c1; col++) {
        const cov = cover1d(originX + (col + 0.5) * cellM - it.x, r, cellM) * cover1d(cy - it.y, r, cellM);
        if (cov > 0) layer[row * width + col]! += w * cov;
      }
    }
    return;
  }
  // Circles: the radial coverage is approximate (about +8 % at a 1-cell radius), so the
  // painted cells are rescaled to carry exactly the submission's total heat.
  const cells: number[] = [];
  const covs: number[] = [];
  let sum = 0;
  for (let row = r0; row <= r1; row++) {
    const cy = originY + (row + 0.5) * cellM;
    for (let col = c0; col <= c1; col++) {
      const cov = cover1d(hyp(originX + (col + 0.5) * cellM - it.x, cy - it.y), r, cellM);
      if (cov <= 0) continue;
      cells.push(row * width + col);
      covs.push(cov);
      sum += cov;
    }
  }
  const scale = sum > 0 ? (it.weight * refArea) / (cellM * cellM) / sum : 0;
  for (let k = 0; k < cells.length; k++) layer[cells[k]!]! += covs[k]! * scale;
}

/** Cells this line has touched so far: a reusable list sized to the grid (a line can touch each cell once). */
interface Touched {
  list: Int32Array;
  n: number;
}

function paintLine(layer: Float32Array, scratch: Float32Array, touched: Touched, f: Frame, it: Item, refWidth: number): void {
  const { originX, originY, cellM, width, height } = f;
  const p = it.painted!;
  const h = it.half;
  const last = p.length - 2;
  // Cell centres within h + cell/2 of the path can be touched; within h − cell/2 they are wholly inside.
  const outer = h + cellM / 2;
  const inner = h - cellM / 2;
  const span = new Float64Array(2);
  const core = new Float64Array(2);
  for (let s = 0; s <= last; s++) {
    const ax = p[s]![0];
    const ay = p[s]![1];
    const dx = p[s + 1]![0] - ax;
    const dy = p[s + 1]![1] - ay;
    const l2 = dx * dx + dy * dy;
    // Round joins come from each segment's end disc (the next segment's start disc would
    // repeat it); the path's first and last vertex get square (butt) ends.
    const startDisc = false;
    const endDisc = s < last;
    const r0 = Math.max(0, Math.floor((Math.min(ay, ay + dy) - outer - originY) / cellM));
    const r1 = Math.min(height - 1, Math.floor((Math.max(ay, ay + dy) + outer - originY) / cellM));
    for (let row = r0; row <= r1; row++) {
      const cy = originY + (row + 0.5) * cellM;
      if (!capsuleRowSpan(span, cy, ax, ay, dx, dy, outer, startDisc, endDisc)) continue;
      const hasCore = inner > 0 && capsuleRowSpan(core, cy, ax, ay, dx, dy, inner, startDisc, endDisc);
      const c0 = Math.max(0, Math.ceil((span[0]! - originX) / cellM - 0.5));
      const c1 = Math.min(width - 1, Math.floor((span[1]! - originX) / cellM - 0.5));
      const py = cy - ay;
      const rowAt = row * width;
      for (let col = c0; col <= c1; col++) {
        const i = rowAt + col;
        // Already fully covered by an earlier segment of this line: nothing to add.
        if (scratch[i] === 1) continue;
        const cx = originX + (col + 0.5) * cellM;
        let cov = 1;
        if (!hasCore || cx < core[0]! || cx > core[1]!) {
          const px = cx - ax;
          let t = l2 > 0 ? (px * dx + py * dy) / l2 : 0;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const ex = px - dx * t;
          const ey = py - dy * t;
          cov = cover1d(Math.sqrt(ex * ex + ey * ey), h, cellM);
          if (cov <= 0) continue;
        }
        if (scratch[i] === 0) touched.list[touched.n++] = i;
        if (cov > scratch[i]!) scratch[i] = cov;
      }
    }
  }
  const w = it.weight * (refWidth / it.widthM);
  const list = touched.list;
  for (let k = 0; k < touched.n; k++) {
    const i = list[k]!;
    layer[i]! += w * scratch[i]!;
    scratch[i] = 0;
  }
  touched.n = 0;
}

/** The value at fraction q of the non-zero cells (quickselect on a copy). */
function percentileOfNonZero(a: Float32Array, q: number): number {
  let n = 0;
  for (let i = 0; i < a.length; i++) if (a[i]! > 0) n++;
  if (n === 0) return 0;
  const v = new Float32Array(n);
  n = 0;
  for (let i = 0; i < a.length; i++) if (a[i]! > 0) v[n++] = a[i]!;
  const k = Math.min(n - 1, Math.floor(q * (n - 1)));
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const pivot = v[(lo + hi) >> 1]!;
    let i = lo;
    let j = hi;
    while (i <= j) {
      while (v[i]! < pivot) i++;
      while (v[j]! > pivot) j--;
      if (i <= j) {
        const t = v[i]!;
        v[i] = v[j]!;
        v[j] = t;
        i++;
        j--;
      }
    }
    if (k <= j) hi = j;
    else if (k >= i) lo = i;
    else break;
  }
  return v[k]!;
}

export function paintHeat(items: Item[], o: HotspotOptions): HeatGrid {
  const f = chooseFrame(items, o);
  const n = f.width * f.height;
  const point = new Float32Array(n);
  const line = new Float32Array(n);
  const scratch = new Float32Array(n);
  const refArea = Math.PI * (o.heatReferenceWidthM / 2) ** 2;
  const touched: Touched = { list: new Int32Array(n), n: 0 };
  for (const it of items) {
    if (it.sub.kind === "point") paintPoint(point, f, it, refArea);
    else paintLine(line, scratch, touched, f, it, o.heatReferenceWidthM);
  }
  const gamma = o.exposureGamma;
  const depth = -Math.log(1 - o.exposure);
  const pp = percentileOfNonZero(point, o.exposurePercentile);
  const lp = percentileOfNonZero(line, o.exposurePercentile);
  const pointScale = pp > 0 ? depth / Math.pow(pp, gamma) : 0;
  const lineScale = lp > 0 ? depth / Math.pow(lp, gamma) : 0;
  const combined = new Float32Array(n);
  const MAX_BELOW_ONE = 0.9999999;
  for (let i = 0; i < n; i++) {
    const p = point[i]!;
    const l = line[i]!;
    if (p <= 0 && l <= 0) continue;
    const d = (p > 0 ? pointScale * Math.pow(p, gamma) : 0) + (l > 0 ? lineScale * Math.pow(l, gamma) : 0);
    combined[i] = Math.min(MAX_BELOW_ONE, 1 - Math.exp(-d));
  }
  return { ...f, point, line, combined, pointScale, lineScale, exposureGamma: gamma };
}
