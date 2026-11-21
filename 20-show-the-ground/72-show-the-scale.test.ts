import { describe, expect, it } from "vitest";
import { FIGURE_M, FIGURE_POINTS, figurePolyline, roundLength, scaleFor, scaleOverrides, scaleParts, scaleSpot, scaleWords } from "./72-show-the-scale";

describe("the scale bar's round length", () => {
  it("is 1, 2 or 5 times a power of ten, the nearest on a log scale, at least 1 m", () => {
    expect(roundLength(0.3)).toBe(1);
    expect(roundLength(1.3)).toBe(1);
    expect(roundLength(1.5)).toBe(2);
    expect(roundLength(3.3)).toBe(5);
    expect(roundLength(8)).toBe(10);
    expect(roundLength(46)).toBe(50);
    expect(roundLength(160)).toBe(200);
    expect(roundLength(720)).toBe(1000);
  });
});

describe("the bar and the figure at a view's scale", () => {
  it("draws the round length nearest a quarter of the width, its px times m/px equal to the label", () => {
    const s = scaleFor(0.5, 1280); // a quarter is 160 m
    expect(s.label).toBe("200 m");
    expect(s.barPx * 0.5).toBeCloseTo(200, 6);
    expect(s.barPx).toBeGreaterThan(0.1 * 1280);
    expect(s.barPx).toBeLessThan(0.5 * 1280);
  });
  it("shows the 1.75 m figure only from 6 px up", () => {
    expect(scaleFor(0.5, 1280).figureShown).toBe(false); // 3.5 px
    const close = scaleFor(0.05, 1280);
    expect(close.figureShown).toBe(true);
    expect(close.figurePx * 0.05).toBeCloseTo(FIGURE_M, 6);
  });
});

describe("the standing figure", () => {
  it("is one 12-point polyline from the feet (0) to the top of the head (1.75 m)", () => {
    expect(FIGURE_POINTS).toHaveLength(12);
    expect(Math.min(...FIGURE_POINTS.map((p) => p[1]))).toBe(0);
    expect(Math.max(...FIGURE_POINTS.map((p) => p[1]))).toBe(FIGURE_M);
    expect(figurePolyline().split(" ")).toHaveLength(12);
  });
});

describe("the parts of the scale an area shows", () => {
  it("are the bar and the figure unless one is turned off", () => {
    expect(scaleParts()).toEqual({ bar: true, figure: true });
    expect(scaleParts({ figure: false })).toEqual({ bar: true, figure: false }); // Exit 12N from 2026-11-20: the person stands on the map instead (73)
    expect(scaleParts({ bar: false, figure: false })).toEqual({ bar: false, figure: false });
  });
  it("are named in the words for a screen reader, each only where it is drawn", () => {
    const close = scaleFor(0.05, 1280);
    expect(scaleWords(close, scaleParts())).toBe(`Scale: the line is ${close.label}; the figure is a person 1.75 m tall`);
    expect(scaleWords(close, scaleParts({ figure: false }))).toBe(`Scale: the line is ${close.label}`);
    expect(scaleWords(scaleFor(0.5, 1280), scaleParts())).toBe("Scale: the line is 200 m"); // the figure too small to draw
    expect(scaleWords(close, scaleParts({ bar: false }))).toBe("Scale: the figure is a person 1.75 m tall");
  });
});

