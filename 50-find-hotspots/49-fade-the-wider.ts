// Wider overlapping proposals paint fainter, so the narrower reads on top: a fork that widens a
// lane, or any drawing of the same type laid over a narrower one. Within each set of same-type
// drawings joined by overlaps (footprints that touch: plan distance under the two half-widths),
// the distinct widths are ranked narrowest first, and a drawing's strength is WIDER_STEP to the
// power of its rank (the narrowest 1, the next 0.6, then 0.36, ...), whatever the votes; the
// vote-scaled opacity applies on top. The drawings' painter and the heat both call this.
import type { XYZ } from "./05-define-the-contract";
import { hyp, nearestOnPolyline } from "./07-measure-geometry";

/** Each wider width in an overlapping set paints at this share of the next narrower one. */
export const WIDER_STEP = 0.6;
/** Widths closer than this (metres) count as the same width. */
const SAME_WIDTH_M = 0.05;
/** The bucket grid that finds candidate overlaps, metres. */
const BUCKET_M = 16;

export interface FootprintRow {
  id: string;
  kind: "point" | "line";
  typeId: string;
  widthM: number;
  coords: readonly (readonly number[])[];
}

function xyz(c: readonly number[]): XYZ { return [c[0] ?? 0, c[1] ?? 0, c[2] ?? 0]; }

/** Whether segments ab and cd cross (proper or touching). */
function segmentsCross(a: XYZ, b: XYZ, c: XYZ, d: XYZ): boolean {
  const o = (p: XYZ, q: XYZ, r: XYZ) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/** Whether two centrelines (a dot is a one-point line) come nearer than `thr`: stops at the first proof. */
function nearerThan(p: XYZ[], q: XYZ[], thr: number): boolean {
  if (p.length === 1 && q.length === 1) return hyp(p[0]![0] - q[0]![0], p[0]![1] - q[0]![1]) < thr;
  if (q.length > 1) for (const v of p) if (nearestOnPolyline(v[0], v[1], q).d < thr) return true;
  if (p.length > 1) for (const v of q) if (nearestOnPolyline(v[0], v[1], p).d < thr) return true;
  if (p.length > 1 && q.length > 1)
    for (let i = 1; i < p.length; i++) for (let j = 1; j < q.length; j++) if (segmentsCross(p[i - 1]!, p[i]!, q[j - 1]!, q[j]!)) return true;
  return false;
}

function boxOf(r: FootprintRow): [number, number, number, number] {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const c of r.coords) { w = Math.min(w, c[0]!); e = Math.max(e, c[0]!); s = Math.min(s, c[1]!); n = Math.max(n, c[1]!); }
  const h = r.widthM / 2;
  return [w - h, s - h, e + h, n + h];
}

/** Whether two drawings' footprints overlap: their centrelines nearer than the two half-widths. */
export function footprintsOverlap(a: FootprintRow, b: FootprintRow): boolean {
  if (!a.coords.length || !b.coords.length) return false;
  const [aw, as, ae, an] = boxOf(a), [bw, bs, be, bn] = boxOf(b);
  if (aw >= be || bw >= ae || as >= bn || bs >= an) return false;
  return nearerThan(a.coords.map(xyz), b.coords.map(xyz), (a.widthM + b.widthM) / 2);
}

/** Each drawing's strength in [0, 1]: 1 unless a narrower drawing of its type overlaps its set. The overlaps
 *  are found geometrically, unless `overlaps` names them: it calls `join(i, j)` for rows i and j (indices into
 *  `rows`) whose footprints overlap, as the hotspot finder does from its stamped cells. */
