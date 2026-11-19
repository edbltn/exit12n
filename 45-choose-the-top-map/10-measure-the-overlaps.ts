// Step 1: how much two proposals overlap, kept in a table so a run only measures what changed.
//
// A circle (as a 64-gon of the circle's own area) and a turned rectangle are convex: two of them are clipped exactly
// (Sutherland–Hodgman) and the overlap is the clipped polygon's shoelace area. Any pair with a path is sampled instead:
// a grid of cell centres over the intersection of the two boxes (about 1,024 per smaller shape's area, at most 4,096), each tested against the path's
// strokeOutline (50-find-hotspots) and the other shape's analytic inside test. That is within ±2 % of the smaller area,
// ample for a 10 % threshold. The table finds candidate pairs on a uniform 10 m grid and keeps each pair's area under
// the two ids and geometry keys, so a placement or an edit costs one proposal's neighbours.

import type { TopProposal, XY } from "./05-define-the-contract";
import { pointInPolygon, simplify, strokeOutline } from "../50-find-hotspots/07-measure-geometry";

export interface Footprint {
  kind: "circle" | "rect" | "path";
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  /** Plan-view area in m². */
  area: number;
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
const MAX_SAMPLES = 4096;
const SAMPLES_PER_SHAPE = 1024;
const CELL_M = 10;
/** Widths are clamped as the hotspot finder clamps them: one mistyped width must not cover the map. */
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
    const outline = strokeOutline(simplify(distinct, Math.min(0.02, w / 50)), w / 2);
    let area = shoelace(outline);
    const poly = area < 0 ? outline.slice().reverse() : outline;
    area = Math.abs(area);
    return { kind: "path", ...boxOf(poly), area, poly, cx: 0, cy: 0, r: 0, hu: 0, hv: 0, cos: 1, sin: 0 };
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
    return { kind: "circle", minX: cx - r, minY: cy - r, maxX: cx + r, maxY: cy + r, area: Math.PI * r * r, poly, cx, cy, r, hu: 0, hv: 0, cos: 1, sin: 0 };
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
  return { kind: "rect", ...boxOf(poly), area: w * len, poly, cx, cy, r: 0, hu, hv, cos, sin };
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

function inside(f: Footprint, x: number, y: number): boolean {
  if (x < f.minX || x > f.maxX || y < f.minY || y > f.maxY) return false;
  if (f.kind === "circle") return (x - f.cx) ** 2 + (y - f.cy) ** 2 <= f.r * f.r;
  if (f.kind === "rect") {
    const dx = x - f.cx, dy = y - f.cy;
    return Math.abs(dx * f.cos - dy * f.sin) <= f.hu && Math.abs(dx * f.sin + dy * f.cos) <= f.hv;
  }
  return pointInPolygon(x, y, f.poly);
}

/** The plan-view area two footprints share, in m². Symmetric. */
export function overlapArea(a: Footprint, b: Footprint): number {
  const x0 = Math.max(a.minX, b.minX), x1 = Math.min(a.maxX, b.maxX);
  const y0 = Math.max(a.minY, b.minY), y1 = Math.min(a.maxY, b.maxY);
  if (x0 >= x1 || y0 >= y1) return 0;
  if (a.kind !== "path" && b.kind !== "path") return Math.abs(shoelace(clipConvex(a.poly, b.poly)));
  const w = x1 - x0, h = y1 - y0;
  // about SAMPLES_PER_SHAPE cells over the smaller shape's area, never more than MAX_SAMPLES over the box
  const samples = Math.max(64, Math.min(MAX_SAMPLES, Math.ceil((SAMPLES_PER_SHAPE * w * h) / Math.min(a.area, b.area))));
  const step = Math.sqrt((w * h) / samples);
  const nx = Math.max(1, Math.min(samples, Math.round(w / step)));
  const ny = Math.max(1, Math.min(Math.floor(samples / nx), Math.round(h / step)));
  const sx = w / nx, sy = h / ny;
  let n = 0;
  for (let iy = 0; iy < ny; iy++) {
    const y = y0 + (iy + 0.5) * sy;
    for (let ix = 0; ix < nx; ix++) {
      const x = x0 + (ix + 0.5) * sx;
      if (inside(a, x, y) && inside(b, x, y)) n++;
    }
  }
  return n * sx * sy;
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
  private grid = new Map<number, string[]>();
  /** How many pairs have been measured exactly (for tests and the timing check). */
  measured = 0;

  /** Bring every given proposal up to date; ids not given are kept until forgotten. */
  sync(proposals: readonly TopProposal[]): void {
    for (const p of proposals) this.ensure(p);
  }

  /** The shared area of two proposals in m², measured once and kept. */
  overlapM2(a: TopProposal, b: TopProposal): number {
    this.ensure(a);
    this.ensure(b);
    return this.entries.get(a.id)!.nb.get(b.id) ?? 0;
  }

  /** Whether two proposals conflict: neither is a removal and they share over theta of the smaller one's area. */
  conflicts(a: TopProposal, b: TopProposal, theta = 0.1): boolean {
    if (a.removal || b.removal || a.id === b.id) return false;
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
