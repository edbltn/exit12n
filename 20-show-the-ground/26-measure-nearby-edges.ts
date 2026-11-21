// Measure the same clamped distance field as 25, but reject whole groups of
// distant edges before projecting a texel onto individual segments. The sign
// still comes from the original rings' even-odd crossings, including holes.
import type { Bounds, XY } from "./25-mark-the-region";

type Edge = { ax: number; ay: number; ex: number; ey: number; l2: number; w: number; s: number; e: number; n: number };
type Node = { w: number; s: number; e: number; n: number; left?: Node; right?: Node; edges?: Edge[] };

function tree(edges: Edge[]): Node {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const edge of edges) { w = Math.min(w, edge.w); s = Math.min(s, edge.s); e = Math.max(e, edge.e); n = Math.max(n, edge.n); }
  if (edges.length <= 8) return { w, s, e, n, edges };
  edges.sort(e - w >= n - s ? (a, b) => (a.w + a.e) - (b.w + b.e) : (a, b) => (a.s + a.n) - (b.s + b.n));
  const mid = edges.length >> 1;
  return { w, s, e, n, left: tree(edges.slice(0, mid)), right: tree(edges.slice(mid)) };
}

function boxDistance(node: Node, x: number, y: number): number {
  const dx = Math.max(node.w - x, 0, x - node.e), dy = Math.max(node.s - y, 0, y - node.n);
  return dx * dx + dy * dy;
}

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
    edges.push({ ax, ay, ex, ey, l2: ex * ex + ey * ey, w: Math.min(ax, bx), s: Math.min(ay, by), e: Math.max(ax, bx), n: Math.max(ay, by) });
  }
  const root = tree([...edges]), stack: Node[] = [], clamp2 = clampM * clampM;
  const out = new Float32Array(size * size);
  let nearest: Edge | undefined;
  for (let j = 0; j < size; j++) {
    const y = s + (j + 0.5) * dy, xs: number[] = [];
    // Keep the source endpoints and arithmetic order used by 25 for the sign.
    for (const ring of rings) for (let k = 0; k < ring.length; k++) {
      const [ax, ay] = ring[k]!, [bx, by] = ring[(k + 1) % ring.length]!;
      if ((ay > y) !== (by > y)) xs.push(ax + ((y - ay) * (bx - ax)) / (by - ay));
    }
    xs.sort((a, b) => a - b);
    let c = 0;
    for (let i = 0; i < size; i++) {
      const x = w + (i + 0.5) * dx;
      while (c < xs.length && xs[c]! < x) c++;
      // Adjacent texels usually share their closest edge. This upper bound lets
      // the tree discard far branches immediately, without approximating them.
      let d2 = nearest ? Math.min(clamp2, distance(nearest, x, y)) : clamp2;
      stack.push(root);
      while (stack.length) {
        const node = stack.pop()!;
        if (boxDistance(node, x, y) > d2) continue;
        if (node.edges) {
          for (const edge of node.edges) {
            const q = distance(edge, x, y);
            if (q < d2) { d2 = q; nearest = edge; }
          }
        } else {
          const a = node.left!, b = node.right!;
          // Visit the closer child first so it tightens the bound for the other.
          if (boxDistance(a, x, y) < boxDistance(b, x, y)) { stack.push(b, a); } else { stack.push(a, b); }
        }
      }
      const d = Math.sqrt(d2);
      out[j * size + i] = c % 2 === 1 ? -d : d;
    }
  }
  return out;
}
