// Plan-view geometry the clustering, averaging and heat painting share.
// Everything is local metres; polylines are XYZ arrays and z rides along.

import type { XY, XYZ } from "./05-define-the-contract";

/** Plan-view length of (dx, dy). Math.hypot is several times slower in V8 and overflow cannot happen at street scale. */
export function hyp(dx: number, dy: number): number {
  return Math.sqrt(dx * dx + dy * dy);
}

export function polylineLength(p: XYZ[]): number {
  let s = 0;
  for (let i = 1; i < p.length; i++) s += hyp(p[i]![0] - p[i - 1]![0], p[i]![1] - p[i - 1]![1]);
  return s;
}

/** Resample by plan-view arc length into ⌈L / stepM⌉ equal steps (both ends kept). */
export function resample(p: XYZ[], stepM: number): XYZ[] {
  const total = polylineLength(p);
  const n = Math.max(1, Math.ceil(total / stepM));
  const step = total / n;
  const out: XYZ[] = [[p[0]![0], p[0]![1], p[0]![2]]];
  let seg = 0;
  let segStart = 0;
  let segLen = hyp(p[1]![0] - p[0]![0], p[1]![1] - p[0]![1]);
  for (let k = 1; k < n; k++) {
    const d = k * step;
    while (segStart + segLen < d && seg < p.length - 2) {
      segStart += segLen;
      seg++;
      segLen = hyp(p[seg + 1]![0] - p[seg]![0], p[seg + 1]![1] - p[seg]![1]);
    }
    const f = segLen > 0 ? Math.min(1, (d - segStart) / segLen) : 0;
    const a = p[seg]!;
    const b = p[seg + 1]!;
    out.push([a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]);
  }
  const last = p[p.length - 1]!;
  out.push([last[0], last[1], last[2]]);
  return out;
}

/** Douglas–Peucker in plan view (iterative, so long paths cannot overflow the stack). */
export function simplify(p: XYZ[], tolM: number): XYZ[] {
  if (p.length <= 2) return p.slice();
  const keep = new Uint8Array(p.length);
  keep[0] = 1;
  keep[p.length - 1] = 1;
  const stack: [number, number][] = [[0, p.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let worst = -1;
    let worstD = tolM;
    for (let i = a + 1; i < b; i++) {
      const d = distToSegment(p[i]![0], p[i]![1], p[a]![0], p[a]![1], p[b]![0], p[b]![1]);
      if (d > worstD) {
        worstD = d;
        worst = i;
      }
    }
    if (worst >= 0) {
      keep[worst] = 1;
      stack.push([a, worst], [worst, b]);
    }
  }
  return p.filter((_, i) => keep[i]);
}

/** Parameter t ∈ (-∞, ∞) of the projection of (px, py) on the infinite line through a→b (0 at a, 1 at b). */
function projectT(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const l2 = dx * dx + dy * dy;
  return l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
}

function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const t = Math.max(0, Math.min(1, projectT(px, py, ax, ay, bx, by)));
  return hyp(px - (ax + (bx - ax) * t), py - (ay + (by - ay) * t));
}

/** Nearest point (with interpolated z) on a polyline, and its plan-view distance. */
export function nearestOnPolyline(px: number, py: number, p: XYZ[]): { q: XYZ; d: number } {
  let best = Infinity;
  let bi = 0;
  let bt = 0;
  for (let i = 0; i < p.length - 1; i++) {
    const ax = p[i]![0];
    const ay = p[i]![1];
    const dx = p[i + 1]![0] - ax;
    const dy = p[i + 1]![1] - ay;
    const l2 = dx * dx + dy * dy;
    let t = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = px - ax - dx * t;
    const ey = py - ay - dy * t;
    const d2 = ex * ex + ey * ey;
    if (d2 < best) {
      best = d2;
      bi = i;
      bt = t;
    }
  }
  const a = p[bi]!;
  const b = p[Math.min(bi + 1, p.length - 1)]!;
  return { q: [a[0] + (b[0] - a[0]) * bt, a[1] + (b[1] - a[1]) * bt, a[2] + (b[2] - a[2]) * bt], d: Math.sqrt(best) };
}

/**
 * The x-range of row y inside the capsule around segment A→A+D with radius rho: the slab
 * 0 ≤ t ≤ 1, |offset| ≤ rho, plus the disc at A (startDisc) and at A+D (endDisc). Leaving a
 * disc out gives a square (butt) end. The shape is convex, so its row slice is one interval,
 * written to out[0..1]; returns false when the row misses it.
 */
