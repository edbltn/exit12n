// Turn a height grid into terrain tiles. World frame: x east, y up, z south (so local
// north = -z), all in metres about the project origin. Each tile is about 256 × 256 cells
// with its own vertices at full resolution (few enough for 16-bit indices), a skirt hung
// below its edges, and an index buffer per stride; the level of detail picks a stride per
// tile from its distance to the camera, and three.js frustum-culls the tiles.
import { Box3, BufferAttribute, BufferGeometry, Frustum, Matrix4, Mesh, Sphere, Vector3, type Material, type PerspectiveCamera } from "three";
import type { GroundGrid } from "./20-load-the-ground";

/** Cells along a tile's side: 253 vertices, so a tile and its skirts fit 16-bit indices and strides 1, 2 and 4 all land on its edges. */
export const TILE_CELLS = 252;
/** A skirt hangs this far below the lowest edge height within a coarse cell of it (m). */
const SKIRT_M = 1;
/** Each edge's outward direction in (x, z): north, south, west, east. */
const OUTWARD: readonly (readonly [number, number])[] = [[0, -1], [0, 1], [-1, 0], [1, 0]];

export interface TileOptions {
  /** The strides this grid draws at (1 = full resolution). */
  strides: readonly number[];
  /** Leave out cells inside this local box [west, south, east, north] (where a finer grid draws instead). */
  hole?: [number, number, number, number];
  /** Leave out cells whose corners all lie where this says (off the board, beyond what the shader's cut needs). */
  drop?: (x: number, y: number) => boolean;
  /** Cells either side for the central-difference normals (the hillshade's footprint). */
  normalSpan?: number;
  tileCells?: number;
}

export interface TerrainTile {
  mesh: Mesh<BufferGeometry, Material>;
  /** The tile's box in world metres (for its distance to the camera). */
  box: Box3;
  /** The index buffer at each stride, and the vertices it uses. */
  indexFor: Record<number, BufferAttribute>;
  verticesFor: Record<number, number>;
  /** The tile's own grid vertices come first; its skirt's vertices follow. */
  gridVertices: number;
  /** The stride drawn now. */
  stride: number;
}

/** Sampled positions along a tile side of n vertices at a stride: 0, s, 2s, … and always the last. */
function samples(n: number, s: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n - 1; i += s) out.push(i);
  out.push(n - 1);
  return out;
}

/** The tiles of one grid: vertices at cell centres (heights straight from the grid), normals by central
 *  differences, uv left to the shader (it is linear in x and y), and index buffers shared between the
 *  full-size tiles that have no hole in them. */
