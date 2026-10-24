import { describe, expect, it } from "vitest";
import { blur, heatBounds, heatColor, heatToRGBA, rampCss } from "./10-paint-the-heat";
import type { HeatGrid } from "@find-hotspots/00-find-hotspots";

describe("heat image", () => {
  it("maps 0 to transparent, faint heat to a translucent warm, and the top to the pale tip, never opaque", () => {
    expect(heatColor(0)[3]).toBe(0);
    const faint = heatColor(0.02);
    expect(faint[3]).toBeGreaterThanOrEqual(50); expect(faint[3]).toBeLessThan(120);
    expect(faint[0]).toBeGreaterThan(faint[2]); // warm, not blue
    const hot = heatColor(1);
    expect(hot).toEqual([252, 240, 203, Math.round(255 * 0.6)]);
    expect(rampCss(1)).toMatch(/^rgb\(/);
  });
  it("flips rows so the north row comes first", () => {
    const grid: HeatGrid = { originX: 10, originY: 20, cellM: 2, width: 2, height: 2,
      point: new Float32Array(4), line: new Float32Array(4), combined: new Float32Array([0, 0, 1, 1]), pointScale: 1, lineScale: 1, exposureGamma: 1 };
    const px = heatToRGBA(grid, grid.combined, 0);
    expect(px[3]).toBe(Math.round(255 * 0.6)); // first image pixel = grid row 1 (north) = hot
    expect(px[(1 * 2 + 0) * 4 + 3]).toBe(0); // third image pixel = grid row 0 (south) = cold
    expect(heatBounds(grid)).toEqual([10, 20, 14, 24]);
  });
  it("blur turns a single hot cell into a round blob that keeps its peak after rescaling", () => {
    const w = 11, h = 11, a = new Float32Array(w * h); a[5 * w + 5] = 0.6;
    const b = blur(a, w, h, 2);
    expect(b[5 * w + 5]).toBeGreaterThan(b[5 * w + 7]!); // falls off with distance
    expect(Math.abs(b[5 * w + 7]! - b[7 * w + 5]!)).toBeLessThan(1e-6); // the same in every direction: round
    expect(b[3 * w + 3]).toBeLessThan(b[5 * w + 3]!); // a diagonal cell is further than a side cell: no square
    const grid: HeatGrid = { originX: 0, originY: 0, cellM: 2, width: w, height: h, point: a, line: a, combined: a, pointScale: 1, lineScale: 1, exposureGamma: 1 };
    const px = heatToRGBA(grid, a, 2);
    const centre = ((h - 1 - 5) * w + 5) * 4;
    expect(px[centre + 3]).toBe(Math.round(255 * 0.6)); // the peak is as high as the unblurred cell
  });
});