describe("where the scale stands", () => {
  const view = { viewWidth: 1280, viewHeight: 800, gutter: 10, gap: 8 };
  const scale = { width: 200, height: 20 };
  it("stands at the bottom left when no window is there", () => {
    expect(scaleSpot({ ...view, phone: false, size: scale, window: null, avoid: [] })).toEqual({ left: 10, bottom: 10 });
  });
  it("stands just right of a window that covers the bottom-left corner (a desk)", () => {
    const window = { left: 10, top: 64, right: 400, bottom: 790 };
    expect(scaleSpot({ ...view, phone: false, size: scale, window, avoid: [] })).toEqual({ left: 410, bottom: 10 });
  });
  it("stays in the corner when the window is short and stops well above it", () => {
    const window = { left: 10, top: 64, right: 400, bottom: 360 };
    expect(scaleSpot({ ...view, phone: false, size: scale, window, avoid: [] })).toEqual({ left: 10, bottom: 10 });
  });
  it("stands above the sheet on a phone", () => {
    const sheet = { left: 10, top: 500, right: 380, bottom: 834 };
    expect(scaleSpot({ viewWidth: 390, viewHeight: 844, gutter: 10, gap: 8, phone: true, size: scale, window: sheet, avoid: [] })).toEqual({ left: 10, bottom: 354 });
  });
  it("takes its floor from the cluster's bottom edge, so the line and the buttons' bottoms are equal", () => {
    const cluster = { left: 300, top: 780, right: 380, bottom: 826 }; // a phone: 8 px above the sheet's top, wherever that is
    const sheet = { left: 10, top: 834 - 40, right: 380, bottom: 834 };
    const spot = scaleSpot({ viewWidth: 390, viewHeight: 844, gutter: 10, gap: 8, phone: true, size: scale, window: sheet, avoid: [], flush: cluster.bottom });
    expect(844 - spot.bottom).toBe(cluster.bottom);
    expect(scaleSpot({ ...view, phone: false, size: scale, window: null, avoid: [], flush: 790 })).toEqual({ left: 10, bottom: 10 });
  });
  it("stands above a control it would otherwise sit under", () => {
    const line = { left: 10, top: 790, right: 280, bottom: 834 };
    expect(scaleSpot({ viewWidth: 390, viewHeight: 844, gutter: 10, gap: 8, phone: true, size: scale, window: null, avoid: [line] })).toEqual({ left: 10, bottom: 844 - 790 + 8 });
    const centre = { left: 740, top: 746, right: 940, bottom: 790 };
    expect(scaleSpot({ ...view, phone: false, size: scale, window: { left: 10, top: 64, right: 400, bottom: 790 }, avoid: [centre] })).toEqual({ left: 410, bottom: 10 }); // clear of it: stays on the floor
    expect(scaleSpot({ ...view, phone: false, size: { width: 400, height: 20 }, window: { left: 10, top: 64, right: 400, bottom: 790 }, avoid: [centre] }).bottom).toBe(800 - 746 + 8);
  });
});

// The CSS gives the ruler its floor (the buttons', --map-stand); the code writes a position of its own only where something
// covers that one (x12-scale's safety net), so the ruler never drifts from the buttons' bottom (Eric: flush with the buttons).
describe("where the code overrides the ruler's own CSS place", () => {
  it("writes nothing when the spot is the place the CSS gave", () => {
    expect(scaleOverrides({ left: 10, bottom: 48 }, { left: 10, bottom: 48 })).toEqual({});
    expect(scaleOverrides({ left: 10.3, bottom: 47.8 }, { left: 10, bottom: 48 })).toEqual({});
  });
  it("writes only what differs: right of a window, or above a control", () => {
    expect(scaleOverrides({ left: 410, bottom: 10 }, { left: 10, bottom: 10 })).toEqual({ left: 410 });
    expect(scaleOverrides({ left: 10, bottom: 100 }, { left: 10, bottom: 48 })).toEqual({ bottom: 100 });
  });
  it("reads the sheet and the cluster as already cleared: a phone's flush floor is never raised over the sheet", () => {
    const cluster = { left: 300, top: 780, right: 380, bottom: 826 };
    const sheet = { left: 10, top: 834 - 40, right: 380, bottom: 834 };
    const spot = scaleSpot({ viewWidth: 390, viewHeight: 844, gutter: 10, gap: 8, phone: true, size: { width: 200, height: 20 }, window: sheet, avoid: [], flush: cluster.bottom });
    expect(scaleOverrides(spot, { left: 10, bottom: 844 - cluster.bottom })).toEqual({});
  });
});
