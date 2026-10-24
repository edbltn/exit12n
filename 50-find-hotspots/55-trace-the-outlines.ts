// Trace a cluster's outline on the label grid with marching squares: the samples are the
// cell centres, "in" where the label is the cluster's, and each 2×2 square of samples adds
// the segment(s) between the midpoints of its in/out edges. Chained, the segments are the
// cluster's rings: a thin line half a cell outside its in-cells, cut at 45° across corners,
// never through another cluster's cell. The two saddle cases keep their diagonal corners
// apart, so clusters touching corner to corner stay two rings. Every cluster is traced in
// one pass over the squares around labelled cells.

import type { XY } from "./05-define-the-contract";
import type { Frame } from "./20-stamp-footprints";

// Per case (bl = 1, br = 2, tr = 4, tl = 8): the edges each segment joins. B bottom, R right, T top, L left.
type Edge = "B" | "R" | "T" | "L";
const CASES: [Edge, Edge][][] = [
  [], [["L", "B"]], [["B", "R"]], [["L", "R"]], [["R", "T"]], [["L", "B"], ["R", "T"]], [["B", "T"]], [["L", "T"]],
  [["T", "L"]], [["B", "T"]], [["B", "R"], ["T", "L"]], [["R", "T"]], [["L", "R"]], [["B", "R"]], [["L", "B"]], [],
];

/** Every cluster's rings in one pass: only the squares that touch a labelled cell are looked at,
 *  so the cost follows the stamped cells, not the grid. `label` holds 0 .. count − 1 or −1. */
export function traceOutlines(label: Int32Array, f: Frame, count: number): XY[][][] {
  const { width, height, originX, originY, cellM } = f;
  const at = (c: number, r: number) => (c >= 0 && r >= 0 && c < width && r < height ? label[r * width + c]! : -1);
  // Samples run from −1 to width (and height) so a cluster on the grid's edge still closes.
  const W = width + 2;
  const key = (c: number, r: number, vertical: number) => ((r + 1) * W + (c + 1)) * 2 + vertical;
  const edgeKey = (e: Edge, c: number, r: number) => (e === "B" ? key(c, r, 0) : e === "T" ? key(c, r + 1, 0) : e === "L" ? key(c, r, 1) : key(c + 1, r, 1));
  const pos = (k: number): XY => {
    const v = k & 1;
    const cell = k >> 1;
    const c = (cell % W) - 1;
    const r = Math.floor(cell / W) - 1;
    return v ? [originX + (c + 0.5) * cellM, originY + (r + 1) * cellM] : [originX + (c + 1) * cellM, originY + (r + 0.5) * cellM];
  };
  const segs: number[][] = Array.from({ length: count }, () => []);
  const visited = new Uint8Array((width + 1) * (height + 1));
  const square = (c: number, r: number) => {
    const v = (r + 1) * (width + 1) + (c + 1);
    if (visited[v]) return;
    visited[v] = 1;
    const bl = at(c, r), br = at(c + 1, r), tr = at(c + 1, r + 1), tl = at(c, r + 1);
    for (let q = 0; q < 4; q++) {
      const id = q === 0 ? bl : q === 1 ? br : q === 2 ? tr : tl;
      // each label once per square
      if (id < 0 || (q > 0 && id === bl) || (q > 1 && id === br) || (q > 2 && id === tr)) continue;
      const k = (bl === id ? 1 : 0) | (br === id ? 2 : 0) | (tr === id ? 4 : 0) | (tl === id ? 8 : 0);
      for (const [a, b] of CASES[k]!) segs[id]!.push(edgeKey(a, c, r), edgeKey(b, c, r));
    }
  };
  for (let i = 0; i < label.length; i++) {
    const id = label[i]!;
    if (id < 0) continue;
    const c = i % width;
    const r = (i / width) | 0;
    // a cell whose eight neighbours share its label only has inside squares around it
    if (c > 0 && r > 0 && c < width - 1 && r < height - 1) {
      const up = i + width, dn = i - width;
      if (label[i - 1] === id && label[i + 1] === id && label[up] === id && label[dn] === id &&
          label[up - 1] === id && label[up + 1] === id && label[dn - 1] === id && label[dn + 1] === id) continue;
    }
    square(c - 1, r - 1);
    square(c, r - 1);
    square(c - 1, r);
    square(c, r);
  }
  return segs.map((flat) => chain(flat, pos));
}

/** Chain undirected segments (flat pairs of edge keys, each key on exactly two segments) into rings, largest first. */
function chain(flat: number[], pos: (k: number) => XY): XY[][] {
  const n = flat.length / 2;
  const ends = new Map<number, number>(); // key → first segment through it; the second is found by `other`
  const other = new Int32Array(flat.length).fill(-1); // per segment end: the segment end sharing its key
  for (let e = 0; e < flat.length; e++) {
    const k = flat[e]!;
    const first = ends.get(k);
    if (first === undefined) ends.set(k, e);
    else {
      other[first] = e;
      other[e] = first;
    }
  }
  const used = new Uint8Array(n);
  const rings: XY[][] = [];
  for (let s0 = 0; s0 < n; s0++) {
    if (used[s0]) continue;
    const ring: XY[] = [];
    let e = 2 * s0; // walk: enter a segment at end e, leave by its other end
    while (!used[e >> 1]) {
      used[e >> 1] = 1;
      ring.push(pos(flat[e]!));
      const out = e ^ 1;
      const next = other[out]!;
      if (next < 0) break;
      e = next;
    }
    rings.push(simplifyStraight(ring));
  }
  rings.sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)));
  return rings;
}

/** Drop the vertices in the middle of straight runs. */
function simplifyStraight(ring: XY[]): XY[] {
  if (ring.length < 4) return ring;
  const out: XY[] = [];
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[(i + n - 1) % n]!;
    const b = ring[i]!;
    const c = ring[(i + 1) % n]!;
    const cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
    if (Math.abs(cross) > 1e-9) out.push(b);
  }
  return out.length >= 3 ? out : ring;
}

/** Signed area (shoelace). */
export function area(ring: XY[]): number {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!;
    const q = ring[(i + 1) % ring.length]!;
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}
