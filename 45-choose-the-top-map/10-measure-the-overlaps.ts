// Step 1: how much two proposals overlap, kept in a table so a run only measures what changed.
//
// A circle (as a 64-gon of the circle's own area) and a turned rectangle are convex: two of them are clipped exactly
// (Sutherland–Hodgman) and the overlap is the clipped polygon's shoelace area. A pair with a path is measured by
// scanline: along each row the shapes' spans are exact (the path's strokeOutline from 50-find-proposal-areas under nonzero
// winding, so a path that doubles back covers its ground once), and the rows are summed by the midpoint rule, spaced at
// most an eighth of the thinnest shape's width. A path's own area is measured the same way, so its area and its
// overlaps agree. The table finds candidate pairs on a uniform 10 m grid and keeps each pair's area under the two ids
// and geometry keys, so a placement or an edit costs one proposal's neighbours.

import { conflictRulesOf, mayCompete, type ConflictRules, type TopProposal, type XY } from "./05-define-the-contract";
import { simplify, strokeOutline } from "../50-find-proposal-areas/07-measure-geometry";

export interface Footprint {
  kind: "circle" | "rect" | "path";
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  /** Plan-view area in m². */
  area: number;
  /** The narrowest extent: a path's width, a circle's diameter, a rectangle's shorter side. Sets the scanline step. */
  thick: number;
  /** Counter-clockwise: a circle's equal-area 64-gon, a rectangle's corners, a path's stroke outline. */
  poly: XY[];
  /** Circle: centre and radius. Rectangle: centre, half extents along its turned X and Y axes, and its turn. */
  cx: number;
  cy: number;
  r: number;
  hu: number;
  hv: number;
  cos: number;
  sin: number;
}

const CIRCLE_SIDES = 64;
/** The 64-gon's circumradius over the circle's radius, so the polygon has the circle's area. */
const EQUAL_AREA = Math.sqrt((2 * Math.PI) / (CIRCLE_SIDES * Math.sin((2 * Math.PI) / CIRCLE_SIDES)));
/** Rows per thickness of the thinnest shape, and at least this many over the shared height. */
const ROWS_PER_WIDTH = 8;
const MIN_ROWS = 128;
const MAX_ROWS = 16384;
const CELL_M = 10;
/** Widths are clamped as the area finder clamps them: one mistyped width must not cover the map. */
const clampWidth = (w: number) => Math.min(100, Math.max(0.05, w));

/** The proposal's footprint, or null when it has none (no finite coordinates, a line of fewer than 2 points). */
export function footprintOf(p: Pick<TopProposal, "kind" | "shape" | "widthM" | "lengthM" | "rotationDeg" | "coords">): Footprint | null {
  if (!Number.isFinite(p.widthM)) return null;
  const w = clampWidth(p.widthM);
  if (p.kind === "line") {
    const pts = p.coords.filter((c) => Number.isFinite(c[0]) && Number.isFinite(c[1])).map((c) => [c[0], c[1], 0] as [number, number, number]);
    const distinct = pts.filter((c, i) => i === 0 || c[0] !== pts[i - 1]![0] || c[1] !== pts[i - 1]![1]);
    if (distinct.length < 2) return null;
    // a surface path is densified for the terrain; in plan view most of its points are collinear
    const poly = strokeOutline(simplify(distinct, Math.min(0.02, w / 50)), w / 2);
    const f: Footprint = { kind: "path", ...boxOf(poly), area: 0, thick: w, poly, cx: 0, cy: 0, r: 0, hu: 0, hv: 0, cos: 1, sin: 0 };
    f.area = scanArea(f, f, f.minY, f.maxY, w);
    return f;
  }
  const c = p.coords[0];
  if (!c || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) return null;
  const [cx, cy] = c;
  if (p.shape !== "square") {
    const r = w / 2;
    const R = r * EQUAL_AREA;
    const poly: XY[] = [];
    for (let i = 0; i < CIRCLE_SIDES; i++) {
      const a = (2 * Math.PI * i) / CIRCLE_SIDES;
      poly.push([cx + R * Math.cos(a), cy + R * Math.sin(a)]);
    }
    return { kind: "circle", minX: cx - r, minY: cy - r, maxX: cx + r, maxY: cy + r, area: Math.PI * r * r, thick: w, poly, cx, cy, r, hu: 0, hv: 0, cos: 1, sin: 0 };
  }
  const len = p.lengthM !== undefined && Number.isFinite(p.lengthM) && p.lengthM > 0 ? clampWidth(p.lengthM) : w;
  const t = (((p.rotationDeg ?? 0) * Math.PI) / 180) || 0;
  const cos = Math.cos(t);
  const sin = Math.sin(t);
  const hu = w / 2;
  const hv = len / 2;
  // turned clockwise from north: a local (u, v) sits at dx = u cos + v sin, dy = −u sin + v cos (20-stamp-footprints.ts)
  const at = (u: number, v: number): XY => [cx + u * cos + v * sin, cy - u * sin + v * cos];
  const poly = [at(-hu, -hv), at(hu, -hv), at(hu, hv), at(-hu, hv)];
  return { kind: "rect", ...boxOf(poly), area: w * len, thick: Math.min(w, len), poly, cx, cy, r: 0, hu, hv, cos, sin };
}

