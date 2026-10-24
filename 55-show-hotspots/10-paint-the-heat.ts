// Turn a HeatGrid into RGBA pixels (north row first) for the ground overlay: City Edit's
// amber ramp at a translucent weight, blurred so a single tree pit paints a soft round
// blob rather than a square cell, and never so opaque that the street disappears.
import type { HeatGrid } from "@find-hotspots/00-find-hotspots";

/** City Edit's default heat ramp (client-react/src/mapStyles.ts, "amber"): warm → hot → peak → tip. */
const RAMP: [number, [number, number, number]][] = [
  [0.0, [196, 96, 56]], [0.35, [232, 154, 54]], [0.7, [250, 214, 120]], [1.0, [252, 240, 203]],
];

/** The combined layer tops out near TOP, so the ramp is stretched over [0, TOP]; alpha tops out at MAX_ALPHA. */
const TOP = 0.6, MAX_ALPHA = 0.6;

/** Colour and alpha for a heat value: alpha runs 0.22 at a whisper up to MAX_ALPHA at the top. */
export function heatColor(v: number): [number, number, number, number] {
  if (v <= 0.004) return [0, 0, 0, 0];
  const t = Math.min(1, v / TOP);
  let i = 0;
  while (i < RAMP.length - 2 && t > RAMP[i + 1]![0]) i++;
  const [t0, c0] = RAMP[i]!, [t1, c1] = RAMP[i + 1]!;
  const f = (t - t0) / (t1 - t0);
  const mix = (k: 0 | 1 | 2) => Math.round(c0[k] + (c1[k] - c0[k]) * f);
  return [mix(0), mix(1), mix(2), Math.round(255 * (0.22 + (MAX_ALPHA - 0.22) * Math.sqrt(t)))];
}

/** Separable Gaussian blur (radius r cells); the kernel is normalised so a lone cell keeps its total. */
export function blur(layer: Float32Array, width: number, height: number, r: number): Float32Array {
  if (r <= 0) return layer;
  const sigma = r / 1.5;
  const k: number[] = [];
  for (let i = -r; i <= r; i++) k.push(Math.exp(-(i * i) / (2 * sigma * sigma)));
  const sum = k.reduce((a, b) => a + b, 0);
  const kern = k.map((v) => v / sum);
  const tmp = new Float32Array(layer.length), out = new Float32Array(layer.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let acc = 0;
    for (let i = -r; i <= r; i++) { const xx = x + i; if (xx >= 0 && xx < width) acc += layer[y * width + xx]! * kern[i + r]!; }
    tmp[y * width + x] = acc;
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let acc = 0;
    for (let i = -r; i <= r; i++) { const yy = y + i; if (yy >= 0 && yy < height) acc += tmp[yy * width + x]! * kern[i + r]!; }
    out[y * width + x] = acc;
  }
  return out;
}

/** RGBA bytes for the combined layer, flipped so row 0 is the NORTH edge. The display copy is blurred
 *  (`blurCells` each way) and rescaled so its peak matches the unblurred peak: softer edges, same height.
 *  Ranking still uses the raw grid. */
export function heatToRGBA(heat: HeatGrid, layer: Float32Array = heat.combined, blurCells = 2): Uint8ClampedArray {
  const { width, height } = heat;
  // a tight blur for the shape plus a wide, faint halo so a blob still reads from 1 km up
  const tight = blur(layer, width, height, blurCells), wide = blur(layer, width, height, blurCells * 3);
  let shown = tight.map((v, i) => 0.75 * v + 0.25 * wide[i]!);
  let rawMax = 0, blurMax = 0;
  for (let i = 0; i < layer.length; i++) { if (layer[i]! > rawMax) rawMax = layer[i]!; if (shown[i]! > blurMax) blurMax = shown[i]!; }
  if (blurMax > 0 && rawMax > 0) { const k = rawMax / blurMax; shown = shown.map((v) => v * k); }
  const out = new Uint8ClampedArray(width * height * 4);
  for (let row = 0; row < height; row++) {
    const src = (height - 1 - row) * width; // grid row 0 is the southernmost
    for (let col = 0; col < width; col++) {
      const [r, g, b, a] = heatColor(shown[src + col]!);
      const o = (row * width + col) * 4;
      out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = a;
    }
  }
  return out;
}

/** The grid's box in local metres: [west, south, east, north]. */
export function heatBounds(heat: HeatGrid): [number, number, number, number] {
  return [heat.originX, heat.originY, heat.originX + heat.width * heat.cellM, heat.originY + heat.height * heat.cellM];
}

/** A CSS colour from the ramp for a pin's ring (`share` in [0, 1]). */
export function rampCss(share: number): string {
  const [r, g, b] = heatColor(Math.max(0.01, share) * TOP * 0.85);
  return `rgb(${r},${g},${b})`;
}
