// Geometry every raised structure shares: the scene frame (y up, z = -north), rings with or
// without their closing duplicate, the point-in-ring test, a ring extruded into a slab
// between per-vertex heights, and flat vertex colours, so each kind merges into one mesh.
import { BufferAttribute, BufferGeometry, type Color, Float32BufferAttribute, ShapeUtils, Vector2, Vector3 } from "three";
import type { XY } from "./15-read-the-data-files";

export type { XY };

/** Local metres (x east, y north, z up) to the scene frame (x east, y up, z south). */
export const world = (x: number, y: number, z: number): Vector3 => new Vector3(x, z, -y);

/** Drop a ring's closing duplicate (and the value that goes with it). */
export function openRing<T>(ring: XY[], values?: T[]): { ring: XY[]; values: T[] } {
  const first = ring[0], last = ring[ring.length - 1];
  const closed = ring.length > 1 && !!first && !!last && first[0] === last[0] && first[1] === last[1];
  return { ring: closed ? ring.slice(0, -1) : ring, values: values ? (closed ? values.slice(0, -1) : values) : [] };
}

/** Even-odd test of a point against one ring (no closing duplicate needed). */
export function insideRing(x: number, y: number, ring: readonly XY[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!, [xj, yj] = ring[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** A closed ring extruded between per-vertex bottom and top heights: both caps and the sides,
 *  non-indexed with flat normals (scene frame). */
export function slabGeometry(ring: XY[], top: number[], bottom: number[]): BufferGeometry {
  const { ring: r, values: tb } = openRing(ring, top.map((t, i) => [t, bottom[i] ?? t] as const));
  const n = r.length, v: number[] = [];
  const p = (i: number, up: boolean) => { const [x, y] = r[i]!, [t, b] = tb[i]!; v.push(x, up ? t : b, -y); };
  for (const [a, b, c] of ShapeUtils.triangulateShape(r.map(([x, y]) => new Vector2(x, y)), [])) {
    p(a!, true); p(b!, true); p(c!, true);
    p(a!, false); p(c!, false); p(b!, false);
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    p(i, true); p(i, false); p(j, true);
    p(j, true); p(i, false); p(j, false);
  }
  const geo = new BufferGeometry();
  geo.setAttribute("position", new Float32BufferAttribute(v, 3));
  geo.computeVertexNormals();
  return geo;
}

/** Give every vertex one colour (the merged meshes use vertex colours). */
export function paint(geo: BufferGeometry, color: Color): BufferGeometry {
  const c = new Float32Array(geo.getAttribute("position").count * 3)!;
  for (let i = 0; i < c.length; i += 3) { c[i] = color.r; c[i + 1] = color.g; c[i + 2] = color.b; }
  geo.setAttribute("color", new BufferAttribute(c, 3));
  return geo;
}