export function terrainTiles(grid: GroundGrid, material: Material, { strides, hole, drop, normalSpan = 1, tileCells = TILE_CELLS }: TileOptions): TerrainTile[] {
  const { width, height } = grid.meta;
  const hts = grid.heights;
  // The local frame is linear in lat/lon, so a column's x and a row's y hold across the grid.
  const xs = new Float64Array(width), ys = new Float64Array(height);
  for (let c = 0; c < width; c++) xs[c] = grid.cellToLocal(c, 0)[0];
  for (let r = 0; r < height; r++) ys[r] = grid.cellToLocal(0, r)[1];
  // a vertex is out when a finer grid draws there or it is off the board (the drop test sampled once per vertex)
  const off = drop ? new Uint8Array(width * height) : null;
  if (off) for (let r = 0; r < height; r++) for (let c = 0; c < width; c++) off[r * width + c] = drop!(xs[c]!, ys[r]!) ? 1 : 0;
  const inHole = (c: number, r: number) => (!!hole && xs[c]! > hole[0] && xs[c]! < hole[2] && ys[r]! > hole[1] && ys[r]! < hole[3]) || (!!off && off[r * width + c] === 1);
  const allOut = (c0: number, r0: number, nc: number, nr: number) => {
    for (let r = r0; r < r0 + nr; r++) for (let c = c0; c < c0 + nc; c++) if (!inHole(c, r)) return false;
    return true;
  };
  const shared = new Map<string, { index: BufferAttribute; vertices: number }>();
  const maxStride = Math.max(...strides);
  const tiles: TerrainTile[] = [];

  for (let r0 = 0; r0 < height - 1; r0 += tileCells) for (let c0 = 0; c0 < width - 1; c0 += tileCells) {
    const nc = Math.min(tileCells, width - 1 - c0) + 1, nr = Math.min(tileCells, height - 1 - r0) + 1;
    let holed = !!hole && xs[c0 + nc - 1]! > hole[0] && xs[c0]! < hole[2] && ys[r0]! > hole[1] && ys[r0 + nr - 1]! < hole[3];
    if (off && !holed) for (let r = r0; r < r0 + nr && !holed; r++) for (let c = c0; c < c0 + nc; c++) if (off[r * width + c]) { holed = true; break; }
    // a quad of the tile (tile-local corner cell, size in cells) is dropped when all its corners are in the hole
    const dropped = (ci: number, ri: number, dc: number, dr: number) => {
      const c = c0 + ci, r = r0 + ri;
      return inHole(c, r) && inHole(c + dc, r) && inHole(c, r + dr) && inHole(c + dc, r + dr);
    };
    if (holed && allOut(c0, r0, nc, nr)) continue; // all hole or off the board: no tile
    const gridVertices = nc * nr, count = gridVertices + 2 * nc + 2 * nr;
    const pos = new Float32Array(count * 3);
    const nrm = new Int16Array(count * 3);
    for (let ri = 0; ri < nr; ri++) {
      const r = r0 + ri, ru = Math.max(0, r - normalSpan), rd = Math.min(height - 1, r + normalSpan);
      for (let ci = 0; ci < nc; ci++) {
        const c = c0 + ci, cl = Math.max(0, c - normalSpan), cr = Math.min(width - 1, c + normalSpan);
        const i = ri * nc + ci;
        pos[i * 3] = xs[c]!; pos[i * 3 + 1] = hts[r * width + c]!; pos[i * 3 + 2] = -ys[r]!;
        // the surface y = h(x, north): its normal is (-dh/dx, 1, dh/dnorth) in x, y, z-south
        const gx = (hts[r * width + cr]! - hts[r * width + cl]!) / (xs[cr]! - xs[cl]!);
        const gn = (hts[ru * width + c]! - hts[rd * width + c]!) / (ys[ru]! - ys[rd]!);
        const len = Math.hypot(gx, 1, gn);
        nrm[i * 3] = Math.round((-gx / len) * 32767); nrm[i * 3 + 1] = Math.round((1 / len) * 32767); nrm[i * 3 + 2] = Math.round((gn / len) * 32767);
      }
    }
    // The skirt: one vertex under each edge vertex, a metre below the lowest edge height within the
    // coarsest stride of it, so the coarse edge's straight segments never float above the fine one's.
    const edges: number[][] = [
      Array.from({ length: nc }, (_, ci) => ci), // north
      Array.from({ length: nc }, (_, ci) => (nr - 1) * nc + ci), // south
      Array.from({ length: nr }, (_, ri) => ri * nc), // west
      Array.from({ length: nr }, (_, ri) => ri * nc + nc - 1), // east
    ];
    const skirtStart: number[] = [];
    let k = gridVertices;
    for (const edge of edges) {
      skirtStart.push(k);
      for (let j = 0; j < edge.length; j++) {
        let low = Infinity;
        for (let m = Math.max(0, j - maxStride); m <= Math.min(edge.length - 1, j + maxStride); m++) low = Math.min(low, pos[edge[m]! * 3 + 1]!);
        const v = edge[j]!;
        pos[k * 3] = pos[v * 3]!; pos[k * 3 + 1] = low - SKIRT_M; pos[k * 3 + 2] = pos[v * 3 + 2]!;
        nrm[k * 3] = nrm[v * 3]!; nrm[k * 3 + 1] = nrm[v * 3 + 1]!; nrm[k * 3 + 2] = nrm[v * 3 + 2]!;
        k++;
      }
    }

    const indexFor: Record<number, BufferAttribute> = {}, verticesFor: Record<number, number> = {};
    for (const s of strides) {
      const key = `${nc}x${nr}/${s}`;
      const have = holed ? undefined : shared.get(key);
      if (have) { indexFor[s] = have.index; verticesFor[s] = have.vertices; continue; }
      const cs = samples(nc, s), rs = samples(nr, s);
      const idx: number[] = [];
      for (let j = 0; j + 1 < rs.length; j++) for (let i = 0; i + 1 < cs.length; i++) {
        const ci = cs[i]!, ri = rs[j]!, dc = cs[i + 1]! - ci, dr = rs[j + 1]! - ri;
        if (holed && dropped(ci, ri, dc, dr)) continue;
        const a = ri * nc + ci, b = a + dc, d = a + dr * nc, f = d + dc;
        // Two triangles per quad, wound counter-clockwise seen from above (+y): east is +x and the
        // next row is +z (south), so (a, d, b) has its normal up.
        idx.push(a, d, b, b, d, f);
      }
      // Skirt quads along each edge between consecutive sampled vertices, wound to face outward.
      const along = [cs, cs, rs, rs];
      edges.forEach((edge, e) => {
        const steps = along[e]!, base = skirtStart[e]!;
        for (let q = 0; q + 1 < steps.length; q++) {
          const ja = steps[q]!, jb = steps[q + 1]!;
          const u = edge[ja]!, v = edge[jb]!, u2 = base + ja, v2 = base + jb;
          if (holed && inHole(c0 + (u % nc), r0 + Math.floor(u / nc)) && inHole(c0 + (v % nc), r0 + Math.floor(v / nc))) continue;
          // (u, v, v2) faces along (v − u) × (v2 − u) ∝ (ez, 0, −ex); outward is north −z, south +z, west −x, east +x
          const ex = pos[v * 3]! - pos[u * 3]!, ez = pos[v * 3 + 2]! - pos[u * 3 + 2]!;
          const out = OUTWARD[e]!;
          const facing = ez * out[0] - ex * out[1];
          if (facing > 0) idx.push(u, v, v2, u, v2, u2); else idx.push(u, v2, v, u, u2, v2);
        }
      });
      const index = new BufferAttribute(new Uint16Array(idx), 1);
      const vertices = cs.length * rs.length + 2 * (cs.length + rs.length);
      indexFor[s] = index; verticesFor[s] = vertices;
      if (!holed) shared.set(key, { index, vertices });
    }

    const geo = new BufferGeometry();
    geo.setAttribute("position", new BufferAttribute(pos, 3));
    geo.setAttribute("normal", new BufferAttribute(nrm, 3, true));
    const s0 = strides[strides.length - 1]!;
    geo.setIndex(indexFor[s0]!);
    geo.computeBoundingSphere();
    geo.computeBoundingBox(); // the raycaster tests it before a tile's triangles
    const box = new Box3().setFromBufferAttribute(geo.getAttribute("position") as BufferAttribute);
    const mesh = new Mesh(geo, material);
    mesh.name = `tile-${c0}-${r0}`;
    mesh.matrixAutoUpdate = false;
    tiles.push({ mesh, box, indexFor, verticesFor, gridVertices, stride: s0 });
  }
  return tiles;
}