export function capsuleRowSpan(
  out: Float64Array,
  y: number,
  ax: number,
  ay: number,
  dx: number,
  dy: number,
  rho: number,
  startDisc: boolean,
  endDisc: boolean,
): boolean {
  let lo = Infinity;
  let hi = -Infinity;
  const v = y - ay;
  const l2 = dx * dx + dy * dy;
  if (l2 > 0) {
    // u = x − ax. Slab: 0 ≤ u·dx + v·dy ≤ l2 and −rho·L ≤ dx·v − dy·u ≤ rho·L.
    let u0 = -Infinity;
    let u1 = Infinity;
    let from = -v * dy;
    let to = l2 - v * dy;
    if (dx > 0) {
      u0 = from / dx;
      u1 = to / dx;
    } else if (dx < 0) {
      u0 = to / dx;
      u1 = from / dx;
    } else if (from > 0 || to < 0) {
      u1 = -Infinity;
    }
    const rl = rho * Math.sqrt(l2);
    from = -rl - dx * v;
    to = rl - dx * v;
    if (dy < 0) {
      u0 = Math.max(u0, from / -dy);
      u1 = Math.min(u1, to / -dy);
    } else if (dy > 0) {
      u0 = Math.max(u0, to / -dy);
      u1 = Math.min(u1, from / -dy);
    } else if (from > 0 || to < 0) {
      u1 = -Infinity;
    }
    if (u0 <= u1) {
      lo = ax + u0;
      hi = ax + u1;
    }
  }
  const r2 = rho * rho;
  if (startDisc || l2 === 0) {
    const w = r2 - v * v;
    if (w >= 0) {
      const r = Math.sqrt(w);
      if (ax - r < lo) lo = ax - r;
      if (ax + r > hi) hi = ax + r;
    }
  }
  if (endDisc) {
    const vb = v - dy;
    const w = r2 - vb * vb;
    if (w >= 0) {
      const r = Math.sqrt(w);
      if (ax + dx - r < lo) lo = ax + dx - r;
      if (ax + dx + r > hi) hi = ax + dx + r;
    }
  }
  out[0] = lo;
  out[1] = hi;
  return lo <= hi;
}

/** Andrew's monotone chain; counter-clockwise, no repeated first vertex. */
export function convexHull(pts: XY[]): XY[] {
  const s = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (s.length <= 2) return s;
  const cross = (o: XY, a: XY, b: XY) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: XY[] = [];
  for (const p of s) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: XY[] = [];
  for (let i = s.length - 1; i >= 0; i--) {
    const p = s[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop();
    upper.push(p);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/**
 * A stroke's outline: the polyline offset by ±halfWidthM with mitred joins (capped at 2× the
 * half-width) and square ends. On the inside of a sharp turn the offset would run backwards
 * and cross itself, so vertices that step against the path's direction are dropped there.
 */
export function strokeOutline(p: XYZ[], halfWidthM: number): XY[] {
  const n = p.length;
  const unit = (i: number): XY => {
    const a = p[i]!;
    const b = p[i + 1]!;
    const l = hyp(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
  };
  const left: XY[] = [];
  const right: XY[] = [];
  const along: XY[] = [];
  for (let i = 0; i < n; i++) {
    const d0 = unit(Math.max(0, i - 1));
    const d1 = unit(Math.min(n - 2, i));
    let mx = -(d0[1] + d1[1]);
    let my = d0[0] + d1[0];
    const ml = hyp(mx, my);
    let tx = d0[0] + d1[0];
    let ty = d0[1] + d1[1];
    const tl = hyp(tx, ty);
    if (ml < 1e-9 || tl < 1e-9) {
      // A full reversal: offset square to the incoming segment.
      mx = -d0[1];
      my = d0[0];
      tx = d0[0];
      ty = d0[1];
    } else {
      mx /= ml;
      my /= ml;
      tx /= tl;
      ty /= tl;
    }
    const miter = halfWidthM / Math.max(0.5, mx * -d1[1] + my * d1[0]);
    // Square caps: push the end vertices out along the path.
    const ext = i === 0 ? -halfWidthM : i === n - 1 ? halfWidthM : 0;
    const x = p[i]![0] + d1[0] * (i === 0 ? ext : 0) + d0[0] * (i === n - 1 ? ext : 0);
    const y = p[i]![1] + d1[1] * (i === 0 ? ext : 0) + d0[1] * (i === n - 1 ? ext : 0);
    left.push([x + mx * miter, y + my * miter]);
    right.push([x - mx * miter, y - my * miter]);
    along.push([tx, ty]);
  }
  const forward = (side: XY[]): XY[] => {
    const kept: XY[] = [side[0]!];
    for (let i = 1; i < side.length; i++) {
      const prev = kept[kept.length - 1]!;
      const step = (side[i]![0] - prev[0]) * along[i]![0] + (side[i]![1] - prev[1]) * along[i]![1];
      if (step > 0 || i === side.length - 1) kept.push(side[i]!);
    }
    return kept;
  };
  return forward(left).concat(forward(right).reverse());
}

/** Nonzero winding, so an outline that still folds over itself counts its overlap as inside. */
export function pointInPolygon(x: number, y: number, poly: XY[]): boolean {
  let winding = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xj, yj] = poly[j]!;
    const [xi, yi] = poly[i]!;
    const cross = (xi - xj) * (y - yj) - (x - xj) * (yi - yj);
    if (yj <= y) {
      if (yi > y && cross > 0) winding++;
    } else if (yi <= y && cross < 0) winding--;
  }
  return winding !== 0;
}

/** Whether a stroke of the given half-width reaches the polygon. */
export function polylineNearPolygon(p: XYZ[], poly: XY[], half: number): boolean {
  if (polylineTouchesPolygon(p, poly)) return true;
  if (half <= 0) return false;
  for (const c of p) if (distToPolygonEdge(c[0], c[1], poly) <= half) return true;
  for (const [x, y] of poly) {
    for (let i = 1; i < p.length; i++) if (distToSegment(x, y, p[i - 1]![0], p[i - 1]![1], p[i]![0], p[i]![1]) <= half) return true;
  }
  return false;
}

/** Plan-view distance from a point to a polygon's boundary. */
export function distToPolygonEdge(x: number, y: number, poly: XY[]): number {
  let best = Infinity;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    best = Math.min(best, distToSegment(x, y, poly[j]![0], poly[j]![1], poly[i]![0], poly[i]![1]));
  }
  return best;
}

function segmentsCross(a: XY, b: XY, c: XY, d: XY): boolean {
  const o = (p: XY, q: XY, r: XY) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b);
}

