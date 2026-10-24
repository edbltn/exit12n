// Shortest path over the terrain surface between two grid cells: A* on the
// height grid with a 16-connected neighbourhood and true 3D edge lengths,
// then a string-pulling pass that drops cells whose removal leaves the 3D
// length unchanged, so the result is a clean polyline rather than a staircase.
// Pure and worker-friendly: takes a plain HeightField, not the GroundGrid.

export interface HeightField {
  width: number;
  height: number;
  cellEastM: number;
  cellNorthM: number;
  heights: Float32Array;
}

export type Cell = [number, number]; // [col, row]
/** Point in grid metres: x east, y south-to-north flipped later by the caller; z metres. */
type GridXYZ = [number, number, number];

interface SurfacePath {
  cells: Cell[];
  /** Vertex cell centres in grid metres (x = col·cellEastM, y = row·cellNorthM, z = height). */
  points: GridXYZ[];
  /** 3D length of the path draped on the surface (see densify), ≥ the 3D chord. */
  lengthM: number;
}

// 16-connected: king moves plus knight moves, so headings come in 22.5° steps.
const OFFSETS: Cell[] = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
  [2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [1, -2], [-1, 2], [-1, -2],
];

function heightAt(f: HeightField, c: number, r: number): number {
  return f.heights[r * f.width + c]!;
}

function toPoint(f: HeightField, [c, r]: Cell): GridXYZ {
  return [c * f.cellEastM, r * f.cellNorthM, heightAt(f, c, r)];
}

function dist3(a: GridXYZ, b: GridXYZ): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function chord3D(f: HeightField, a: Cell, b: Cell): number {
  return dist3(toPoint(f, a), toPoint(f, b));
}

export function polylineLength(points: GridXYZ[]): number {
  let s = 0;
  for (let i = 1; i < points.length; i++) s += dist3(points[i - 1]!, points[i]!);
  return s;
}

/** Binary min-heap keyed by f-score, holding node indices. */
class Heap {
  private keys: number[] = [];
  private ids: number[] = [];
  get size() { return this.ids.length; }
  push(key: number, id: number) {
    this.keys.push(key); this.ids.push(id);
    let i = this.ids.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p]! <= this.keys[i]!) break;
      this.swap(i, p); i = p;
    }
  }
  pop(): number {
    const top = this.ids[0]!;
    const lk = this.keys.pop()!, li = this.ids.pop()!;
    if (this.ids.length) {
      this.keys[0] = lk; this.ids[0] = li;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < this.ids.length && this.keys[l]! < this.keys[m]!) m = l;
        if (r < this.ids.length && this.keys[r]! < this.keys[m]!) m = r;
        if (m === i) break;
        this.swap(i, m); i = m;
      }
    }
    return top;
  }
  private swap(i: number, j: number) {
    [this.keys[i], this.keys[j]] = [this.keys[j]!, this.keys[i]!];
    [this.ids[i], this.ids[j]] = [this.ids[j]!, this.ids[i]!];
  }
}

export function shortestSurfacePath(f: HeightField, start: Cell, goal: Cell): SurfacePath {
  const clamp = ([c, r]: Cell): Cell => [
    Math.min(f.width - 1, Math.max(0, Math.round(c))),
    Math.min(f.height - 1, Math.max(0, Math.round(r))),
  ];
  start = clamp(start); goal = clamp(goal);
  const W = f.width, H = f.height;
  const sId = start[1] * W + start[0], gId = goal[1] * W + goal[0];
  if (sId === gId) return { cells: [start], points: [toPoint(f, start)], lengthM: 0 };

  const g = new Float64Array(W * H).fill(Infinity);
  const came = new Int32Array(W * H).fill(-1);
  const closed = new Uint8Array(W * H);
  const heap = new Heap();
  const gx = goal[0] * f.cellEastM, gy = goal[1] * f.cellNorthM;
  const h = (c: number, r: number) => Math.hypot(c * f.cellEastM - gx, r * f.cellNorthM - gy); // 2D chord ≤ 3D length: admissible
  g[sId] = 0;
  heap.push(h(start[0], start[1]), sId);

  while (heap.size) {
    const id = heap.pop()!;
    if (closed[id]) continue;
    closed[id] = 1;
    if (id === gId) break;
    const c = id % W, r = (id - c) / W;
    const hz = f.heights[id]!;
    for (const [dc, dr] of OFFSETS) {
      const nc = c + dc, nr = r + dr;
      if (nc < 0 || nr < 0 || nc >= W || nr >= H) continue;
      const nid = nr * W + nc;
      if (closed[nid]) continue;
      // Knight moves jump a cell: sample the surface halfway so a one-cell-thin
      // wall (a viaduct parapet, a kerb wall) is still paid for.
      const cost = Math.abs(dc) + Math.abs(dr) === 3
        ? (() => { const mz = bilinear(f, c + dc / 2, r + dr / 2); const hx = dc * f.cellEastM / 2, hy = dr * f.cellNorthM / 2;
                   return Math.hypot(hx, hy, mz - hz) + Math.hypot(hx, hy, f.heights[nid]! - mz); })()
        : Math.hypot(dc * f.cellEastM, dr * f.cellNorthM, f.heights[nid]! - hz);
      const ng = g[id]! + cost;
      if (ng < g[nid]!) {
        g[nid] = ng; came[nid] = id;
        heap.push(ng + h(nc, nr), nid);
      }
    }
  }
  if (came[gId]! < 0) throw new Error("no path");

  const cells: Cell[] = [];
  for (let id = gId; id >= 0; id = came[id]!) { cells.push([id % W, Math.floor(id / W)]); if (id === sId) break; }
  cells.reverse();
  const pulled = stringPull(f, cells);
  const points = pulled.map((cell) => toPoint(f, cell));
  // Length of the path as it lies on the surface (the pulled segments re-draped), not of its chords.
  return { cells: pulled, points, lengthM: polylineLength(densify(f, pulled, 0.5)) };
}

