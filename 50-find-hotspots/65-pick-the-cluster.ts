// Which hotspot is at a spot: one lookup in the cluster grid the finder keeps in the heat
// (each stamped cell names its cluster's hotspot), so hovering empty ground costs nothing.

import type { Hotspot, HotspotResult } from "./05-define-the-contract";

/** The hotspot whose cluster holds the cell under (x, y) in local metres, or null over empty ground. */
export function hotspotAt(result: HotspotResult, x: number, y: number): Hotspot | null {
  const { heat } = result;
  const col = Math.floor((x - heat.originX) / heat.cellM);
  const row = Math.floor((y - heat.originY) / heat.cellM);
  if (col < 0 || row < 0 || col >= heat.width || row >= heat.height) return null;
  const k = heat.cluster[row * heat.width + col]!;
  return k >= 0 ? result.hotspots[k] ?? null : null;
}