/** Whether a polyline enters the polygon: a vertex inside, or a segment crossing an edge. */
function polylineTouchesPolygon(p: XYZ[], poly: XY[]): boolean {
  for (const c of p) if (pointInPolygon(c[0], c[1], poly)) return true;
  for (let i = 1; i < p.length; i++) {
    const a: XY = [p[i - 1]![0], p[i - 1]![1]];
    const b: XY = [p[i]![0], p[i]![1]];
    for (let k = 0, j = poly.length - 1; k < poly.length; j = k++) if (segmentsCross(a, b, poly[j]!, poly[k]!)) return true;
  }
  return false;
}

/** The value where cumulative weight first reaches half, over values sorted ascending. */
export function weightedMedian(values: number[], weights: number[]): number {
  const order = values.map((_, i) => i).sort((a, b) => values[a]! - values[b]! || a - b);
  const half = weights.reduce((s, w) => s + w, 0) / 2;
  let acc = 0;
  for (const i of order) {
    acc += weights[i]!;
    if (acc >= half - 1e-12) return values[i]!;
  }
  return values[order[order.length - 1]!]!;
}

/** Weighted geometric median (Weiszfeld), started from the weighted mean. */
export function geometricMedian(pts: XY[], weights: number[]): XY {
  const W = weights.reduce((s, w) => s + w, 0);
  let x = pts.reduce((s, p, i) => s + p[0] * weights[i]!, 0) / W;
  let y = pts.reduce((s, p, i) => s + p[1] * weights[i]!, 0) / W;
  for (let it = 0; it < 100; it++) {
    let nx = 0;
    let ny = 0;
    let den = 0;
    for (let i = 0; i < pts.length; i++) {
      const d = Math.max(hyp(pts[i]![0] - x, pts[i]![1] - y), 1e-9);
      const k = weights[i]! / d;
      nx += pts[i]![0] * k;
      ny += pts[i]![1] * k;
      den += k;
    }
    nx /= den;
    ny /= den;
    const moved = hyp(nx - x, ny - y);
    x = nx;
    y = ny;
    if (moved < 1e-7) break;
  }
  return [x, y];
}

/** 64-bit-ish id from two FNV-1a-style passes with different offsets and primes (City Edit's proposalIdOf, widened). */
export function hashId(raw: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x6c62272e;
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x5bd1e995);
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}