function boxOf(poly: XY[]): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of poly) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

/** Signed area, positive counter-clockwise. */
function shoelace(poly: XY[]): number {
  let s = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) s += poly[j]![0] * poly[i]![1] - poly[i]![0] * poly[j]![1];
  return s / 2;
}

/** Sutherland–Hodgman: the subject polygon clipped to a convex counter-clockwise one. */
function clipConvex(subject: XY[], clip: XY[]): XY[] {
  let out = subject;
  for (let i = 0, j = clip.length - 1; i < clip.length && out.length; j = i++) {
    const [ax, ay] = clip[j]!;
    const [bx, by] = clip[i]!;
    const ex = bx - ax, ey = by - ay;
    const side = (p: XY) => ex * (p[1] - ay) - ey * (p[0] - ax);
    const input = out;
    out = [];
    let prev = input[input.length - 1]!;
    let sp = side(prev);
    for (const cur of input) {
      const sc = side(cur);
      if (sc >= 0) {
        if (sp < 0) out.push(cross(prev, cur, sp, sc));
        out.push(cur);
      } else if (sp >= 0) out.push(cross(prev, cur, sp, sc));
      prev = cur;
      sp = sc;
    }
  }
  return out;
}

function cross(p: XY, q: XY, sp: number, sq: number): XY {
  const t = sp / (sp - sq);
  return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
}

/** The x-spans of f along the row at y, as [x0, x1, x0, x1, ...] ascending and disjoint, into out. */
function rowSpans(f: Footprint, y: number, out: number[], xs: number[], ws: number[]): void {
  out.length = 0;
  if (y < f.minY || y >= f.maxY) return;
  if (f.kind === "circle") {
    const h = f.r * f.r - (y - f.cy) ** 2;
    if (h > 0) out.push(f.cx - Math.sqrt(h), f.cx + Math.sqrt(h));
    return;
  }
  // nonzero winding: every edge crossing the row, with its direction; inside where the running sum is not zero
  xs.length = 0;
  ws.length = 0;
  const poly = f.poly;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xa, ya] = poly[j]!;
    const [xb, yb] = poly[i]!;
    if (ya <= y ? yb > y : yb <= y) {
      xs.push(xa + ((y - ya) * (xb - xa)) / (yb - ya));
      ws.push(yb > ya ? 1 : -1);
    }
  }
  if (xs.length === 2) {
    const a = xs[0]!, b = xs[1]!;
    if (a !== b) out.push(Math.min(a, b), Math.max(a, b));
    return;
  }
  const order = xs.map((_, i) => i).sort((p, q) => xs[p]! - xs[q]!);
  let wind = 0;
  let from = 0;
  for (const i of order) {
    const before = wind;
    wind += ws[i]!;
    if (before === 0 && wind !== 0) from = xs[i]!;
    else if (before !== 0 && wind === 0 && xs[i]! > from) {
      if (out.length && out[out.length - 1]! >= from) out[out.length - 1] = xs[i]!;
      else out.push(from, xs[i]!);
    }
  }
}