/**
 * Drop intermediate cells when the straight 3D segment across them is (within
 * tolerance) as long as the surface path through them, i.e. the surface is
 * planar enough there that the staircase was only a grid artefact. Segments
 * are checked against the terrain by sampling along them, so a shortcut can't
 * cut through a bump the search went around.
 */
function stringPull(f: HeightField, cells: Cell[]): Cell[] {
  const tol = 0.005;
  if (cells.length <= 2) return cells;
  const out: Cell[] = [cells[0]!];
  let i = 0;
  while (i < cells.length - 1) {
    let j = cells.length - 1;
    for (; j > i + 1; j--) {
      const direct = sampledLength(f, cells[i]!, cells[j]!);
      const via = polylineLength(cells.slice(i, j + 1).map((c) => toPoint(f, c)));
      // The straight draped segment may be a little SHORTER than the grid staircase (headings off
      // the 22.5° lattice); only a LONGER one means it climbs something the search went around.
      if (direct <= via * (1 + tol)) break;
    }
    out.push(cells[j]!);
    i = j;
  }
  return out;
}

/** 3D length of the straight line from a to b draped onto the field (bilinear), sampled every ~half cell. */
function sampledLength(f: HeightField, a: Cell, b: Cell): number {
  const n = Math.max(2, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 2));
  let s = 0;
  let prev: GridXYZ | null = null;
  for (let k = 0; k <= n; k++) {
    const c = a[0] + ((b[0] - a[0]) * k) / n, r = a[1] + ((b[1] - a[1]) * k) / n;
    const p: GridXYZ = [c * f.cellEastM, r * f.cellNorthM, bilinear(f, c, r)];
    if (prev) s += dist3(prev, p);
    prev = p;
  }
  return s;
}

function bilinear(f: HeightField, c: number, r: number): number {
  const c0 = Math.max(0, Math.min(f.width - 1, Math.floor(c))), r0 = Math.max(0, Math.min(f.height - 1, Math.floor(r)));
  const c1 = Math.min(c0 + 1, f.width - 1), r1 = Math.min(r0 + 1, f.height - 1);
  const fc = Math.min(1, Math.max(0, c - c0)), fr = Math.min(1, Math.max(0, r - r0));
  const h = f.heights, W = f.width;
  const top = h[r0 * W + c0]! * (1 - fc) + h[r0 * W + c1]! * fc;
  const bot = h[r1 * W + c0]! * (1 - fc) + h[r1 * W + c1]! * fc;
  return top * (1 - fr) + bot * fr;
}

/** Densify a polyline (grid metres) to roughly `stepM` spacing, re-draping each point onto the field. */
export function densify(f: HeightField, cells: Cell[], stepM = 1): GridXYZ[] {
  const out: GridXYZ[] = [];
  for (let i = 0; i < cells.length; i++) {
    if (i === 0) { out.push(toPoint(f, cells[0]!)); continue; }
    const [c0, r0] = cells[i - 1]!, [c1, r1] = cells[i]!;
    const len = Math.hypot((c1 - c0) * f.cellEastM, (r1 - r0) * f.cellNorthM);
    const n = Math.max(1, Math.ceil(len / stepM));
    for (let k = 1; k <= n; k++) {
      const c = c0 + ((c1 - c0) * k) / n, r = r0 + ((r1 - r0) * k) / n;
      out.push([c * f.cellEastM, r * f.cellNorthM, bilinear(f, c, r)]);
    }
  }
  return out;
}
