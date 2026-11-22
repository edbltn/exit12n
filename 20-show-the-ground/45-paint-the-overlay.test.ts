import { afterEach, describe, expect, it, vi } from "vitest";
import { RGBAFormat, RedFormat } from "three";
import { GROUND_LAYERS, LAYER_REACH_M, Overlay, dirtyBox, groundLayerBytes, layerIsReached, layerCap, layerSize, needsRepaint, type Bounds, type Painted } from "./45-paint-the-overlay";

describe("layerCap: how big an overlay layer may be on this device", () => {
  it("keeps 4096 px on a desktop with a fine pointer", () => {
    expect(layerCap({ coarse: false, dpr: 2, innerWidth: 1440 })).toBe(4096);
    expect(layerCap({ coarse: false, dpr: 1, innerWidth: 1280 })).toBe(4096);
  });
  it("caps at 2048 px on a touch screen (a phone, a tablet)", () => {
    expect(layerCap({ coarse: true, dpr: 3, innerWidth: 390 })).toBe(2048);
    expect(layerCap({ coarse: true, dpr: 2, innerWidth: 1366 })).toBe(2048);
  });
  it("caps at 2048 px on a small screen even with a mouse", () => {
    expect(layerCap({ coarse: false, dpr: 1, innerWidth: 800 })).toBe(2048);
  });
});

describe("layerSize: a layer's canvas within the cap, keeping the metres square", () => {
  it("fits the longer side to the cap", () => {
    expect(layerSize(1000, 2000, 4096)).toEqual([2048, 4096]);
    expect(layerSize(1000, 2000, 2048)).toEqual([1024, 2048]);
  });
  it("never goes below one pixel", () => {
    expect(layerSize(0, 10, 2048)).toEqual([1, 2048]);
  });
});

const item = (key: string, box: Bounds): Painted => ({ key, box });

describe("dirtyBox: the part of the map a repaint must cover", () => {
  const a = item("a1", [0, 0, 10, 10]), b = item("b1", [100, 100, 110, 110]);
  it("is null when nothing painted changed (a hover over no drawing, a selection that paints the same)", () => {
    expect(dirtyBox(new Map([["a", a], ["b", b]]), new Map([["a", { ...a }], ["b", { ...b }]]))).toBeNull();
  });
  it("covers a changed drawing where it was and where it is", () => {
    const moved = item("a2", [20, 0, 30, 10]);
    expect(dirtyBox(new Map([["a", a], ["b", b]]), new Map([["a", moved], ["b", b]]))).toEqual([0, 0, 30, 10]);
  });
  it("covers a drawing that came or went", () => {
    expect(dirtyBox(new Map([["a", a]]), new Map([["a", a], ["b", b]]))).toEqual([100, 100, 110, 110]);
    expect(dirtyBox(new Map([["a", a], ["b", b]]), new Map([["b", b]]))).toEqual([0, 0, 10, 10]);
  });
  it("covers everything on the first paint", () => {
    expect(dirtyBox(new Map(), new Map([["a", a], ["b", b]]))).toEqual([0, 0, 110, 110]);
  });
});

describe("needsRepaint: whether a layer sees the dirty box", () => {
  const layer: Bounds = [-1000, -1000, 1000, 1000], hole: Bounds = [-300, -300, 300, 300];
  it("skips a layer the box does not reach", () => {
    expect(needsRepaint(layer, null, [2000, 0, 2010, 10], 0)).toBe(false);
    expect(needsRepaint(layer, null, [0, 0, 10, 10], 0)).toBe(true);
  });
  it("skips the wide layer when the change is inside the fine layer's box (the shader never shows it there)", () => {
    expect(needsRepaint(layer, hole, [0, 0, 10, 10], 4)).toBe(false);
  });
  it("repaints the wide layer when the change reaches the hole's edge (its texels there are sampled)", () => {
    expect(needsRepaint(layer, hole, [290, 0, 299, 10], 4)).toBe(true);
    expect(needsRepaint(layer, hole, [280, 0, 320, 10], 4)).toBe(true);
  });
  it("is false when nothing is dirty", () => {
    expect(needsRepaint(layer, hole, null, 4)).toBe(false);
  });
});