/** Total length shared by two sets of ascending disjoint spans. */
function sharedLength(a: number[], b: number[]): number {
  let s = 0;
  let i = 0;
  let k = 0;
  while (i < a.length && k < b.length) {
    const lo = Math.max(a[i]!, b[k]!), hi = Math.min(a[i + 1]!, b[k + 1]!);
    if (hi > lo) s += hi - lo;
    if (a[i + 1]! < b[k + 1]!) i += 2;
    else k += 2;
  }
  return s;
}

const SA: number[] = [], SB: number[] = [], XS: number[] = [], WS: number[] = [];

/** The area f and g share between y0 and y1 by scanline (f with itself: f's area). */
function scanArea(f: Footprint, g: Footprint, y0: number, y1: number, thick: number): number {
  const rows = Math.min(MAX_ROWS, Math.max(MIN_ROWS, Math.ceil(((y1 - y0) * ROWS_PER_WIDTH) / thick)));
  const dy = (y1 - y0) / rows;
  let s = 0;
  for (let r = 0; r < rows; r++) {
    const y = y0 + (r + 0.5) * dy;
    rowSpans(f, y, SA, XS, WS);
    if (!SA.length) continue;
    if (g === f) {
      for (let i = 0; i < SA.length; i += 2) s += SA[i + 1]! - SA[i]!;
      continue;
    }
    rowSpans(g, y, SB, XS, WS);
    if (SB.length) s += sharedLength(SA, SB);
  }
  return s * dy;
}

/** The plan-view area two footprints share, in m². Symmetric. */
export function overlapArea(a: Footprint, b: Footprint): number {
  const x0 = Math.max(a.minX, b.minX), x1 = Math.min(a.maxX, b.maxX);
  const y0 = Math.max(a.minY, b.minY), y1 = Math.min(a.maxY, b.maxY);
  if (x0 >= x1 || y0 >= y1) return 0;
  if (a.kind !== "path" && b.kind !== "path") return Math.abs(shoelace(clipConvex(a.poly, b.poly)));
  return scanArea(a, b, y0, y1, Math.min(a.thick, b.thick));
}

/** Strictly over theta of the smaller area. The relative slack keeps an overlap of exactly theta on the safe side. */
export function conflicts(overlapM2: number, areaA: number, areaB: number, theta: number): boolean {
  return overlapM2 > theta * Math.min(areaA, areaB) * (1 + 1e-9);
}

interface Entry {
  key: string;
  fp: Footprint | null;
  cells: number[];
  /** Neighbour id → shared area, for every proposal it overlaps at all. */
  nb: Map<string, number>;
}

const NONE: ReadonlyMap<string, number> = new Map();
const cellKey = (cx: number, cy: number) => (cx + 32768) * 65536 + (cy + 32768);

/** The overlap of every pair of proposals that overlap at all, kept across runs by id and geometry key. */
export class OverlapTable {
  private entries = new Map<string, Entry>();
  private revision = 0;
  private graphCache: { revision: number; theta: number; rules: number; ids: string[]; lines: boolean[]; removals: boolean[]; names: (string | undefined)[]; graph: number[][] } | null = null;
  private grid = new Map<number, string[]>();
  /** How many pairs have been measured exactly (for tests and the timing check). */
  measured = 0;

  /** Bring every given proposal up to date; ids not given are kept until forgotten. */
  sync(proposals: readonly TopProposal[]): void {
    for (const p of proposals) this.ensure(p);
  }

