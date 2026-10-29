// The buildings: the city's LOD2 model as one mesh of its own triangles, as an architect's
// massing model (38-choose-the-palette: pale warm walls, roofs a little darker, every face
// darker toward the ground, a cheap stand-in for ambient occlusion), and today's footprints the
// model lacks (newer than 2014, or with less than a fifth under an LOD2 roof) extruded to their
// roof heights.
import { BufferAttribute, BufferGeometry, Color, DoubleSide, ExtrudeGeometry, Matrix4, Mesh, MeshLambertMaterial, Path, Shape, Vector2 } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { z } from "zod";
import type { BuildingSpan, Site, buildingsWebSchema } from "./15-read-the-data-files";
import { palette } from "./38-choose-the-palette";
import { openRing, paint, type XY } from "./54-shape-the-slabs";

export type { BuildingSpan };
export interface Lod2 { xyz: Float32Array; spans: BuildingSpan[] }

const B = palette.buildings;
const WALL = new Color(B.wall), ROOF = new Color(B.roof);

/** How much light a vertex `aboveM` metres over its building's foot keeps: groundShade at the foot, all of it
 *  groundShadeM up. */
export function groundShade(aboveM: number): number {
  const t = Math.min(1, Math.max(0, aboveM / B.groundShadeM));
  return B.groundShade + (1 - B.groundShade) * t * (2 - t);
}

/** The LOD2 triangles (file: x east, y north, z up) in the scene frame (y up, z = -north), roofs a
 *  little darker than walls, each building a shade apart and darker toward its foot, flat normals. */
export function buildingsGeometry(xyz: Float32Array, spans: BuildingSpan[]): BufferGeometry {
  const pos = new Float32Array(xyz.length), col = new Float32Array(xyz.length);
  for (let i = 0; i < xyz.length; i += 3) { pos[i] = xyz[i]!; pos[i + 1] = xyz[i + 2]!; pos[i + 2] = -xyz[i + 1]!; }
  const c = new Color();
  spans.forEach((s, k) => {
    const shade = 0.96 + ((k * 2654435761) >>> 0) % 1000 / 12500;
    let foot = Infinity;
    for (let i = s.offset; i < s.offset + s.count; i++) foot = Math.min(foot, pos[3 * i + 1]!);
    for (let i = s.offset; i < s.offset + s.count; i++) {
      c.copy(i - s.offset < s.roofCount ? ROOF : WALL).multiplyScalar(shade * groundShade(pos[3 * i + 1]! - foot));
      col[3 * i] = c.r; col[3 * i + 1] = c.g; col[3 * i + 2] = c.b;
    }
  });
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(pos, 3));
  geo.setAttribute("color", new BufferAttribute(col, 3));
  geo.computeVertexNormals();
  return geo;
}

/** The LOD2 vertices from the quantised buffer (buildings.i16 with buildings-web.json): each
 *  building's vertices are int16 steps of its `scale` from its origin. */
export function lod2FromWeb(index: z.infer<typeof buildingsWebSchema>, raw: Int16Array): Lod2 {
  if (raw.length !== index.vertexCount * 3) throw new Error(`buildings buffer: ${raw.length} values, expected ${index.vertexCount} × 3`);
  const xyz = new Float32Array(raw.length);
  const spans: BuildingSpan[] = index.spans.map(([offset, count, roofCount, ox, oy, oz, scale]) => {
    for (let i = 3 * offset; i < 3 * (offset + count); i += 3) {
      xyz[i] = ox + raw[i]! * scale; xyz[i + 1] = oy + raw[i + 1]! * scale; xyz[i + 2] = oz + raw[i + 2]! * scale;
    }
    return { offset, count, roofCount };
  });
  return { xyz, spans };
}

/** Which footprints the LOD2 model already has: a fifth of their centre and points pulled in from
 *  their corners under LOD2 roof triangles (today's footprints and the 2014 model's differ at
 *  party walls, so a modelled building is often only partly covered). */
