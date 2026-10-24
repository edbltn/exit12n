import { describe, expect, it } from "vitest";
import { MeshBasicMaterial, PerspectiveCamera, Vector3, type BufferAttribute } from "three";
import { GroundGrid, type GroundMeta } from "./20-load-the-ground";
import { TILE_CELLS, TerrainLod, strideFor, terrainTiles, type TerrainTile } from "./30-shape-the-terrain";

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

/** The ground area (m², seen from above) the tile set covers at one stride: skirts are vertical and add nothing. */
function coveredArea(tiles: TerrainTile[], stride: number): number {
  let area = 0;
  for (const t of tiles) {
    const pos = t.mesh.geometry.getAttribute("position") as BufferAttribute;
    const idx = t.indexFor[stride]!;
    for (let i = 0; i < idx.count; i += 3) {
      const a = idx.getX(i), b = idx.getX(i + 1), c = idx.getX(i + 2);
      const ax = pos.getX(a), az = pos.getZ(a), bx = pos.getX(b), bz = pos.getZ(b), cx = pos.getX(c), cz = pos.getZ(c);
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
    const pos = t.mesh.geometry.getAttribute("position");
    const [x, y, z] = grid.cellToLocal(3, 2);
    // tile 0 starts at the north-west cell; vertex (3, 2) is row 2, column 3
    const i = 2 * (TILE_CELLS + 1) + 3;
    expect(pos.getX(i)).toBeCloseTo(x, 4);
    expect(-pos.getZ(i)).toBeCloseTo(y, 4);
    expect(pos.getY(i)).toBe(z);
  });

  it("hang a skirt below every tile edge, so strides that differ across a seam leave no crack", () => {
    const tiles = terrainTiles(grid, mat, { strides: [1, 2, 4] });
    for (const t of tiles) {
      const pos = t.mesh.geometry.getAttribute("position");
      const top = new Map<string, number>();
      for (let i = 0; i < t.gridVertices; i++) top.set(`${pos.getX(i)},${pos.getZ(i)}`, pos.getY(i));
      expect(pos.count).toBeGreaterThan(t.gridVertices);
      for (let i = t.gridVertices; i < pos.count; i++) {
        const above = top.get(`${pos.getX(i)},${pos.getZ(i)}`);
        expect(above).toBeDefined();
        expect(pos.getY(i)).toBeLessThanOrEqual(above! - 1); // at least a metre below the edge it hangs from
      }
      // every skirt triangle faces out of its tile (front faces only are drawn)
      const centre = t.box.getCenter(new Vector3());
      for (const st of [1, 4]) {
        const idx = t.indexFor[st]!;
        for (let q = 0; q < idx.count; q += 3) {
          const [a, b, c] = [idx.getX(q), idx.getX(q + 1), idx.getX(q + 2)].map((v) => new Vector3().fromBufferAttribute(pos as BufferAttribute, v)) as [Vector3, Vector3, Vector3];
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
