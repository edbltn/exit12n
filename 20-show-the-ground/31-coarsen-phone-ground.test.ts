import { expect, it } from "vitest";
import { MeshBasicMaterial } from "three";
import { GroundGrid, type GroundMeta } from "./20-load-the-ground";
import { terrainTiles } from "./30-shape-the-terrain";
import { coarsenPhoneGroundOffThread } from "./31-coarsen-phone-ground";

function ground(spike = false) {
  const n = 17, cell = 1 / 111320;
  const meta = { width: n, height: n, bbox: [-74, 40, -74 + n * cell, 40 + n * cell], cellLatDeg: cell, cellLonDeg: cell, cellNorthM: 1, cellEastM: 1, origin: { lat: 40, lon: -74 }, rowOrder: "north-first" } as GroundMeta;
  const heights = new Float32Array(n * n);
  if (spike) heights[8 * n + 8] = 2;
  const grid = new GroundGrid(meta, heights);
  return { grid, tiles: terrainTiles(grid, new MeshBasicMaterial(), { strides: [1, 2, 4] }) };
}
it("removes flat ground triangles without changing sampled support heights or tile edges", async () => {
  const { grid, tiles } = ground();
  const heights = grid.heights.slice();
  const before = tiles[0]!.indexFor[1]!.count;
  const result = await coarsenPhoneGroundOffThread(tiles);
  expect(tiles[0]!.indexFor[1]!.count).toBeLessThan(before * .85);
  expect(result.maxErrorM).toBe(0);
  expect(grid.heights).toEqual(heights);
  expect(result.trianglesAfter).toBeLessThan(result.trianglesBefore);
});
it("keeps a sharp height change and bounds every newly merged face to five centimetres", async () => {
  const { tiles } = ground(true);
  const result = await coarsenPhoneGroundOffThread(tiles);
  expect(result.maxErrorM).toBeLessThanOrEqual(.05);
  const t = tiles[0]!, idx = t.indexFor[1]!.array;
  expect(Array.from(idx)).toContain(8 * 17 + 8);
  expect(result.rejected).toBeGreaterThan(0);
});
it("checks the road-adjusted positions, so a sunk road is not bridged over", async () => {
  const { tiles } = ground();
  const t0 = tiles[0]!; // a metre down, in the tile's own height steps
  t0.mesh.geometry.getAttribute("position").setY(8 * 17 + 8, Math.round((-1 - t0.heightBase) / t0.heightStep));
  const result = await coarsenPhoneGroundOffThread(tiles);
  expect(result.rejected).toBeGreaterThan(0);
  expect(Array.from(tiles[0]!.indexFor[1]!.array)).toContain(8 * 17 + 8);
});
it("keeps a five centimetre bound on the packed production ground", async () => {
  const { readFileSync } = await import("node:fs");
  const { gunzipSync } = await import("node:zlib");
  for (const name of ["inner", "board"]) {
    const root = "10-fetch-the-ground/data/";
    const meta = JSON.parse(readFileSync(root + (name === "inner" ? "heights.json" : `heights-${name}.json`), "utf8"));
    const bytes = gunzipSync(readFileSync(root + meta.int16.file + ".gz"));
    const packed = new Int16Array(bytes.buffer, bytes.byteOffset, bytes.length / 2);
    const heights = Float32Array.from(packed, (h) => h * meta.int16.scale + meta.int16.offset);
    const grid = new GroundGrid(meta, heights);
    const tiles = terrainTiles(grid, new MeshBasicMaterial(), { strides: [1, 2, 4] });
    const result = await coarsenPhoneGroundOffThread(tiles);
    console.info("phone ground", name, JSON.stringify(result));
    expect(result.maxErrorM).toBeLessThanOrEqual(.05);
    expect(result.trianglesAfter).toBeLessThan(result.trianglesBefore);
  }
}, 30000);
it("shares every interior edge with its neighbour, without T-junction cracks", async () => {
  const { tiles } = ground(true);
  await coarsenPhoneGroundOffThread(tiles);
  const t = tiles[0]!, indices = t.indexFor[1]!.array, edges = new Map<string, number>();
  for (let i = 0; i < indices.length; i += 3) {
    const vs = [indices[i]!, indices[i+1]!, indices[i+2]!];
    if (vs.some((v) => v >= t.gridVertices)) continue;
    for (let j = 0; j < 3; j++) { const a = vs[j]!, b = vs[(j+1)%3]!, k = a < b ? `${a},${b}` : `${b},${a}`; edges.set(k, (edges.get(k) ?? 0)+1); }
  }
  for (const [key, count] of edges) {
    if (count === 2) continue;
    const [a,b] = key.split(',').map(Number) as [number,number];
    const ac=a%t.nc,bc=b%t.nc,ar=Math.floor(a/t.nc),br=Math.floor(b/t.nc);
    expect((ac === bc && (ac === 0 || ac === t.nc-1)) || (ar === br && (ar === 0 || ar === t.nr-1)), key).toBe(true);
  }
});

it("coarsens a tile that keeps only the vertices something draws (partly off the board) to the same triangles", async () => {
  const n = 17, cell = 1 / 111320;
  const meta = { width: n, height: n, bbox: [-74, 40, -74 + n * cell, 40 + n * cell], cellLatDeg: cell, cellLonDeg: cell, cellNorthM: 1, cellEastM: 1, origin: { lat: 40, lon: -74 }, rowOrder: "north-first" } as GroundMeta;
  const grid = new GroundGrid(meta, new Float32Array(n * n));
  const edge = grid.cellToLocal(10, 0)[0];
  const opts = { strides: [1, 2, 4], drop: (x: number) => x > edge + 0.5 };
  const kept = terrainTiles(grid, new MeshBasicMaterial(), opts), whole = terrainTiles(grid, new MeshBasicMaterial(), { ...opts, keepAll: true });
  expect(kept[0]!.slot).toBeTruthy();
  const a = await coarsenPhoneGroundOffThread(kept), b = await coarsenPhoneGroundOffThread(whole);
  expect(a).toEqual(b);
  const places = (t: typeof kept[number]) => {
    const pos = t.mesh.geometry.getAttribute("position"), idx = t.indexFor[1]!;
    return Array.from({ length: idx.count / 3 }, (_, k) => [0, 1, 2].map((j) => { const i = idx.getX(3 * k + j); return `${pos.getX(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`; }).join(" ")).sort();
  };
  expect(places(kept[0]!)).toEqual(places(whole[0]!));
});
