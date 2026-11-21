// Which area is at a spot: one lookup in the cluster grid the finder keeps in the heat
// (each stamped cell names its cluster's area), so hovering empty ground costs nothing.

import type { Area, AreaResult } from "./05-define-the-contract";

/** The area whose cluster holds the cell under (x, y) in local metres, or null over empty ground. */
export function areaAt(result: AreaResult, x: number, y: number): Area | null {
  const { heat } = result;
  const col = Math.floor((x - heat.originX) / heat.cellM);
  const row = Math.floor((y - heat.originY) / heat.cellM);
  if (col < 0 || row < 0 || col >= heat.width || row >= heat.height) return null;
  const k = heat.cluster[row * heat.width + col]!;
  return k >= 0 ? result.areas[k] ?? null : null;
}
