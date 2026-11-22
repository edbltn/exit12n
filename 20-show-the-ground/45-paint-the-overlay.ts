// A canvas laid over the ground in local metres. Later steps paint into its layers
// (drawings, features, the cut mask) and the terrain and Google-tile shaders project the
// result straight down onto whatever surface is showing, so a line drawn on the
// leaf-off ground lands on the same street under Google's trees. Each layer is capped
// by the device (4096 px a side on a desktop, 2048 on a touch or small screen, where
// four 4096 layers would be most of the memory a page may hold), and a painter that
// knows what changed repaints only the dirty box, and only in the layers that show it.
import { CanvasTexture, DataTexture, type IUniform, LinearFilter, NoColorSpace, RedFormat, SRGBColorSpace, type Texture } from "three";

export type Bounds = [number, number, number, number]; // west, south, east, north, local metres

/** The largest layer side on a desktop, and on a touch or small screen. */
export const LAYER_PX = 4096, SMALL_LAYER_PX = 2048;
/** Below this many device pixels across, a screen is small (a phone held either way, a small window on a small display). */
const SMALL_SCREEN_PX = 1024;

/** How big a layer may be here: 2048 px on a touch screen (`pointer: coarse`) or a small one, else 4096. At 2048 the
 *  inner grid is still about 2 px a metre. */
export function layerCap(env: { coarse: boolean; dpr: number; innerWidth: number }): number {
  return env.coarse || env.dpr * env.innerWidth < SMALL_SCREEN_PX ? SMALL_LAYER_PX : LAYER_PX;
}
/** This device's cap (4096 where there is no window to ask). */
export function deviceLayerCap(): number {
  if (typeof window === "undefined") return LAYER_PX;
  let coarse = false;
  try { coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false; } catch { /* an old browser */ }
  return layerCap({ coarse, dpr: window.devicePixelRatio || 1, innerWidth: window.innerWidth || 0 });
}
/** A layer's canvas over `widthM` × `heightM`: the longer side at `maxPx`, the metres kept square, at least 1 px. */
export function layerSize(widthM: number, heightM: number, maxPx: number): [number, number] {
  const scale = Math.min(maxPx / widthM, maxPx / heightM);
  return [Math.max(1, Math.round(widthM * scale)), Math.max(1, Math.round(heightM * scale))];
}

/** The layers every ground material reads (40-drape-the-ortho), each at most `maxPx` (and the device's cap) a side: over
 *  the whole overlay, or `fine`: over the inner grid only. A layer is a canvas in the page and a texture of the same
 *  size on the GPU (no mipmaps), so only what something paints belongs here: the heat's layer went with the hotspots
 *  (2026-11-21), 14 MB of a phone's memory for an empty canvas. A `mask` is read for its cover alone (the cut: is the
 *  ground cut here or not), so its texture is one byte a pixel, not four. */
export const GROUND_LAYERS = [
  { name: "drawings", maxPx: 4096, fine: true, mask: false },
  { name: "drawings-wide", maxPx: 4096, fine: false, mask: false },
  { name: "features", maxPx: 4096, fine: false, mask: false },
  { name: "cut", maxPx: 4096, fine: true, mask: true },
] as const;
/** What the ground's layers weigh as textures where a layer may be `cap` px a side (`fine`: the inner grid's box). */
export function groundLayerBytes(overlay: Bounds, fine: Bounds, cap: number): { name: string; width: number; height: number; bytes: number }[] {
  return GROUND_LAYERS.map((l) => {
    const b = l.fine ? fine : overlay;
    const [width, height] = layerSize(b[2] - b[0], b[3] - b[1], Math.min(l.maxPx, cap));
    return { name: l.name, width, height, bytes: width * height * (l.mask ? 1 : 4) };
  });
}

/** One thing a painter put in a layer: what it looked like (any string that changes when its paint would) and its box. */
export interface Painted { key: string; box: Bounds }
/** The union of two boxes. */
export function unionBox(a: Bounds | null, b: Bounds): Bounds {
  return a ? [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] : [...b];
}
/** The part of the map a repaint must cover: every item that came, went, or paints differently, where it was and
 *  where it is. Null when nothing changed (a hover that paints nothing, a selection that paints the same). */
export function dirtyBox(prev: ReadonlyMap<string, Painted>, next: ReadonlyMap<string, Painted>): Bounds | null {
  let box: Bounds | null = null;
  for (const [id, n] of next) {
    const p = prev.get(id);
    if (p && p.key === n.key) continue;
    box = unionBox(box, n.box);
    if (p) box = unionBox(box, p.box);
  }
  for (const [id, p] of prev) if (!next.has(id)) box = unionBox(box, p.box);
  return box;
}
/** Whether a layer over `layer` shows any of `dirty`. `hole` is a box the surface shaders take from a finer layer
 *  instead (the wide drawings layer under the fine one): a change wholly inside it, `marginM` in from its edge (the
 *  texels at the edge are still sampled), needs no repaint here. */
