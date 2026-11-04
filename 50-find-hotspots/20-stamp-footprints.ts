// Stamp every drawing's footprint onto one plan-view grid: a dot stamps its disc or (turned) square or rectangle,
// a path its buffered polyline (half its width each side). One function for both, since a
// place and a path are both an area someone selected. Each stamp records, per cell, the
// covered fraction and the heat the drawing leaves there.
//
// Heat means demand, so every submission adds the same total heat however wide its brush is:
// as much as a heatReferenceWidthM (2 m) brush would. A wider brush spreads that heat over more
// ground, thinner. A dot's cells get weight × refArea / cell² shared out by coverage; a path's
// get weight × (refWidth / width) × coverage, so one person's 8 m path reads as one person over
// a wide strip, not as four people. Each path is first stamped into a scratch layer by max, so
// its own joints and overlaps count once.
//
// Coverage is kept as CSR by cell (two passes: count per cell, then fill): memory is the total
// of stamped cells, never types × cells. The point and line layers (heat mass by kind) are
// filled on the way.

import type { HotspotOptions } from "./05-define-the-contract";
import { capsuleRowSpan, hyp } from "./07-measure-geometry";
import type { Item } from "./10-weigh-submissions";

export interface Frame {
  originX: number;
  originY: number;
  cellM: number;
  width: number;
  height: number;
}

export interface Stamps {
  frame: Frame;
  /** Per item: its stamped cells are cellOf[itemStart[k] .. itemStart[k + 1]). */
  itemStart: Int32Array;
  cellOf: Int32Array;
  /** CSR by cell: the stamps on cell i are entries cellStart[i] .. cellStart[i + 1]. */
  cellStart: Int32Array;
  /** Per entry: the item's index and the heat it leaves on the cell (its coverage × its heat per covered cell). */
  entryItem: Int32Array;
  entryHeat: Float32Array;
  /** Heat mass per cell from points and from lines. */
  point: Float32Array;
  line: Float32Array;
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

/** The cells one drawing covers, collected in `touched` (cell ids) with their coverage in `scratch` (reset by the caller). */
export interface Footprint {
  cells: Int32Array;
  n: number;
  scratch: Float32Array;
}

export function newFootprint(cells: number): Footprint {
  return { cells: new Int32Array(Math.max(16, Math.min(cells, 1 << 16))), n: 0, scratch: new Float32Array(cells) };
}

function touch(fp: Footprint, i: number, cov: number): void {
  if (fp.scratch[i] === 0) {
    if (fp.n === fp.cells.length) {
      const grown = new Int32Array(fp.cells.length * 2);
      grown.set(fp.cells);
      fp.cells = grown;
    }
    fp.cells[fp.n++] = i;
  }
  if (cov > fp.scratch[i]!) fp.scratch[i] = cov;
}

/** Stamp one drawing: a dot's disc or square, or a path buffered by half its width (round joins, butt ends). */
export function stampFootprint(fp: Footprint, f: Frame, it: Item): void {
  const { originX, originY, cellM, width, height } = f;
  const h = it.half;
  if (it.sub.kind === "point") {
    const square = it.sub.shape === "square";
    // a rectangle: half its length along its turned Y axis (a square's is its half-width)
    const len = square ? it.sub.lengthM : undefined;
    const hl = len !== undefined && Number.isFinite(len) ? Math.min(50, Math.max(0.025, len / 2)) : h;
    // a turned square is covered by 4 × 4 samples per cell in its own frame (turned clockwise by `a`); a square repeats
    // every 90°, a rectangle every 180°
    const period = hl === h ? 90 : 180;
    const a = square ? (((it.sub.rotationDeg ?? 0) % period) + period) % period : 0;
    const turned = a > 1e-6;
    const cos = Math.cos((a * Math.PI) / 180);
    const sin = Math.sin((a * Math.PI) / 180);
    const reachX = turned ? hyp(h, hl) : h, reachY = turned ? hyp(h, hl) : hl;
    const c0 = Math.max(0, Math.floor((it.x - reachX - originX) / cellM));
    const c1 = Math.min(width - 1, Math.floor((it.x + reachX - originX) / cellM));
    const r0 = Math.max(0, Math.floor((it.y - reachY - originY) / cellM));
    const r1 = Math.min(height - 1, Math.floor((it.y + reachY - originY) / cellM));
    for (let row = r0; row <= r1; row++) {
      const cy = originY + (row + 0.5) * cellM;
      for (let col = c0; col <= c1; col++) {
        const cx = originX + (col + 0.5) * cellM;
        let cov: number;
        if (!square) cov = cover1d(hyp(cx - it.x, cy - it.y), h, cellM);
        else if (!turned) cov = cover1d(cx - it.x, h, cellM) * cover1d(cy - it.y, hl, cellM);
        else {
          let inside = 0;
          for (let sy = 0; sy < 4; sy++) {
            for (let sx = 0; sx < 4; sx++) {
              const dx = cx + ((sx + 0.5) / 4 - 0.5) * cellM - it.x;
              const dy = cy + ((sy + 0.5) / 4 - 0.5) * cellM - it.y;
              if (Math.abs(dx * cos - dy * sin) <= h && Math.abs(dx * sin + dy * cos) <= hl) inside++;
            }
          }
          cov = inside / 16;
        }
        if (cov > 0) touch(fp, row * width + col, cov);
      }
    }
    // A dot smaller than a cell between cell centres still stands somewhere: on the cell it is in.
    if (fp.n === 0) {
      const col = Math.floor((it.x - originX) / cellM);
      const row = Math.floor((it.y - originY) / cellM);
      if (col >= 0 && row >= 0 && col < width && row < height) touch(fp, row * width + col, Math.min(1, (Math.PI * h * h) / (cellM * cellM)));
    }
    return;
  }
  const p = it.painted!;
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
    // Round joins come from each segment's end disc; the path's first and last vertex get butt ends.
    const endDisc = s < last;
    const r0 = Math.max(0, Math.floor((Math.min(ay, ay + dy) - outer - originY) / cellM));
    const r1 = Math.min(height - 1, Math.floor((Math.max(ay, ay + dy) + outer - originY) / cellM));
    for (let row = r0; row <= r1; row++) {
      const cy = originY + (row + 0.5) * cellM;
      if (!capsuleRowSpan(span, cy, ax, ay, dx, dy, outer, false, endDisc)) continue;
      const hasCore = inner > 0 && capsuleRowSpan(core, cy, ax, ay, dx, dy, inner, false, endDisc);
      const c0 = Math.max(0, Math.ceil((span[0]! - originX) / cellM - 0.5));
      const c1 = Math.min(width - 1, Math.floor((span[1]! - originX) / cellM - 0.5));
      const py = cy - ay;
      const rowAt = row * width;
      for (let col = c0; col <= c1; col++) {
        const i = rowAt + col;
        if (fp.scratch[i] === 1) continue; // already fully covered by an earlier segment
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
        touch(fp, i, cov);
      }
    }
  }
}

