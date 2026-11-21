// Measure the gap between two objects' footprints: how many metres of ground lie between their edges (0 when they touch
// or overlap). A circle is a centre and a radius; a square or rectangle is a box turned clockwise by its rotation, its
// width across and its length along its turned Y axis (the frame 40's `distanceTo` uses). Pure.
import { lengthOf } from "@vote-on-proposals/20-describe-a-submission";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";

export type Footprint = Pick<Submission, "coords" | "widthM" | "lengthM" | "shape" | "rotationDeg">;
type P = readonly [number, number];

/** The four corners of a turned rectangle, in order round it. */
function corners(f: Footprint): P[] {
  const c = f.coords[0]!, a = ((f.rotationDeg ?? 0) * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
  const hw = f.widthM / 2, hl = lengthOf(f) / 2;
  // the turned frame's (u, v) back to the ground: the inverse of the turn `distanceTo` applies
  return ([[-hw, -hl], [hw, -hl], [hw, hl], [-hw, hl]] as const).map(([u, v]) => [c[0] + u * cos + v * sin, c[1] - u * sin + v * cos] as const);
}
/** How far a point is from a segment. */
function toSegment(p: P, a: P, b: P): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1]);
}
const cross = (o: P, a: P, b: P) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
/** Whether two segments cross (a touch counts). */
function crosses(a: P, b: P, c: P, d: P): boolean {
  const d1 = cross(a, b, c), d2 = cross(a, b, d), d3 = cross(c, d, a), d4 = cross(c, d, b);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}
/** Whether a point is inside a convex polygon (its edge counts). */
function inside(p: P, poly: readonly P[]): boolean {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const s = Math.sign(cross(poly[i]!, poly[(i + 1) % poly.length]!, p));
    if (s !== 0) { if (sign !== 0 && s !== sign) return false; sign = s; }
  }
  return true;
}
/** Metres from a point to a convex polygon (0 inside it). */
function pointToPolygon(p: P, poly: readonly P[]): number {
  if (inside(p, poly)) return 0;
  return Math.min(...poly.map((a, i) => toSegment(p, a, poly[(i + 1) % poly.length]!)));
}

export function footprintGap(a: Footprint, b: Footprint): number {
  const ca = a.coords[0], cb = b.coords[0];
  if (!ca || !cb) return Infinity;
  const round = (f: Footprint) => f.shape !== "square";
  if (round(a) && round(b)) return Math.max(0, Math.hypot(ca[0] - cb[0], ca[1] - cb[1]) - a.widthM / 2 - b.widthM / 2);
  if (round(a) !== round(b)) {
    const [disc, box] = round(a) ? [a, b] : [b, a], c = disc.coords[0]!;
    return Math.max(0, pointToPolygon([c[0], c[1]], corners(box)) - disc.widthM / 2);
  }
  const pa = corners(a), pb = corners(b);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) if (crosses(pa[i]!, pa[(i + 1) % 4]!, pb[j]!, pb[(j + 1) % 4]!)) return 0;
  // no edge crosses: they are apart, or one lies inside the other; the least distance is then between a corner and the other's edge
  return Math.min(...pa.map((p) => pointToPolygon(p, pb)), ...pb.map((p) => pointToPolygon(p, pa)));
}
