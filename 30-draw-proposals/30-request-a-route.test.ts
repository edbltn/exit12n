import { describe, expect, it } from "vitest";
import { GroundGrid, type GroundMeta } from "@show-the-ground/20-load-the-ground";
import { SurfaceRouter } from "./30-request-a-route";

function grid(bbox: [number, number, number, number], cells: number): GroundGrid {
  const meta: GroundMeta = {
    bbox, width: cells, height: cells, cellLatDeg: (bbox[3] - bbox[1]) / cells, cellLonDeg: (bbox[2] - bbox[0]) / cells,
    cellNorthM: 1, cellEastM: 1, origin: { lat: 40.8, lon: -73.96 }, rowOrder: "north-first",
    minHeight: 0, maxHeight: 0, heightsFile: "h", orthoFile: "o", orthoPx: [1, 1],
  };
  return new GroundGrid(meta, new Float32Array(cells * cells));
}

describe("SurfaceRouter.gridFor", () => {
  const inner = grid([-73.97, 40.79, -73.95, 40.81], 4);
  const middle = grid([-73.99, 40.77, -73.93, 40.83], 4);
  const router = new SurfaceRouter([inner, middle]);
  it("routes on the finest grid that holds both ends", () => {
    expect(router.gridFor({ lat: 40.80, lon: -73.96 }, { lat: 40.805, lon: -73.955 })).toBe(inner);
  });
  it("moves to the coarser grid when one end leaves the finer one", () => {
    expect(router.gridFor({ lat: 40.80, lon: -73.96 }, { lat: 40.78, lon: -73.98 })).toBe(middle);
    expect(router.gridFor({ lat: 40.70, lon: -73.96 }, { lat: 40.80, lon: -73.96 })).toBe(middle); // nowhere: the coarsest, clamped
  });
});
