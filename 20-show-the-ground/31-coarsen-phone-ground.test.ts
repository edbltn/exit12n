import { expect, it } from "vitest";
import { MeshBasicMaterial } from "three";
import { GroundGrid, type GroundMeta } from "./20-load-the-ground";
import { terrainTiles } from "./30-shape-the-terrain";
import { coarsenPhoneGround } from "./31-coarsen-phone-ground";

function ground(spike = false) {
  const n = 17, cell = 1 / 111320;
  const meta = { width: n, height: n, bbox: [-74, 40, -74 + n * cell, 40 + n * cell], cellLatDeg: cell, cellLonDeg: cell, cellNorthM: 1, cellEastM: 1, origin: { lat: 40, lon: -74 }, rowOrder: "north-first" } as GroundMeta;
  const heights = new Float32Array(n * n);
  if (spike) heights[8 * n + 8] = 2;
  const grid = new GroundGrid(meta, heights);
  return { grid, tiles: terrainTiles(grid, new MeshBasicMaterial(), { strides: [1, 2, 4] }) };
}
it("removes flat ground triangles without changing sampled support heights or tile edges", () => {
  const { grid, tiles } = ground();
  const heights = grid.heights.slice();
  const before = tiles[0]!.indexFor[1]!.count;
  const result = coarsenPhoneGround(tiles);
  expect(tiles[0]!.indexFor[1]!.count).toBeLessThan(before * .6);
  expect(result.maxErrorM).toBe(0);
  expect(grid.heights).toEqual(heights);
  expect(result.trianglesAfter).toBeLessThan(result.trianglesBefore);
});
it("keeps a sharp height change and bounds every newly merged face to five centimetres", () => {
  const { tiles } = ground(true);
  const result = coarsenPhoneGround(tiles);
  expect(result.maxErrorM).toBeLessThanOrEqual(.05);
  const t = tiles[0]!, idx = t.indexFor[1]!.array;
  expect(Array.from(idx)).toContain(8 * 17 + 8);
  expect(result.rejected).toBeGreaterThan(0);
});
it("checks the road-adjusted positions, so a sunk road is not bridged over", () => {
  const { tiles } = ground();
  tiles[0]!.mesh.geometry.getAttribute("position").setY(8 * 17 + 8, -1);
  const result = coarsenPhoneGround(tiles);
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
    const result = coarsenPhoneGround(tiles);
    console.info("phone ground", name, JSON.stringify(result));
    expect(result.maxErrorM).toBeLessThanOrEqual(.05);
    expect(result.trianglesAfter).toBeLessThan(result.trianglesBefore);
  }
}, 30000);
