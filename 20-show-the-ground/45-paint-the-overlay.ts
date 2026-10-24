// A canvas laid over the ground in local metres. Later steps paint into its layers
// (heat, drawings, features) and the terrain and Google-tile shaders project the
// result straight down onto whatever surface is showing, so a line drawn on the
// leaf-off ground lands on the same street under Google's trees.
import { CanvasTexture, LinearFilter, SRGBColorSpace } from "three";

export type Bounds = [number, number, number, number]; // west, south, east, north, local metres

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
  readonly layers = new Map<string, OverlayLayer>();
  /** Told after every layer's commit (the scene renders on demand, so a fresh paint asks for a frame). */
  onCommit: () => void = () => {};
  constructor(readonly bounds: Bounds) {}

  get widthM() { return this.bounds[2] - this.bounds[0]; }
  get heightM() { return this.bounds[3] - this.bounds[1]; }

  /** A layer at most `maxPx` wide or tall over `bounds` (default: the whole overlay); "drawings"
   *  wants ~3 px/m, so it keeps a fine layer over the inner grid and a coarser one over the rest. */
  layer(name: string, maxPx = 4096, bounds: Bounds = this.bounds): OverlayLayer {
    const have = this.layers.get(name);
    if (have) return have;
    const widthM = bounds[2] - bounds[0], heightM = bounds[3] - bounds[1];
    const scale = Math.min(maxPx / widthM, maxPx / heightM);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(widthM * scale));
    canvas.height = Math.max(1, Math.round(heightM * scale));
    const ctx = canvas.getContext("2d")!;
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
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