describe("GROUND_LAYERS: the canvases every ground material reads", () => {
  it("holds only layers something paints (the heat went with the hotspots, 2026-11-21: 14 MB on a phone for an empty canvas)", () => {
    expect(GROUND_LAYERS.map((l) => l.name)).toEqual(["drawings", "drawings-wide", "features", "cut"]);
  });
  it("says what they weigh as textures on a device: width × height × 4 bytes each, no mipmaps", () => {
    // Exit 12N's rectangle (2026-11-21): the overlay 1,233 × 1,428 m, the inner grid 1,115 × 1,424 m
    const overlay: Bounds = [-739, -1179, 494, 249], fine: Bounds = [-700, -1177, 415, 247];
    const phone = groundLayerBytes(overlay, fine, 2048), desk = groundLayerBytes(overlay, fine, 4096);
    // the cut mask is one byte a pixel (the shaders read whether the ground is cut there, nothing else)
    expect(phone.reduce((n, l) => n + l.bytes, 0)).toBe(2 * 1768 * 2048 * 4 + 1604 * 2048 * 4 + 1604 * 2048);
    expect(phone.find((l) => l.name === "cut")!.bytes).toBe(1604 * 2048);
    expect(desk.find((l) => l.name === "drawings")!.width).toBe(3207);
  });
});

describe("Overlay.layer: the canvas and its texture", () => {
  afterEach(() => vi.unstubAllGlobals());
  const stubCanvas = () => vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => ({}) }) });
  it("uploads the cut mask as one channel, premultiplied so its red is the paint's own cover (a quarter of the bytes)", () => {
    stubCanvas();
    const cut = new Overlay([0, 0, 1000, 2000], 2048).layer("cut", 4096);
    expect(cut.texture.format).toBe(RedFormat);
    expect(cut.texture.premultiplyAlpha).toBe(true);
    expect(cut.texture.generateMipmaps).toBe(false);
    expect([cut.canvas.width, cut.canvas.height]).toEqual([1024, 2048]);
  });
  it("keeps the painted layers in colour", () => {
    stubCanvas();
    const drawings = new Overlay([0, 0, 1000, 2000], 2048).layer("drawings", 4096);
    expect(drawings.texture.format).toBe(RGBAFormat);
    expect(drawings.texture.premultiplyAlpha).toBe(false);
  });
});

describe("Overlay.uniformOf: a layer is made only when something paints it", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("gives a clear 1 x 1 texture until the layer is made, then the layer's own, without a new uniform", () => {
    vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext: () => ({}) }) });
    const overlay = new Overlay([0, 0, 1000, 2000], 2048);
    const u = overlay.uniformOf("features");
    expect(overlay.layers.size).toBe(0);
    expect(u.value).toBe(Overlay.blank);
    expect([Overlay.blank.image.width, Overlay.blank.image.height]).toEqual([1, 1]);
    expect(Array.from(Overlay.blank.image.data as Uint8Array)).toEqual([0, 0, 0, 0]);
    const layer = overlay.layer("features", 4096);
    expect(u.value).toBe(layer.texture);
  });
});

describe("layerIsReached: whether a change reaches a layer not made yet (a stroke spills past its box)", () => {
  const fine: Bounds = [0, 0, 100, 100], wide: Bounds = [-200, -200, 300, 300];
  it("makes the wide layer for a drawing near the inner grid's edge, whose stroke spills over it", () => {
    expect(layerIsReached(wide, fine, [90, 40, 99.5, 50])).toBe(true);
    expect(layerIsReached(wide, fine, [40, 40, 50, 50])).toBe(false);
  });
  it("makes the fine layer for a drawing just outside the inner grid", () => {
    expect(layerIsReached(fine, null, [100.5, 40, 110, 50])).toBe(true);
    expect(layerIsReached(fine, null, [100 + LAYER_REACH_M + 1, 40, 150, 50])).toBe(false);
  });
  it("makes nothing for no change", () => { expect(layerIsReached(wide, fine, null)).toBe(false); });
});