export function fadeTheWider(rows: readonly FootprintRow[], overlaps?: (join: (i: number, j: number) => void) => void): Map<string, number> {
  if (overlaps) return fadeJoined(rows, overlaps);
  const out = new Map<string, number>();
  const byType = new Map<string, FootprintRow[]>();
  for (const r of rows) {
    out.set(r.id, 1);
    const list = byType.get(r.typeId);
    if (list) list.push(r); else byType.set(r.typeId, [r]);
  }
  for (const list of byType.values()) {
    if (list.length < 2) continue;
    let lo = Infinity, hi = -Infinity;
    for (const r of list) { lo = Math.min(lo, r.widthM); hi = Math.max(hi, r.widthM); }
    if (hi - lo <= SAME_WIDTH_M) continue; // one width: nothing to fade
    // union-find over overlapping pairs; the candidates share a cell of a bucket grid over their
    // boxes, and each pair is tried once, in the first cell they share
    const boxes = list.map(boxOf), pts = list.map((r) => r.coords.map(xyz));
    const cellsOf = boxes.map(([w, s, e, n]) => [Math.floor(w / BUCKET_M), Math.floor(s / BUCKET_M), Math.floor(e / BUCKET_M), Math.floor(n / BUCKET_M)] as const);
    const parent = list.map((_, i) => i);
    const find = (i: number): number => { while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!; return i; };
    const buckets = new Map<number, number[]>();
    cellsOf.forEach(([x0, y0, x1, y1], i) => {
      for (let bx = x0; bx <= x1; bx++)
        for (let by = y0; by <= y1; by++) {
          const key = bx * 1_000_003 + by, b = buckets.get(key);
          if (b) b.push(i); else buckets.set(key, [i]);
        }
    });
    for (const [key, b] of buckets) {
      for (let x = 0; x < b.length; x++)
        for (let y = x + 1; y < b.length; y++) {
          const i = b[x]!, j = b[y]!;
          if (find(i) === find(j)) continue;
          const ci = cellsOf[i]!, cj = cellsOf[j]!;
          if (Math.max(ci[0], cj[0]) * 1_000_003 + Math.max(ci[1], cj[1]) !== key) continue; // tried in their first shared cell
          const [aw, as, ae, an] = boxes[i]!, [bw, bs, be, bn] = boxes[j]!;
          if (aw >= be || bw >= ae || as >= bn || bs >= an) continue;
          if (nearerThan(pts[i]!, pts[j]!, (list[i]!.widthM + list[j]!.widthM) / 2)) parent[find(i)] = find(j);
        }
    }
    rankTheSets(list, find, out);
  }
  return out;
}

/** The fade of each set of overlapping drawings: their distinct widths ranked narrowest first, WIDER_STEP^rank. */
function rankTheSets(list: readonly FootprintRow[], find: (i: number) => number, out: Map<string, number>): void {
  const sets = new Map<number, FootprintRow[]>();
  list.forEach((r, i) => { const k = find(i); const s = sets.get(k); if (s) s.push(r); else sets.set(k, [r]); });
  for (const set of sets.values()) {
    if (set.length < 2) continue;
    const widths = set.map((r) => r.widthM).sort((a, b) => a - b);
    const steps: number[] = [];
    for (const w of widths) if (!steps.length || w - steps[steps.length - 1]! > SAME_WIDTH_M) steps.push(w);
    if (steps.length < 2) continue;
    for (const r of set) {
      let rank = 0;
      while (rank + 1 < steps.length && r.widthM - steps[rank + 1]! > -SAME_WIDTH_M) rank++;
      out.set(r.id, Math.pow(WIDER_STEP, rank));
    }
  }
}

/** The same rule over overlaps the caller names; only rows of the same type are joined. */
function fadeJoined(rows: readonly FootprintRow[], overlaps: (join: (i: number, j: number) => void) => void): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows) out.set(r.id, 1);
  const parent = rows.map((_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!; return i; };
  overlaps((i, j) => {
    if (rows[i]!.typeId !== rows[j]!.typeId) return;
    const a = find(i), b = find(j);
    if (a !== b) parent[a] = b;
  });
  rankTheSets(rows, find, out);
  return out;
}
