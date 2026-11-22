import { describe, expect, it } from "vitest";
import { MeshBasicMaterial, PerspectiveCamera, Vector3, type BufferAttribute } from "three";
import { GroundGrid, type GroundMeta } from "./20-load-the-ground";
import { TILE_CELLS, TerrainLod, laidGround, sinkTheGroundUnder, strideFor, terrainTiles, type TerrainTile } from "./30-shape-the-terrain";

/** A width × height grid of 1 m-ish cells with a gentle bumpy surface, north row first. */
function synthetic(width: number, height: number): GroundGrid {
  const cell = 1 / 111_320;
  const meta: GroundMeta = {
    bbox: [-74, 40, -74 + width * cell * 1.31, 40 + height * cell], width, height,
    cellLatDeg: cell, cellLonDeg: cell * 1.31, cellNorthM: 1, cellEastM: 1,
    origin: { lat: 40, lon: -74 }, rowOrder: "north-first",
    minHeight: 0, maxHeight: 50, heightsFile: "h", orthoFile: "o", orthoPx: [width, height],
  };
  const h = new Float32Array(width * height);
  for (let r = 0; r < height; r++) for (let c = 0; c < width; c++) h[r * width + c] = 10 + 3 * Math.sin(c / 7) + 2 * Math.cos(r / 5);
  return new GroundGrid(meta, h);
}

/** A tile's vertex i in the world (its position attribute is in its own steps; the mesh's matrix makes them metres). */
function world(t: TerrainTile, i: number): Vector3 {
  return new Vector3().fromBufferAttribute(t.mesh.geometry.getAttribute("position") as BufferAttribute, i).applyMatrix4(t.mesh.matrix);
}

/** The ground area (m², seen from above) the tile set covers at one stride: skirts are vertical and add nothing. */
function coveredArea(tiles: TerrainTile[], stride: number): number {
  let area = 0;
  for (const t of tiles) {
    const idx = t.indexFor[stride]!;
    for (let i = 0; i < idx.count; i += 3) {
      const A = world(t, idx.getX(i)), B = world(t, idx.getX(i + 1)), C = world(t, idx.getX(i + 2));
      const ax = A.x, az = A.z, bx = B.x, bz = B.z, cx = C.x, cz = C.z;
      area += ((bx - ax) * (cz - az) - (cx - ax) * (bz - az)) / 2; // counter-clockwise from above (+y) is negative in x-z: see below
    }
  }
  return -area;
}

