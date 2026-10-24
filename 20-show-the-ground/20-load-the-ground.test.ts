import { describe, expect, it } from "vitest";
import { GroundGrid, type GroundMeta } from "./20-load-the-ground";

function synthetic(): GroundGrid {
  // 4 columns × 3 rows, heights = row*10 + col, north row first.
  const meta: GroundMeta = {
    bbox: [-74, 40, -73.996, 40.003], width: 4, height: 3,
    cellLatDeg: 0.001, cellLonDeg: 0.001, cellNorthM: 111.32, cellEastM: 85,
    origin: { lat: 40.0015, lon: -73.998 }, rowOrder: "north-first",
    minHeight: 0, maxHeight: 23, heightsFile: "h", orthoFile: "o", orthoPx: [4, 3],
  };
  const h = new Float32Array(12);
  for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) h[r * 4 + c] = r * 10 + c;
  return new GroundGrid(meta, h);
}

describe("GroundGrid", () => {
  const g = synthetic();
  it("samples cell centres exactly, north row first", () => {
    const nw = g.latLonOfCell(0, 0);
    expect(nw.lat).toBeCloseTo(40.0025, 9);
    expect(nw.lon).toBeCloseTo(-73.9995, 9);
    expect(g.heightAt(nw.lat, nw.lon)).toBeCloseTo(0, 6);
    const se = g.latLonOfCell(3, 2);
    expect(g.heightAt(se.lat, se.lon)).toBeCloseTo(23, 6);
  });
  it("interpolates between cells and clamps outside", () => {
    const a = g.latLonOfCell(0, 0), b = g.latLonOfCell(1, 0);
    expect(g.heightAt(a.lat, (a.lon + b.lon) / 2)).toBeCloseTo(0.5, 6);
    expect(g.heightAt(50, -80)).toBeCloseTo(0, 6); // far north-west: clamped to (0,0)
    expect(g.heightAt(0, 0)).toBeCloseTo(23, 6); // far south-east
  });
  it("gives local metres with the grid height", () => {
    const [x, y, z] = g.toLocal(40.0015, -73.998);
    expect(x).toBeCloseTo(0, 6);
    expect(y).toBeCloseTo(0, 6);
    expect(z).toBeCloseTo(g.heightAt(40.0015, -73.998), 6);
  });
});
