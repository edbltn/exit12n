// Turn a HeatGrid into RGBA pixels (north row first) for the ground overlay. The heat is the
// colour of the placed objects: each cell takes the colour of its dominant proposal (the one
// with the most votes among those covering it, 50-find-hotspots' `dominant`), and its
// opacity grows with that proposal's votes against the most voted one on the map: a single
// vote is all but transparent, two votes faint, and the top of the range about 0.6. A wider
// drawing laid over a narrower one of its type paints fainter (50-find-hotspots' width fade),
// and every edge is feathered over about a cell so the magnified texture fades, not steps.
import type { HeatGrid } from "@find-hotspots/00-find-hotspots";

/** Opacity of a lone vote, and of the most voted proposal on the map. */
const MIN_ALPHA = 0.06, MAX_ALPHA = 0.6;
/** Above 1 the curve starts soft: a few votes stay faint until they near the top. */
const CURVE = 1.3;

/** Opacity for a proposal with `votes` when the most voted has `maxVotes`: 0.06 at one vote, a soft log curve to 0.6 at the max. */
export function alphaFor(votes: number, maxVotes: number): number {
  if (votes <= 0) return 0;
  if (votes < 1) return MIN_ALPHA * votes; // ramping in (pulseIn)
  if (maxVotes <= 1) return MIN_ALPHA;
  const t = Math.min(1, Math.log(votes) / Math.log(maxVotes));
  return MIN_ALPHA + (MAX_ALPHA - MIN_ALPHA) * Math.pow(t, CURVE);
}

/** "#rrggbb" → [r, g, b]. */
export function rgbOf(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1, 7), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** RGBA bytes, flipped so row 0 is the NORTH edge: each cell its dominant proposal's type colour at the vote-scaled
 *  opacity, times the width fade there (a wider overlapping drawing of the same type paints fainter); then, unless
 *  `feather` is false, every edge softened over about a cell (a 3 × 3 tent on the premultiplied colour) so the
 *  colour fades instead of stepping when the texture is magnified. */
export function heatToRGBA(heat: HeatGrid, colourOf: (typeId: string) => string, opts: { feather?: boolean } = {}): Uint8ClampedArray {
  const { width, height } = heat;
  const rgb = heat.typeIds.map((t) => rgbOf(colourOf(t)));
  const n = width * height;
  // premultiplied colour and alpha, north row first
  const pre = new Float32Array(n * 4);
  for (let row = 0; row < height; row++) {
    const src = (height - 1 - row) * width; // grid row 0 is the southernmost
    for (let col = 0; col < width; col++) {
      const d = heat.dominant[src + col]!;
      if (d < 0) continue;
      const [r, g, b] = rgb[d]!;
      const a = alphaFor(heat.dominantVotes[src + col]!, heat.maxVotes) * (heat.dominantFade?.[src + col] ?? 1);
      const o = (row * width + col) * 4;
      pre[o] = r * a; pre[o + 1] = g * a; pre[o + 2] = b * a; pre[o + 3] = a;
    }
  }
  const soft = pre; // feathered in place below, through one scratch buffer
  if (opts.feather !== false) { const tmp = new Float32Array(pre.length); tent(pre, tmp, width, height, 1, 0); tent(tmp, pre, width, height, 0, 1); }
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    const o = i * 4, a = soft[o + 3]!;
    if (a <= 1 / 512) continue;
    out[o] = Math.round(soft[o]! / a); out[o + 1] = Math.round(soft[o + 1]! / a); out[o + 2] = Math.round(soft[o + 2]! / a);
    out[o + 3] = Math.round(255 * a);
  }
  return out;
}

/** One pass of the [1 2 1] / 4 tent along (dx, dy) over RGBA floats, from `src` into `out` (every texel written); the edges clamp. */
function tent(src: Float32Array, out: Float32Array, width: number, height: number, dx: number, dy: number): void {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const p = (Math.max(0, Math.min(height - 1, y - dy)) * width + Math.max(0, Math.min(width - 1, x - dx))) * 4;
      const q = (Math.max(0, Math.min(height - 1, y + dy)) * width + Math.max(0, Math.min(width - 1, x + dx))) * 4;
      if (src[i + 3] === 0 && src[p + 3] === 0 && src[q + 3] === 0) { out[i] = out[i + 1] = out[i + 2] = out[i + 3] = 0; continue; }
      for (let c = 0; c < 4; c++) out[i + c] = 0.25 * src[p + c]! + 0.5 * src[i + c]! + 0.25 * src[q + c]!;
    }
  }
}

/** How far a placement's fade has come at `now`, in [0, 1], linearly from `start` over `ms`. The painter draws the heat
 *  before the placement at 1 − this and the heat after it at this, added (so the blend is exact on the premultiplied
 *  colour): the new drawing's colour rises from nothing while everything else stays as it was. */
export function fadeIn(now: number, start: number, ms: number): number {
  if (ms <= 0) return 1;
  return Math.min(1, Math.max(0, (now - start) / ms));
}

/** The grid's box in local metres: [west, south, east, north]. */
export function heatBounds(heat: HeatGrid): [number, number, number, number] {
  return [heat.originX, heat.originY, heat.originX + heat.width * heat.cellM, heat.originY + heat.height * heat.cellM];
}