export function stampAll(items: Item[], o: HotspotOptions, frame: Frame = chooseFrame(items, o)): Stamps {
  const n = frame.width * frame.height;
  const cellArea = frame.cellM * frame.cellM;
  const refArea = Math.PI * (o.heatReferenceWidthM / 2) ** 2;
  const fp = newFootprint(n);
  // Pass 1: every item's cells, in item order, and how many stamps each cell gets.
  const itemStart = new Int32Array(items.length + 1);
  let cellOf = new Int32Array(1024);
  let coverOf = new Float32Array(1024);
  let total = 0;
  const count = new Int32Array(n + 1);
  for (let k = 0; k < items.length; k++) {
    itemStart[k] = total;
    stampFootprint(fp, frame, items[k]!);
    if (total + fp.n > cellOf.length) {
      const size = Math.max(cellOf.length * 2, total + fp.n);
      const c = new Int32Array(size);
      c.set(cellOf.subarray(0, total));
      cellOf = c;
      const v = new Float32Array(size);
      v.set(coverOf.subarray(0, total));
      coverOf = v;
    }
    for (let j = 0; j < fp.n; j++) {
      const i = fp.cells[j]!;
      cellOf[total] = i;
      coverOf[total++] = fp.scratch[i]!;
      fp.scratch[i] = 0;
      count[i + 1]!++;
    }
    fp.n = 0;
  }
  itemStart[items.length] = total;
  // Pass 2: prefix sums, then fill each cell's entries (items in order, so each cell's list is canonical).
  const cellStart = count;
  for (let i = 0; i < n; i++) cellStart[i + 1]! += cellStart[i]!;
  const fill = cellStart.slice(0, n);
  const entryItem = new Int32Array(total);
  const entryHeat = new Float32Array(total);
  const point = new Float32Array(n);
  const line = new Float32Array(n);
  for (let k = 0; k < items.length; k++) {
    const it = items[k]!;
    const a = itemStart[k]!;
    const b = itemStart[k + 1]!;
    let perCover: number;
    if (it.sub.kind === "point") {
      let sum = 0;
      for (let e = a; e < b; e++) sum += coverOf[e]!;
      perCover = sum > 0 ? (it.weight * refArea) / cellArea / sum : 0;
    } else {
      perCover = it.weight * (o.heatReferenceWidthM / it.widthM);
    }
    const layer = it.sub.kind === "point" ? point : line;
    for (let e = a; e < b; e++) {
      const i = cellOf[e]!;
      const at = fill[i]!++;
      const heat = coverOf[e]! * perCover;
      entryItem[at] = k;
      entryHeat[at] = heat;
      layer[i]! += heat;
    }
  }
  return { frame, itemStart, cellOf: cellOf.slice(0, total), cellStart, entryItem, entryHeat, point, line };
}
