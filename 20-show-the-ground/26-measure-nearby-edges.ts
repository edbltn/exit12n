// Measure the same clamped distance field as 25. A small tile shares a list of
// edges that can be nearest anywhere in it; distant edges need no per-texel
// projection. Signs still use the original rings' even-odd crossings.
import type { Bounds, XY } from "./25-mark-the-region";

type Edge = { ax: number; ay: number; ex: number; ey: number; l2: number };

function distance(edge: Edge, x: number, y: number): number {
  const { ax, ay, ex, ey, l2 } = edge;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / l2));
  const px = x - (ax + t * ex), py = y - (ay + t * ey);
  return px * px + py * py;
}

/** Bit-equivalent to Region.signedField: same texel centres, projections, sign and float32 rounding. */
export function nearbyEdgeField(rings: readonly XY[][], bounds: Bounds, size: number, clampM = 400): Float32Array {
  const [w, s, e, n] = bounds, dx = (e - w) / size, dy = (n - s) / size;
  const edges: Edge[] = [];
  for (const ring of rings) for (let i = 0; i < ring.length; i++) {
    const [ax, ay] = ring[i]!, [bx, by] = ring[(i + 1) % ring.length]!;
    const ex = bx - ax, ey = by - ay;
    edges.push({ ax, ay, ex, ey, l2: ex * ex + ey * ey });
  }
  const tile = 16, count = Math.ceil(size / tile), candidates: Edge[][] = [];
  const distances = new Float64Array(edges.length), clamp2 = clampM * clampM;
  for (let ty = 0; ty < count; ty++) for (let tx = 0; tx < count; tx++) {
    const x0 = tx * tile, y0 = ty * tile, tw = Math.min(tile, size - x0), th = Math.min(tile, size - y0);
    const cx = w + (x0 + tw / 2) * dx, cy = s + (y0 + th / 2) * dy;
    const radius = Math.hypot(tw * dx, th * dy) / 2;
    let nearest2 = Infinity;
    for (let k = 0; k < edges.length; k++) { const d2 = distance(edges[k]!, cx, cy); distances[k] = d2; nearest2 = Math.min(nearest2, d2); }
    // Distance to an edge changes by at most radius across the tile. Any edge
    // farther than nearest+2*radius at its centre cannot win at a texel. An
    // edge beyond clamp+radius cannot affect even a clamped texel. The tiny
    // outward tolerance protects this conservative bound from float roundoff.
    const bound = Math.min(Math.sqrt(nearest2) + 2 * radius, clampM + radius) + 1e-9;
    const near: Edge[] = [];
    for (let k = 0; k < edges.length; k++) if (distances[k]! <= bound * bound) near.push(edges[k]!);
    candidates.push(near);
  }
  const out = new Float32Array(size * size);
  for (let j = 0; j < size; j++) {
    const y = s + (j + 0.5) * dy, xs: number[] = [];
    for (const ring of rings) for (let k = 0; k < ring.length; k++) {
      const [ax, ay] = ring[k]!, [bx, by] = ring[(k + 1) % ring.length]!;
      if ((ay > y) !== (by > y)) xs.push(ax + ((y - ay) * (bx - ax)) / (by - ay));
    }
    xs.sort((a, b) => a - b);
    let c = 0;
    for (let i = 0; i < size; i++) {
      const x = w + (i + 0.5) * dx;
      while (c < xs.length && xs[c]! < x) c++;
      let d2 = clamp2;
      for (const edge of candidates[Math.floor(j / tile) * count + Math.floor(i / tile)]!) {
        const q = distance(edge, x, y);
        if (q < d2) d2 = q;
      }
      const d = Math.sqrt(d2);
      out[j * size + i] = c % 2 === 1 ? -d : d;
    }
  }
  return out;
}