  /** Votes and turns can change without changing footprints. Reuse the graph only when geometry, candidate order, each
   *  proposal's kind, removal flag and name, the rules and the threshold all match; keep just the most recent graph. */
  conflictGraph(proposals: readonly TopProposal[], index: ReadonlyMap<string, number>, theta: number, rules: Partial<ConflictRules> = {}): number[][] {
    this.sync(proposals);
    const r = conflictRulesOf(rules);
    const ruleKey = (r.removalsExempt ? 8 : 0) + (r.pathsAndObjectsCompete ? 4 : 0) + (r.removalsOnlyAmongThemselves ? 2 : 0) + (r.sameNamesCompete ? 1 : 0);
    const old = this.graphCache;
    if (old && old.revision === this.revision && old.theta === theta && old.rules === ruleKey && old.ids.length === proposals.length &&
        proposals.every((p, i) => p.id === old.ids[i] && (p.kind === "line") === old.lines[i] && !!p.removal === old.removals[i] && p.name === old.names[i])) return old.graph;
    const graph: number[][] = proposals.map(() => []);
    const areas = proposals.map(p => this.area(p.id));
    for (let i = 0; i < proposals.length; i++) {
      for (const [q, m2] of this.neighbours(proposals[i]!.id)) {
        const k = index.get(q);
        if (k === undefined || k <= i || !mayCompete(proposals[i]!, proposals[k]!, r)) continue;
        if (conflicts(m2, areas[i]!, areas[k]!, theta)) { graph[i]!.push(k); graph[k]!.push(i); }
      }
    }
    for (const edges of graph) edges.sort((a, b) => a - b);
    this.graphCache = { revision: this.revision, theta, rules: ruleKey, ids: proposals.map(p => p.id), lines: proposals.map(p => p.kind === "line"), removals: proposals.map(p => !!p.removal), names: proposals.map(p => p.name), graph };
    return graph;
  }

  /** The shared area of two proposals in m², measured once and kept. */
  overlapM2(a: TopProposal, b: TopProposal): number {
    this.ensure(a);
    this.ensure(b);
    return this.entries.get(a.id)!.nb.get(b.id) ?? 0;
  }

  /** Whether two proposals conflict: they may compete at all (mayCompete: not a path against an object, and removals
   *  as the rules say) and share over theta of the smaller one's area. */
  conflicts(a: TopProposal, b: TopProposal, theta = 0.1, rules: Partial<ConflictRules> = {}): boolean {
    if (a.id === b.id || !mayCompete(a, b, conflictRulesOf(rules))) return false;
    const m2 = this.overlapM2(a, b);
    return m2 > 0 && conflicts(m2, this.area(a.id), this.area(b.id), theta);
  }

  /** Everything the table knows overlaps this id, with the shared area. */
  neighbours(id: string): ReadonlyMap<string, number> {
    return this.entries.get(id)?.nb ?? NONE;
  }

  /** The id's footprint area in m² (0 when it has none or is unknown). */
  area(id: string): number {
    return this.entries.get(id)?.fp?.area ?? 0;
  }

  forget(id: string): void {
    const e = this.entries.get(id);
    if (!e) return;
    this.revision++;
    for (const c of e.cells) {
      const ids = this.grid.get(c)!;
      const i = ids.indexOf(id);
      ids.splice(i, 1);
      if (!ids.length) this.grid.delete(c);
    }
    for (const q of e.nb.keys()) this.entries.get(q)?.nb.delete(id);
    this.entries.delete(id);
  }

  private ensure(p: TopProposal): void {
    const e = this.entries.get(p.id);
    if (e && e.key === p.geometryKey) return;
    if (e) this.forget(p.id);
    this.revision++;
    const fp = footprintOf(p);
    const entry: Entry = { key: p.geometryKey, fp, cells: [], nb: new Map() };
    this.entries.set(p.id, entry);
    if (!fp) return;
    const seen = new Set<string>();
    const c0 = Math.floor(fp.minX / CELL_M), c1 = Math.floor(fp.maxX / CELL_M);
    const r0 = Math.floor(fp.minY / CELL_M), r1 = Math.floor(fp.maxY / CELL_M);
    for (let cy = r0; cy <= r1; cy++) {
      for (let cx = c0; cx <= c1; cx++) {
        const k = cellKey(cx, cy);
        entry.cells.push(k);
        let ids = this.grid.get(k);
        if (!ids) this.grid.set(k, (ids = []));
        for (const q of ids) {
          if (seen.has(q)) continue;
          seen.add(q);
          const other = this.entries.get(q)!;
          const g = other.fp!;
          if (g.minX >= fp.maxX || g.maxX <= fp.minX || g.minY >= fp.maxY || g.maxY <= fp.minY) continue;
          this.measured++;
          const m2 = overlapArea(fp, g);
          if (m2 > 0) {
            entry.nb.set(q, m2);
            other.nb.set(p.id, m2);
          }
        }
        ids.push(p.id);
      }
    }
  }
}