export class Lod2Coverage {
  private cells = new Map<string, number[]>();
  constructor(private xyz: Float32Array, spans: BuildingSpan[], private cellM = 8) {
    for (const s of spans) {
      for (let t = s.offset; t + 2 < s.offset + s.roofCount; t += 3) {
        const xs = [xyz[3 * t]!, xyz[3 * t + 3]!, xyz[3 * t + 6]!], ys = [xyz[3 * t + 1]!, xyz[3 * t + 4]!, xyz[3 * t + 7]!];
        const c0 = Math.floor(Math.min(...xs) / cellM), c1 = Math.floor(Math.max(...xs) / cellM);
        const r0 = Math.floor(Math.min(...ys) / cellM), r1 = Math.floor(Math.max(...ys) / cellM);
        for (let c = c0; c <= c1; c++) for (let r = r0; r <= r1; r++) {
          const k = `${c},${r}`, list = this.cells.get(k);
          if (list) list.push(t); else this.cells.set(k, [t]);
        }
      }
    }
  }
  private under(x: number, y: number): boolean {
    const a = this.xyz;
    for (const t of this.cells.get(`${Math.floor(x / this.cellM)},${Math.floor(y / this.cellM)}`) ?? []) {
      const x0 = a[3 * t]!, y0 = a[3 * t + 1]!, x1 = a[3 * t + 3]!, y1 = a[3 * t + 4]!, x2 = a[3 * t + 6]!, y2 = a[3 * t + 7]!;
      const d1 = (x - x1) * (y0 - y1) - (x0 - x1) * (y - y1);
      const d2 = (x - x2) * (y1 - y2) - (x1 - x2) * (y - y2);
      const d3 = (x - x0) * (y2 - y0) - (x2 - x0) * (y - y0);
      if (!((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))) return true;
    }
    return false;
  }
  covers(ring: XY[]): boolean {
    const { ring: r } = openRing(ring);
    const cx = r.reduce((s, p) => s + p[0], 0) / r.length, cy = r.reduce((s, p) => s + p[1], 0) / r.length;
    const step = Math.max(1, Math.floor(r.length / 12));
    const samples: XY[] = [[cx, cy]];
    for (let i = 0; i < r.length; i += step) { const [x, y] = r[i]!; samples.push([x + 0.3 * (cx - x), y + 0.3 * (cy - y)]); }
    return samples.filter(([x, y]) => this.under(x, y)).length >= 0.2 * samples.length;
  }
}

/** A footprint extruded from just below its lowest corner to its roof height above the highest. */
function extrudedFootprint(rings: XY[][], heightM: number, groundAt: (x: number, y: number) => number): BufferGeometry | null {
  const [outer, ...holes] = rings;
  if (!outer || outer.length < 3) return null;
  const shape = new Shape();
  shape.setFromPoints(outer.map(([x, y]) => new Vector2(x, y)));
  for (const hole of holes) if (hole.length >= 3) { const p = new Path(); p.setFromPoints(hole.map(([x, y]) => new Vector2(x, y))); shape.holes.push(p); }
  let zMin = Infinity, zMax = -Infinity;
  for (const [x, y] of outer) { const z = groundAt(x, y); zMin = Math.min(zMin, z); zMax = Math.max(zMax, z); }
  const base = zMin - 0.5, top = zMax + heightM;
  const geo = new ExtrudeGeometry(shape, { depth: top - base, bevelEnabled: false, curveSegments: 1 });
  geo.translate(0, 0, base);
  geo.applyMatrix4(new Matrix4().makeRotationX(-Math.PI / 2)); // shape y (north) → -z, extrude z (height) → y
  geo.deleteAttribute("uv"); geo.deleteAttribute("normal");
  paint(geo, WALL);
  const col = geo.getAttribute("color") as BufferAttribute, caps = geo.groups.find((g) => g.materialIndex === 0);
  if (caps) for (let i = caps.start; i < caps.start + caps.count; i++) col.setXYZ(i, ROOF.r, ROOF.g, ROOF.b);
  // darker toward the ground, as the LOD2 model is (the extrusion's foot stands half a metre under the lowest corner)
  const pos = geo.getAttribute("position") as BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const k = groundShade(pos.getY(i) - zMin);
    col.setXYZ(i, col.getX(i) * k, col.getY(i) * k, col.getZ(i) * k);
  }
  geo.clearGroups();
  geo.computeVertexNormals();
  return geo;
}

export interface RaisedBuildings { mesh: Mesh | null; lod2: number; extruded: number; extrudedInBox: number }

/** One mesh: the LOD2 model plus every footprint it does not cover, extruded. */
export function buildingsMesh(lod2: Lod2 | null, footprints: Site["buildings"], groundAt: (x: number, y: number) => number, inScanBox: (x: number, y: number) => boolean): RaisedBuildings {
  const coverage = lod2 ? new Lod2Coverage(lod2.xyz, lod2.spans) : null;
  const geos: BufferGeometry[] = lod2 ? [buildingsGeometry(lod2.xyz, lod2.spans)] : [];
  let extruded = 0, extrudedInBox = 0;
  for (const b of footprints) {
    const outer = b.rings[0];
    if (!outer || coverage?.covers(outer)) continue;
    const geo = extrudedFootprint(b.rings, b.heightM, groundAt);
    if (!geo) continue;
    geos.push(geo);
    extruded++;
    if (inScanBox(outer[0]![0], outer[0]![1])) extrudedInBox++;
  }
  const merged = geos.length > 1 ? mergeGeometries(geos, false) : geos[0] ?? null;
  const mesh = merged ? new Mesh(merged, new MeshLambertMaterial({ vertexColors: true, flatShading: true, side: DoubleSide })) : null;
  return { mesh, lod2: lod2?.spans.length ?? 0, extruded, extrudedInBox };
}
