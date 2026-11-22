// Turn a height grid into terrain tiles. World frame: x east, y up, z south (so local
// north = -z), all in metres about the project origin. Each tile is about 256 × 256 cells
// with its own vertices at full resolution (few enough for 16-bit indices), a skirt hung
// below its edges, and an index buffer per stride; the level of detail picks a stride per
// tile from its distance to the camera, and three.js frustum-culls the tiles.
// A surface draped on the terrain model on a coarser mesh than these tiles (the streets: 2 m triangles, 3 cm up) lies
// under the ground wherever the ground bends between its corners, and the ground showed through it in triangles
// (Brook, 2026-11-20: "where the roadway berm meets the landscape"). `sinkTheGroundUnder` lowers the drawn terrain's
// vertices there to just under the surface; the heights everything stands on (the grid's) are not touched.
import { Box3, BufferAttribute, BufferGeometry, Frustum, Matrix4, Mesh, Sphere, Vector3, type Material, type PerspectiveCamera } from "three";

/** Fit a 16-bit tile's bounds in the world: its box in its own steps, and a sphere that, through the mesh's matrix,
 *  is the world box's own (three.js scales a local sphere by the matrix's largest scale, and a height range counted in
 *  2 mm steps would otherwise make every tile's sphere kilometres wide, and nothing would be culled). Returns the box. */
function fitBounds(geo: BufferGeometry, matrix: Matrix4): Box3 {
  geo.computeBoundingBox(); // the raycaster tests it, in the tile's own steps, before a tile's triangles
  const box = geo.boundingBox!.clone().applyMatrix4(matrix), sphere = box.getBoundingSphere(new Sphere());
  sphere.center.applyMatrix4(new Matrix4().copy(matrix).invert());
  sphere.radius /= matrix.getMaxScaleOnAxis();
  geo.boundingSphere = sphere;
  return box;
}
import type { GroundGrid } from "./20-load-the-ground";

/** Cells along a tile's side: 253 vertices, so a tile and its skirts fit 16-bit indices and strides 1, 2 and 4 all land on its edges. */
export const TILE_CELLS = 252;
/** A skirt hangs this far below the lowest edge height within a coarse cell of it (m). */
const SKIRT_M = 1;
/** The drawn heights' step (m): a vertex's height is a 16-bit count of these about its tile's middle height. */
export const HEIGHT_STEP_M = 0.002;
/** The room (m) a tile's 16-bit heights keep below its lowest vertex and above its highest. */
const HEIGHT_ROOM_M = 10;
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
  /** Keep every vertex of a tile partly in the hole or off the board (the tests' reference; the map keeps only the drawn). */
  keepAll?: boolean;
}

/** The tiles laid for one grid, and where its vertices are: column c at x0 + c·dx, row r at y0 + r·dy (local metres). */
export interface LaidGrid { tiles: TerrainTile[]; x0: number; dx: number; y0: number; dy: number; width: number; height: number; tileCells: number; at: Map<number, TerrainTile>; /** The grid's own heights, never changed. */ heights: ArrayLike<number> }
const LAID: LaidGrid[] = [];
/** Every grid's tiles laid so far (the terrain, finest first as the ground builds them). */
export function laidGround(): readonly LaidGrid[] { return LAID; }

/** How far under a draped surface the ground is put where it stood over it (m), and how far beyond a triangle's edges
 *  its plane is still taken (in the triangle's own barycentric units: a quarter of its size, half a metre of a 2 m one),
 *  so the ground beside a surface's edge does not lean back over it. */
const SINK_CLEAR_M = 0.02, SINK_REACH = 0.25;
/** The most the ground beside a surface (within that reach of its edge, where it shows) is taken down from the terrain
 *  model's height (m): enough for a berm's lip, never a trench. Under the surface itself there is no such limit. */
const SINK_BESIDE_M = 0.05;

