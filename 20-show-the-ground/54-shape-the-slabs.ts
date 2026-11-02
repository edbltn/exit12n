// Geometry every raised structure shares: the scene frame (y up, z = -north), rings with or
// without their closing duplicate, the point-in-ring test, a ring extruded into a slab
// between per-vertex heights, and flat vertex colours, so each kind merges into one mesh.
// And a soft area's ground (a meadow, a lawn): a square or disc triangulated on about 1 m
// cells and draped on the terrain, each vertex at the ground under it, as the streets are.
import { BufferAttribute, BufferGeometry, type Color, Float32BufferAttribute, Matrix4, ShapeUtils, Vector2, Vector3 } from "three";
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

/** The cell a soft area's ground is cut into (m): about 1 m, coarser for a wide one so a 30 m disc stays near 650
 *  triangles. */
export function drapeCellM(widthM: number): number { return Math.max(1, widthM / 20); }

/** A flat footprint `widthM` across, centred on the origin at y = 0 in the scene frame, with up-facing triangles: a
 *  square on a grid of cells about `cellM` across, or a disc of rings `cellM` apart, each ring cut every `cellM`
 *  along it (its rim exactly on the radius). Indexed, about two triangles per cell. */
export function footprintGrid(shape: "square" | "circle", widthM: number, cellM = 1): BufferGeometry {
  const v: number[] = [], idx: number[] = [];
  if (shape === "square") {
    const n = Math.max(1, Math.ceil(widthM / cellM)), h = widthM / 2;
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) v.push(-h + (i * widthM) / n, 0, -h + (j * widthM) / n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  } else {
    const r = widthM / 2, rings = Math.max(1, Math.ceil(r / cellM));
    v.push(0, 0, 0);
    let prev = [0];
    for (let k = 1; k <= rings; k++) {
      const rk = (r * k) / rings, n = Math.max(6, Math.ceil((2 * Math.PI * rk) / cellM)), ring: number[] = [];
      for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; ring.push(v.length / 3); v.push(Math.cos(a) * rk, 0, Math.sin(a) * rk); }
      // stitch the ring to the one inside it, walking both round by angle: each step takes the next vertex of
      // whichever ring is behind (the centre, one vertex, fans out to the first ring)
      for (let i = 0, j = 0; i < n || j < prev.length;) {
        const pn = prev.length;
        if (pn === 1 || (i < n && (i + 1) / n <= (j + 1) / pn)) { idx.push(ring[i]!, prev[j % pn]!, ring[(i + 1) % n]!); i++; if (pn === 1 && i === n) break; }
        else { idx.push(prev[j]!, prev[(j + 1) % pn]!, ring[i % n]!); j++; }
      }
      prev = ring;
    }
  }
  const geo = new BufferGeometry();
  geo.setAttribute("position", new Float32BufferAttribute(v, 3));
  geo.setIndex(idx);
  return geo;
}

const toScene = new Matrix4(), fromScene = new Matrix4(), at = new Vector3();
/** Lay a geometry on the ground: each vertex, taken into the scene frame by `place` (the mesh's own frame to the
 *  scene's: a turn about the vertical, a move, an even scale), is set `liftM` over `heightAt(east, north)` and brought
 *  back; normals recomputed. Only heights change, so it may be laid again where the object next stands. A sample off
 *  the grid leaves that vertex where it was. */
export function drapeOnGround(geo: BufferGeometry, heightAt: (x: number, y: number) => number, liftM: number, place: Matrix4 = new Matrix4()): BufferGeometry {
  toScene.copy(place);
  fromScene.copy(place).invert();
  const pos = geo.getAttribute("position");
  for (let i = 0; i < pos.count; i++) {
    at.fromBufferAttribute(pos, i).applyMatrix4(toScene);
    const h = heightAt(at.x, -at.z);
    if (!Number.isFinite(h)) continue;
    at.y = h + liftM;
    at.applyMatrix4(fromScene);
    pos.setXYZ(i, at.x, at.y, at.z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.computeBoundingBox();
  geo.computeBoundingSphere();
  return geo;
}