export function needsRepaint(layer: Bounds, hole: Bounds | null, dirty: Bounds | null, marginM: number): boolean {
  if (!dirty) return false;
  if (dirty[2] < layer[0] || dirty[0] > layer[2] || dirty[3] < layer[1] || dirty[1] > layer[3]) return false;
  if (hole && dirty[0] >= hole[0] + marginM && dirty[1] >= hole[1] + marginM && dirty[2] <= hole[2] - marginM && dirty[3] <= hole[3] - marginM) return false;
  return true;
}

/** How far (m) a drawing's paint may spill past its box (its stroke's half width and smoothing at the coarsest layer):
 *  a layer not made yet is made for a change this near it. */
export const LAYER_REACH_M = 5;
/** Whether a change (`dirty`) reaches a layer that is not made yet over `layer`, whose `hole` a finer layer draws:
 *  the change grown by LAYER_REACH_M, and inside the hole only from LAYER_REACH_M off its edge. */
export function layerIsReached(layer: Bounds, hole: Bounds | null, dirty: Bounds | null): boolean {
  if (!dirty) return false;
  const r = LAYER_REACH_M, grown: Bounds = [dirty[0] - r, dirty[1] - r, dirty[2] + r, dirty[3] + r];
  return needsRepaint(layer, hole, grown, r);
}

export interface OverlayLayer {
  readonly name: string;
  /** The local box this layer covers (the overlay's, unless the layer asked for a finer one). */
  readonly bounds: Bounds;
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  readonly texture: CanvasTexture;
  readonly pxPerM: number;
  /** Canvas pixel of a local point (y down). */
  toPx(x: number, y: number): [number, number];
  /** Begin a canvas path through local points ([x, y, ...]). */
  trace(pts: readonly (readonly number[])[]): void;
  clear(): void;
  /** Upload the canvas after painting. */
  commit(): void;
}

export class Overlay {
  /** A clear 1 x 1 texture: what a surface samples for a layer nothing has painted yet. */
  static readonly blank: DataTexture = (() => { const t = new DataTexture(new Uint8Array(4), 1, 1); t.needsUpdate = true; return t; })();
  readonly layers = new Map<string, OverlayLayer>();
  /** Told after every layer's commit (the scene renders on demand, so a fresh paint asks for a frame). */
  onCommit: () => void = () => {};
  /** `cap`: the largest layer side on this device (`deviceLayerCap`). */
  constructor(readonly bounds: Bounds, readonly cap: number = deviceLayerCap()) {}

  get widthM() { return this.bounds[2] - this.bounds[0]; }
  get heightM() { return this.bounds[3] - this.bounds[1]; }

  /** A uniform for the shaders that reads `name`'s texture once something has made the layer, and the clear texture
   *  until then: a layer is a canvas and a texture as big as the device allows (14 MB on a phone), so none is made for
   *  nothing (2026-11-21: the features layer was never painted on Exit 12N, the wide drawings layer seldom). */
  uniformOf(name: string): IUniform<Texture> {
    const layers = this.layers;
    return { get value(): Texture { return layers.get(name)?.texture ?? Overlay.blank; }, set value(_: Texture) { /* the layer's own */ } };
  }

  /** A layer at most `maxPx` (and the device's cap) wide or tall over `bounds` (default: the whole overlay); "drawings"
   *  wants ~3 px/m, so it keeps a fine layer over the inner grid and a coarser one over the rest. */
  layer(name: string, maxPx = LAYER_PX, bounds: Bounds = this.bounds): OverlayLayer {
    const have = this.layers.get(name);
    if (have) return have;
    const widthM = bounds[2] - bounds[0], heightM = bounds[3] - bounds[1];
    const canvas = document.createElement("canvas");
    [canvas.width, canvas.height] = layerSize(widthM, heightM, Math.min(maxPx, this.cap));
    const scale = Math.min(canvas.width / widthM, canvas.height / heightM);
    const ctx = canvas.getContext("2d")!;
    const texture = new CanvasTexture(canvas);
    // a mask goes up as its red channel alone, premultiplied: white paint's red is then the paint's own cover (its
    // alpha), where the unpremultiplied red would be full white out to the last faint pixel of an edge
    if (GROUND_LAYERS.some((l) => l.name === name && l.mask)) { texture.format = RedFormat; texture.premultiplyAlpha = true; texture.colorSpace = NoColorSpace; }
    else texture.colorSpace = SRGBColorSpace;
    texture.minFilter = LinearFilter; // no mipmaps: the canvas re-uploads often
    texture.generateMipmaps = false;
    texture.flipY = true; // canvas row 0 is north; uv v=1 is north
    const [w, , , n] = bounds;
    const toPx = (x: number, y: number): [number, number] => [(x - w) * scale, (n - y) * scale];
    const layer: OverlayLayer = {
      name, bounds, canvas, ctx, texture, pxPerM: scale, toPx,
      trace: (pts) => { ctx.beginPath(); pts.forEach(([x, y], i) => { const [px, py] = toPx(x!, y!); i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }); },
      clear: () => ctx.clearRect(0, 0, canvas.width, canvas.height),
      commit: () => { texture.needsUpdate = true; this.onCommit(); },
    };
    this.layers.set(name, layer);
    return layer;
  }
}