/** Lower the drawn terrain under a draped surface: every terrain vertex under one of its triangles (`position` in the
 *  world frame, x east, y up, z south; `index` three per triangle) that stands higher than the triangle's plane less
 *  SINK_CLEAR_M is put there, in every tile that holds it, and a tile edge's skirt goes down with it; a vertex just
 *  beside the triangle is taken toward its plane too, SINK_BESIDE_M at most. `take` says
 *  which triangles count (given a triangle's place in `index`; all of them without it). Only the drawn mesh changes,
 *  never the grid's heights. Says how many vertices it lowered. */
export function sinkTheGroundUnder(position: ArrayLike<number>, index: ArrayLike<number>, take?: (at: number) => boolean, laid: readonly LaidGrid[] = LAID): number {
  let lowered = 0;
  const dirty = new Set<TerrainTile>();
  for (const g of laid) {
    const lower = (c: number, r: number, target: number): void => {
      let hit = false;
      // the tile it is in, and the one before when it is on a shared edge
      for (let tr = Math.floor(r / g.tileCells), kr = 0; kr < 2; kr++, tr--) {
        if (kr && (r % g.tileCells !== 0 || r === 0)) break;
        for (let tc = Math.floor(c / g.tileCells), kc = 0; kc < 2; kc++, tc--) {
          if (kc && (c % g.tileCells !== 0 || c === 0)) break;
          const t = g.at.get(tr * 65536 + tc);
          if (!t) continue;
          const ci = c - t.c0, ri = r - t.r0;
          if (ci < 0 || ri < 0 || ci >= t.nc || ri >= t.nr) continue;
          const pos = (t.mesh.geometry.getAttribute("position") as BufferAttribute).array as Int16Array, li = ri * t.nc + ci;
          const i = t.slot ? t.slot[li]! : li;
          const q = Math.max(-32768, Math.floor((target - t.heightBase) / t.heightStep)); // in the tile's height steps, never above the target
          if (i < 0 || pos[i * 3 + 1]! <= q) continue;
          pos[i * 3 + 1] = q;
          hit = true;
          dirty.add(t);
          // its skirt's vertices: north, south, west, east, after the grid's own
          const skirts = [ri === 0 ? ci : -1, ri === t.nr - 1 ? t.nc + ci : -1, ci === 0 ? 2 * t.nc + ri : -1, ci === t.nc - 1 ? 2 * t.nc + t.nr + ri : -1];
          for (const k of skirts) {
            if (k < 0) continue;
            const sv = t.slot ? t.slot[t.nc * t.nr + k]! : t.gridVertices + k;
            if (sv >= 0) pos[sv * 3 + 1] = Math.min(pos[sv * 3 + 1]!, Math.max(-32768, Math.floor((target - SKIRT_M - t.heightBase) / t.heightStep)));
          }
        }
      }
      if (hit) lowered++;
    };
    for (let at = 0; at + 2 < index.length; at += 3) {
      if (take && !take(at)) continue;
      const a = index[at]! * 3, b = index[at + 1]! * 3, c = index[at + 2]! * 3;
      const ax = position[a]!, ay = -position[a + 2]!, bx = position[b]!, by = -position[b + 2]!, cx = position[c]!, cy = -position[c + 2]!;
      const det = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
      if (Math.abs(det) < 1e-6) continue; // on edge from above (a curb's face)
      // the grid's vertices in the triangle's box, a reach beyond it
      const minX = Math.min(ax, bx, cx), maxX = Math.max(ax, bx, cx), minY = Math.min(ay, by, cy), maxY = Math.max(ay, by, cy);
      const padX = (maxX - minX) * SINK_REACH, padY = (maxY - minY) * SINK_REACH;
      const cA = (minX - padX - g.x0) / g.dx, cB = (maxX + padX - g.x0) / g.dx, rA = (minY - padY - g.y0) / g.dy, rB = (maxY + padY - g.y0) / g.dy;
      const c0 = Math.max(0, Math.ceil(Math.min(cA, cB))), c1 = Math.min(g.width - 1, Math.floor(Math.max(cA, cB)));
      const r0 = Math.max(0, Math.ceil(Math.min(rA, rB))), r1 = Math.min(g.height - 1, Math.floor(Math.max(rA, rB)));
      if (c0 > c1 || r0 > r1) continue;
      const ah = position[a + 1]!, bh = position[b + 1]!, ch = position[c + 1]!;
      for (let r = r0; r <= r1; r++) {
        const y = g.y0 + r * g.dy;
        for (let col = c0; col <= c1; col++) {
          const x = g.x0 + col * g.dx;
          const wb = ((x - ax) * (cy - ay) - (cx - ax) * (y - ay)) / det, wc = ((bx - ax) * (y - ay) - (x - ax) * (by - ay)) / det, wa = 1 - wb - wc;
          if (wa < -SINK_REACH || wb < -SINK_REACH || wc < -SINK_REACH) continue;
          const plane = wa * ah + wb * bh + wc * ch - SINK_CLEAR_M, under = wa > -1e-4 && wb > -1e-4 && wc > -1e-4; // on its edge counts as under it
          lower(col, r, under ? plane : Math.max(plane, g.heights[r * g.width + col]! - SINK_BESIDE_M));
        }
      }
    }
  }
  for (const t of dirty) {
    const geo = t.mesh.geometry;
    geo.getAttribute("position").needsUpdate = true;
    t.box.copy(fitBounds(geo, t.mesh.matrix));
  }
  return lowered;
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
  /** A tile partly in the hole or off the board keeps only the vertices something draws (and those inside a drawn quad,
   *  which the phone's coarsening reads): `slot` gives each lattice vertex (row · nc + column, then the skirt's, from
   *  nc · nr on) its place in the kept vertices, or −1. Null where the tile keeps them all, in lattice order. */
  slot: Int32Array | null;
  /** Its vertices are 16-bit: column and row in the tile, and height in steps of `heightStep` metres over
   *  `heightBase`; the mesh's matrix makes them metres (12 bytes a vertex, where float positions took 18). */
  heightBase: number;
  heightStep: number;
  /** The stride drawn now. */
  stride: number;
  /** Its first column and row in the grid, and how many vertices it has each way. */
  c0: number; r0: number; nc: number; nr: number;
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
export function terrainTiles(grid: GroundGrid, material: Material, { strides, hole, drop, normalSpan = 1, tileCells = TILE_CELLS, keepAll = false }: TileOptions): TerrainTile[] {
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
    /** The quads drawn at any stride in a holed tile (corner column, row, and size in cells): what is inside them stays. */
    const drawnQuads: number[] = [];
    for (const s of strides) {
      const key = `${nc}x${nr}/${s}`;
      const have = holed ? undefined : shared.get(key);
      if (have) { indexFor[s] = have.index; verticesFor[s] = have.vertices; continue; }
      const cs = samples(nc, s), rs = samples(nr, s);
      const idx: number[] = [];
      for (let j = 0; j + 1 < rs.length; j++) for (let i = 0; i + 1 < cs.length; i++) {
        const ci = cs[i]!, ri = rs[j]!, dc = cs[i + 1]! - ci, dr = rs[j + 1]! - ri;
        if (holed && dropped(ci, ri, dc, dr)) continue;
        if (holed) drawnQuads.push(ci, ri, dc, dr);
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

    // A tile partly in the hole or off the board keeps only what is drawn: on Exit 12N's rotated board a third of the
    // inner grid's laid vertices were off it, 12 MB of a phone's GPU memory (2026-11-21). The lattice order stays.
    let slot: Int32Array | null = null, keptGrid = gridVertices, kept = count;
    if (holed && !keepAll) {
      const used = new Uint8Array(count);
      for (const s of strides) { const a = indexFor[s]!.array; for (let q = 0; q < a.length; q++) used[a[q]!] = 1; }
      for (let q = 0; q < drawnQuads.length; q += 4) {
        const ci = drawnQuads[q]!, ri = drawnQuads[q + 1]!, dc = drawnQuads[q + 2]!, dr = drawnQuads[q + 3]!;
        for (let r = ri; r <= ri + dr; r++) used.fill(1, r * nc + ci, r * nc + ci + dc + 1);
      }
      slot = new Int32Array(count).fill(-1);
      let k = 0;
      keptGrid = 0;
      for (let i = 0; i < count; i++) if (used[i]) { slot[i] = k++; if (i < gridVertices) keptGrid = k; }
      kept = k;
      for (const s of strides) {
        const a = indexFor[s]!.array, out = new Uint16Array(a.length);
        for (let q = 0; q < a.length; q++) out[q] = slot[a[q]!]!;
        indexFor[s] = new BufferAttribute(out, 1);
      }
    }
    // 16 bits a value: each vertex's column and row in the tile, and its height in HEIGHT_STEP_M steps about the tile's
    // middle height; the mesh's matrix makes them metres. The lattice is linear in x and y, so the columns are exact.
    // One pass over the kept vertices each (plain index arithmetic: this runs for every tile before the first frame).
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < count; i++) {
      if (slot && slot[i]! < 0) continue;
      const h = pos[3 * i + 1]!;
      if (h < lo) lo = h;
      if (h > hi) hi = h;
    }
    const heightBase = Number.isFinite(lo) ? Math.fround((lo + hi) / 2) : 0;
    // with room for a lowering under the streets well below the tile's lowest vertex (HEIGHT_ROOM_M each way)
    const heightStep = Math.max(HEIGHT_STEP_M, (hi - lo + 2 * HEIGHT_ROOM_M) / 65000);
    const dxT = nc > 1 ? (xs[c0 + nc - 1]! - xs[c0]!) / (nc - 1) : 1, dyT = nr > 1 ? (ys[r0 + nr - 1]! - ys[r0]!) / (nr - 1) : 1;
    const x0 = xs[c0]!, y0 = ys[r0]!;
    const Q = new Int16Array(3 * kept), N = slot ? new Int16Array(3 * kept) : nrm;
    for (let i = 0; i < count; i++) {
      const j = slot ? slot[i]! : i;
      if (j < 0) continue;
      const a = 3 * i, b = 3 * j;
      Q[b] = Math.round((pos[a]! - x0) / dxT);
      Q[b + 1] = Math.round((pos[a + 1]! - heightBase) / heightStep);
      Q[b + 2] = Math.round((-pos[a + 2]! - y0) / dyT);
      if (slot) { N[b] = nrm[a]!; N[b + 1] = nrm[a + 1]!; N[b + 2] = nrm[a + 2]!; }
    }
    const geo = new BufferGeometry();
    geo.setAttribute("position", new BufferAttribute(Q, 3));
    geo.setAttribute("normal", new BufferAttribute(N, 3, true));
    const s0 = strides[strides.length - 1]!;
    geo.setIndex(indexFor[s0]!);
    const mesh = new Mesh(geo, material);
    mesh.name = `tile-${c0}-${r0}`;
    mesh.matrixAutoUpdate = false;
    mesh.matrix.set(dxT, 0, 0, xs[c0]!, 0, heightStep, 0, heightBase, 0, 0, -dyT, -ys[r0]!, 0, 0, 0, 1);
    mesh.updateMatrixWorld(true); // before anything picks or culls with it (the tile has no parent yet)
    const box = fitBounds(geo, mesh.matrix);
    tiles.push({ mesh, box, indexFor, verticesFor, gridVertices: keptGrid, slot, heightBase, heightStep, stride: s0, c0, r0, nc, nr });
  }
  if (width > 1 && height > 1) {
    LAID.push({ tiles, heights: hts, x0: xs[0]!, dx: (xs[width - 1]! - xs[0]!) / (width - 1), y0: ys[0]!, dy: (ys[height - 1]! - ys[0]!) / (height - 1), width, height, tileCells,
      at: new Map(tiles.map((t) => [(t.r0 / tileCells) * 65536 + t.c0 / tileCells, t])) });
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
