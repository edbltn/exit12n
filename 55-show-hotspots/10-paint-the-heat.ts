// Turn a HeatGrid into RGBA pixels (north row first) for the ground overlay. The heat is the
// colour of the placed objects: each cell takes the colour of its dominant proposal (the one
// with the most votes among those covering it, 50-find-hotspots' `dominant`), and its
// opacity grows with that proposal's votes against the most voted one on the map: a single
// vote is all but transparent, two votes faint, and the top of the range about 0.6.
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

/** RGBA bytes, flipped so row 0 is the NORTH edge: each cell its dominant proposal's type colour at the vote-scaled opacity. */
export function heatToRGBA(heat: HeatGrid, colourOf: (typeId: string) => string): Uint8ClampedArray {
  const { width, height } = heat;
  const rgb = heat.typeIds.map((t) => rgbOf(colourOf(t)));
  const out = new Uint8ClampedArray(width * height * 4);
  for (let row = 0; row < height; row++) {
    const src = (height - 1 - row) * width; // grid row 0 is the southernmost
    for (let col = 0; col < width; col++) {
      const d = heat.dominant[src + col]!;
      if (d < 0) continue;
      const [r, g, b] = rgb[d]!;
      const o = (row * width + col) * 4;
      out[o] = r; out[o + 1] = g; out[o + 2] = b;
      out[o + 3] = Math.round(255 * alphaFor(heat.dominantVotes[src + col]!, heat.maxVotes));
    }
  }
  return out;
}

/** The grid's box in local metres: [west, south, east, north]. */
export function heatBounds(heat: HeatGrid): [number, number, number, number] {
  return [heat.originX, heat.originY, heat.originX + heat.width * heat.cellM, heat.originY + heat.height * heat.cellM];
}