/** The coarsest stride whose cells still look no bigger than `targetPx` on screen at `distanceM`
 *  (`pxAt1m`: screen pixels a metre spans one metre from the camera), else the finest. */
export function strideFor(strides: readonly number[], cellM: number, distanceM: number, pxAt1m: number, targetPx: number): number {
  let best = strides[0]!;
  for (const s of strides) if ((s * cellM * pxAt1m) / Math.max(1, distanceM) <= targetPx && s > best) best = s;
  return best;
}

export interface TileSet { tiles: TerrainTile[]; cellM: number; strides: readonly number[] }
export interface LodOptions {
  /** How big a drawn cell may look (screen px) before the tile goes to a finer stride. */
  targetPx: number;
  /** Vertices in view the level of detail keeps under (it coarsens until it does). */
  budget: number;
}
export interface LodResult { verticesInView: number; trianglesInView: number }

/** Picks every tile's stride each frame it runs; allocates nothing per frame. */
export class TerrainLod {
  private readonly frustum = new Frustum();
  private readonly m = new Matrix4();
  private readonly sphere = new Sphere();
  private readonly result: LodResult = { verticesInView: 0, trianglesInView: 0 };
  constructor(readonly sets: TileSet[], readonly opts: LodOptions) {}

  /** Choose each tile's stride for the view (`opts`: another budget for this frame, the first view's lighter one). */
  update(camera: PerspectiveCamera, viewportHeightPx: number, opts: LodOptions = this.opts): LodResult {
    const pxAt1m = viewportHeightPx / (2 * Math.tan((camera.fov * Math.PI) / 360));
    this.frustum.setFromProjectionMatrix(this.m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    // Coarsen until the view fits the budget; the last pass draws every tile at its coarsest stride.
    let target = opts.targetPx;
    for (let pass = 0; pass < 5; pass++, target = pass < 4 ? target * 1.6 : Infinity) {
      let vertices = 0, triangles = 0;
      for (const set of this.sets) for (const t of set.tiles) {
        const s = strideFor(set.strides, set.cellM, t.box.distanceToPoint(camera.position), pxAt1m, target);
        if (s !== t.stride) { t.mesh.geometry.setIndex(t.indexFor[s]!); t.stride = s; }
        this.sphere.copy(t.mesh.geometry.boundingSphere!).applyMatrix4(t.mesh.matrixWorld);
        if (!this.frustum.intersectsSphere(this.sphere)) continue;
        vertices += t.verticesFor[s]!;
        triangles += t.indexFor[s]!.count / 3;
      }
      this.result.verticesInView = vertices; this.result.trianglesInView = triangles;
      if (vertices <= opts.budget) break;
    }
    return this.result;
  }
}