describe("terrain tiles", () => {
  const grid = synthetic(601, 530);
  const mat = new MeshBasicMaterial();
  const [w, s, e, n] = grid.localBounds();
  const first = grid.cellToLocal(0, 0), last = grid.cellToLocal(600, 529);
  const fullArea = (last[0] - first[0]) * (first[1] - last[1]);

  it("cut the grid into tiles of about 256 cells whose vertices fit 16-bit indices", () => {
    const tiles = terrainTiles(grid, mat, { strides: [1, 2, 4] });
    expect(tiles.length).toBe(Math.ceil(600 / TILE_CELLS) * Math.ceil(529 / TILE_CELLS));
    for (const t of tiles) {
      expect(t.mesh.geometry.getAttribute("position").count).toBeLessThanOrEqual(65536);
      for (const st of [1, 2, 4]) expect(t.indexFor[st]!.array).toBeInstanceOf(Uint16Array);
    }
    // the full-size tiles share one index buffer per stride
    const full = tiles.filter((t) => t.mesh.geometry.getAttribute("position").count === tiles[0]!.mesh.geometry.getAttribute("position").count);
    expect(full.length).toBeGreaterThan(1);
    expect(full[1]!.indexFor[2]).toBe(full[0]!.indexFor[2]);
    void w; void s; void e; void n;
  });

  it("cover the whole grid at every stride, with heights straight from the grid", () => {
    const tiles = terrainTiles(grid, mat, { strides: [1, 2, 4] });
    for (const st of [1, 2, 4]) expect(coveredArea(tiles, st) / fullArea).toBeCloseTo(1, 6);
    const t = tiles[0]!;
    const [x, y, z] = grid.cellToLocal(3, 2);
    // tile 0 starts at the north-west cell; vertex (3, 2) is row 2, column 3
    const i = 2 * (TILE_CELLS + 1) + 3, v = world(t, i);
    expect(v.x).toBeCloseTo(x, 4);
    expect(-v.z).toBeCloseTo(y, 4);
    expect(Math.abs(v.y - z)).toBeLessThanOrEqual(0.001); // heights in 2 mm steps

  });

  it("hold each vertex in 16 bits: its column and row in the tile and its height in 2 mm steps, the mesh's matrix making them metres", () => {
    const tiles = terrainTiles(grid, mat, { strides: [1, 2, 4] });
    for (const t of tiles) {
      const pos = t.mesh.geometry.getAttribute("position") as BufferAttribute;
      expect(pos.array).toBeInstanceOf(Int16Array);
      expect(t.heightStep).toBeCloseTo(0.002, 9);
      expect(t.mesh.matrixWorld.equals(t.mesh.matrix)).toBe(true); // set before anything picks or culls with it
      // the sphere three.js culls with is the world box's own, not a 16-bit height range blown up by the matrix
      const sphere = t.mesh.geometry.boundingSphere!.clone().applyMatrix4(t.mesh.matrixWorld);
      expect(sphere.radius).toBeLessThanOrEqual(t.box.getSize(new Vector3()).length() / 2 + 1e-3);
      for (const corner of [t.box.min, t.box.max]) expect(sphere.center.distanceTo(corner)).toBeLessThanOrEqual(sphere.radius + 1e-3);
      // the box the level of detail measures from is in the world
      expect(t.box.min.y).toBeGreaterThan(-2);
      expect(t.box.max.x).toBeGreaterThan(t.box.min.x + 50);
    }
    for (const [c, r] of [[0, 0], [100, 77], [599, 528]] as const) {
      const [x, y, z] = grid.cellToLocal(c, r);
      const t = tiles.find((q) => c >= q.c0 && c < q.c0 + q.nc && r >= q.r0 && r < q.r0 + q.nr)!;
      const v = world(t, (r - t.r0) * t.nc + (c - t.c0));
      expect(v.x).toBeCloseTo(x, 3); expect(-v.z).toBeCloseTo(y, 3); expect(Math.abs(v.y - z)).toBeLessThanOrEqual(0.001);
    }
  });

  it("hang a skirt below every tile edge, so strides that differ across a seam leave no crack", () => {
    const tiles = terrainTiles(grid, mat, { strides: [1, 2, 4] });
    for (const t of tiles) {
      const pos = t.mesh.geometry.getAttribute("position");
      const top = new Map<string, number>();
      for (let i = 0; i < t.gridVertices; i++) { const v = world(t, i); top.set(`${v.x.toFixed(3)},${v.z.toFixed(3)}`, v.y); }
      expect(pos.count).toBeGreaterThan(t.gridVertices);
      for (let i = t.gridVertices; i < pos.count; i++) {
        const v = world(t, i), above = top.get(`${v.x.toFixed(3)},${v.z.toFixed(3)}`);
        expect(above).toBeDefined();
        expect(v.y).toBeLessThanOrEqual(above! - 1 + 0.002); // at least a metre below the edge it hangs from (to a 2 mm step)
      }
      // every skirt triangle faces out of its tile (front faces only are drawn)
      const centre = t.box.getCenter(new Vector3());
      for (const st of [1, 4]) {
        const idx = t.indexFor[st]!;
        for (let q = 0; q < idx.count; q += 3) {
          const [a, b, c] = [idx.getX(q), idx.getX(q + 1), idx.getX(q + 2)].map((v) => world(t, v)) as [Vector3, Vector3, Vector3];
          const normal = new Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a));
          if (Math.abs(normal.y) > 1e-6) { expect(normal.y).toBeGreaterThan(0); continue; } // the surface faces up
          expect(normal.x * (a.x - centre.x) + normal.z * (a.z - centre.z)).toBeGreaterThan(0);
        }
      }
    }
  });

  it("leave out what a finer grid draws, and drop tiles that are all hole", () => {
    const [cw, cs] = grid.cellToLocal(0, 529), [ce, cn] = grid.cellToLocal(600, 0);
    const hole: [number, number, number, number] = [cw - 1, cs - 1, cw + 0.5 * (ce - cw), cn + 1];
    const tiles = terrainTiles(grid, mat, { strides: [1, 2], hole });
    expect(tiles.length).toBeLessThan(Math.ceil(600 / TILE_CELLS) * Math.ceil(529 / TILE_CELLS));
    const area = coveredArea(tiles, 1);
    expect(area).toBeLessThan(0.6 * fullArea);
    expect(area).toBeGreaterThan(0.45 * fullArea);
  });

  it("leave out what lies off the board, and drop tiles wholly off it", () => {
    // the board: everything west of the grid's middle
    const mid = (w + e) / 2;
    const tiles = terrainTiles(grid, mat, { strides: [1, 2, 4], drop: (x) => x > mid + 2 });
    const all = terrainTiles(grid, mat, { strides: [1, 2, 4] });
    expect(tiles.length).toBeLessThan(all.length);
    const share = coveredArea(tiles, 1) / coveredArea(all, 1);
    expect(share).toBeGreaterThan(0.49);
    expect(share).toBeLessThan(0.53);
    for (const t of tiles) expect(t.box.min.x).toBeLessThan(mid + 3);
  });
  it("keep only the vertices something draws in a tile partly off the board (half a phone's ground was off it)", () => {
    const mid = (w + e) / 2;
    const tiles = terrainTiles(grid, mat, { strides: [1, 2, 4], drop: (x) => x > mid + 2 });
    const all = terrainTiles(grid, mat, { strides: [1, 2, 4] });
    const count = (ts: TerrainTile[]) => ts.reduce((n, t) => n + t.mesh.geometry.getAttribute("position").count, 0);
    expect(count(tiles)).toBeLessThan(0.6 * count(all));
    for (const t of tiles) {
      const pos = t.mesh.geometry.getAttribute("position");
      const used = new Uint8Array(pos.count);
      for (const st of [1, 2, 4]) { const idx = t.indexFor[st]!; for (let q = 0; q < idx.count; q++) used[idx.getX(q)] = 1; }
      // every vertex kept is drawn at some stride, or stands inside a quad that is (the phone's coarsening reads it)
      if (t.slot) expect(used.reduce((n, u) => n + u, 0)).toBeGreaterThan(0.9 * pos.count);
      for (const st of [1, 2, 4]) expect(t.indexFor[st]!.array).toBeInstanceOf(Uint16Array);
    }
    // the same ground at every stride as before the vertices went
    for (const st of [1, 2, 4]) {
      const a = terrainTiles(grid, mat, { strides: [1, 2, 4], drop: (x) => x > mid + 2, keepAll: true });
      expect(coveredArea(tiles, st)).toBeCloseTo(coveredArea(a, st), 3);
    }
  });

  it("pick a coarser stride farther away, and keep the vertices in view under the budget", () => {
    expect(strideFor([1, 2, 4], 1, 50, 858, 5)).toBe(1);
    expect(strideFor([1, 2, 4], 1, 300, 858, 5)).toBe(1);
    expect(strideFor([1, 2, 4], 1, 400, 858, 5)).toBe(2);
    expect(strideFor([1, 2, 4], 1, 2000, 858, 5)).toBe(4);
    const tiles = terrainTiles(grid, mat, { strides: [1, 2, 4] });
    const lod = new TerrainLod([{ tiles, cellM: 1, strides: [1, 2, 4] }], { targetPx: 5, budget: 600_000 });
    const cam = new PerspectiveCamera(50, 1.6, 1, 100_000);
    cam.position.set(300, 4000, -260); cam.lookAt(300, 0, -260); cam.updateMatrixWorld(); cam.updateProjectionMatrix();
    const far = { ...lod.update(cam, 800) }; // the result object is reused frame to frame
    expect(tiles.every((t) => t.stride === 4)).toBe(true);
    cam.position.set(300, 60, -260); cam.lookAt(300, 0, -265); cam.updateMatrixWorld();
    const near = lod.update(cam, 800);
    expect(tiles.some((t) => t.stride === 1)).toBe(true);
    expect(near.verticesInView).toBeGreaterThan(far.verticesInView);
    const tight = new TerrainLod([{ tiles, cellM: 1, strides: [1, 2, 4] }], { targetPx: 5, budget: 50_000 });
    expect(tight.update(cam, 800).verticesInView).toBeLessThanOrEqual(50_000);
  });
});

describe("the ground under a draped surface (Brook 4, 2026-11-20: ground showing through the road where its berm meets the landscape)", () => {
  // The streets' surfaces are meshed on a 2 m lattice 3 cm over the terrain model, the terrain on 1 m cells: wherever
  // the ground bends between a road triangle's corners (a berm's crest), its own vertices stand over the road's plane.
  const flatWithARidge = (): GroundGrid => {
    const g = synthetic(300, 280);
    for (let r = 0; r < 280; r++) for (let c = 0; c < 300; c++) (g.heights as Float32Array)[r * 300 + c] = 10 + (c === 100 ? 0.4 : 0);
    return g;
  };
  const build = () => {
    const grid = flatWithARidge();
    const tiles = terrainTiles(grid, new MeshBasicMaterial(), { strides: [1, 2, 4] });
    return { grid, tiles, laid: laidGround().filter((l) => l.tiles === tiles) };
  };
  /** The drawn height of the grid vertex (c, r), in every tile that holds it. */
  const drawn = (tiles: TerrainTile[], grid: GroundGrid, c: number, r: number): number[] => {
    const [x, y] = grid.cellToLocal(c, r), out: number[] = [];
    for (const t of tiles) {
      for (let i = 0; i < t.gridVertices; i++) { const v = world(t, i); if (Math.abs(v.x - x) < 1e-3 && Math.abs(v.z + y) < 1e-3) out.push(v.y); }
    }
    return out;
  };
  /** One triangle of a surface 3 cm over the flat ground, spanning the ridge, as a street tile's position and index. */
  const roadOver = (grid: GroundGrid, c0: number, c1: number, r0: number, r1: number) => {
    const a = grid.cellToLocal(c0, r0), b = grid.cellToLocal(c1, r0), c = grid.cellToLocal(c0, r1), d = grid.cellToLocal(c1, r1);
    const v = (p: number[]) => [p[0]!, 10.03, -p[1]!];
    return { position: new Float32Array([...v(a), ...v(b), ...v(c), ...v(d)]), index: new Uint16Array([0, 1, 2, 1, 3, 2]) };
  };

  it("lowers every terrain vertex that stands over the surface to just under it, and leaves the rest of the ground alone", () => {
    const { grid, tiles, laid } = build();
    expect(laid).toHaveLength(1);
    expect(drawn(tiles, grid, 100, 50)).toEqual([expect.closeTo(10.4, 2)]);
    const road = roadOver(grid, 96, 104, 46, 54);
    const lowered = sinkTheGroundUnder(road.position, road.index, undefined, laid);
    expect(lowered).toBeGreaterThanOrEqual(9); // the ridge's vertices under the road
    for (let r = 46; r <= 54; r++) for (const y of drawn(tiles, grid, 100, r)) { expect(y).toBeLessThan(10.03); expect(y).toBeGreaterThan(10.03 - 0.05); }
    // already under the surface: as it was
    expect(drawn(tiles, grid, 98, 50)).toEqual([expect.closeTo(10, 2)]);
    // beside the road's edge, where the ground shows: taken down toward the road's plane, by 5 cm at most
    expect(drawn(tiles, grid, 100, 45)).toEqual([expect.closeTo(10.35, 2)]);
    expect(drawn(tiles, grid, 100, 55)).toEqual([expect.closeTo(10.35, 2)]);
    // the ridge beyond the road (more than a cell from its edge): as it was
    expect(drawn(tiles, grid, 100, 40)).toEqual([expect.closeTo(10.4, 2)]);
    expect(drawn(tiles, grid, 100, 60)).toEqual([expect.closeTo(10.4, 2)]);
    // the heights everything stands on are the terrain model's, untouched
    expect(grid.heights[50 * 300 + 100]).toBeCloseTo(10.4, 5);
  });

  it("lowers a vertex two tiles share in both, and the skirt hung from a tile's edge with it", () => {
    const grid = synthetic(300, 280);
    for (let r = 0; r < 280; r++) for (let c = 0; c < 300; c++) (grid.heights as Float32Array)[r * 300 + c] = 10 + (c === TILE_CELLS ? 3 : 0);
    const tiles = terrainTiles(grid, new MeshBasicMaterial(), { strides: [1, 2, 4] });
    const laid = laidGround().filter((l) => l.tiles === tiles);
    expect(drawn(tiles, grid, TILE_CELLS, 50)).toHaveLength(2);
    const road = roadOver(grid, TILE_CELLS - 4, TILE_CELLS + 4, 46, 54);
    sinkTheGroundUnder(road.position, road.index, undefined, laid);
    const both = drawn(tiles, grid, TILE_CELLS, 50);
    expect(both).toHaveLength(2);
    for (const y of both) expect(y).toBeLessThan(10.03);
    // no skirt vertex is left standing over the edge it hangs from
    const [x, yN] = grid.cellToLocal(TILE_CELLS, 50);
    for (const t of tiles) {
      const pos = t.mesh.geometry.getAttribute("position") as BufferAttribute;
      for (let i = t.gridVertices; i < pos.count; i++) { const v = world(t, i); if (Math.abs(v.x - x) < 1e-3 && Math.abs(v.z + yN) < 1e-3) expect(v.y).toBeLessThan(10.03 - 0.5); }
    }
  });

  it("lowers the ground in a tile that keeps only some of its vertices, as in a whole one", () => {
    const grid = flatWithARidge();
    // the board ends at x of cell 150: the tile keeps its western half
    const edge = grid.cellToLocal(150, 0)[0];
    const tiles = terrainTiles(grid, new MeshBasicMaterial(), { strides: [1, 2, 4], drop: (x) => x > edge + 2 });
    const laid = laidGround().filter((l) => l.tiles === tiles);
    expect(tiles[0]!.slot).toBeTruthy();
    const road = roadOver(grid, 96, 104, 46, 54);
    expect(sinkTheGroundUnder(road.position, road.index, undefined, laid)).toBeGreaterThanOrEqual(9);
    for (let r = 46; r <= 54; r++) for (const y of drawn(tiles, grid, 100, r)) expect(y).toBeLessThan(10.03);
    const t = tiles[0]!, sphere = t.mesh.geometry.boundingSphere!.clone().applyMatrix4(t.mesh.matrixWorld);
    expect(sphere.radius).toBeLessThanOrEqual(t.box.getSize(new Vector3()).length() / 2 + 1e-3); // refitted in the world after the sinking
    // a road off the board lowers nothing (its vertices are not kept) and breaks nothing
    expect(sinkTheGroundUnder(roadOver(grid, 200, 210, 46, 54).position, road.index, undefined, laid)).toBe(0);
  });

  it("skips the triangles it is told to (the river, a curb's face)", () => {
    const { grid, tiles, laid } = build();
    const road = roadOver(grid, 96, 104, 46, 54);
    expect(sinkTheGroundUnder(road.position, road.index, () => false, laid)).toBe(0);
    expect(drawn(tiles, grid, 100, 50)).toEqual([expect.closeTo(10.4, 2)]);
  });
});
