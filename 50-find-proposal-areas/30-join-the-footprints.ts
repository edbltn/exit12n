// Join the stamped cells into patches: a flood fill over covered cells with 8 neighbours,
// so footprints that touch or overlap (even corner to corner) make one patch. A drawing
// belongs to the patch its cells are in (a footprint is connected, so that is one patch).
// The walk starts only from stamped cells, so it costs the stamped cells, not the grid.

import type { Stamps } from "./20-stamp-footprints";

export interface Patches {
  /** Per cell: its patch, or −1 where nothing is stamped. */
  patchOf: Int32Array;
  /** Per item: its patch, or −1 when it stamped no cell (it lies outside the grid). */
  itemPatch: Int32Array;
  count: number;
}

export function joinFootprints(st: Stamps): Patches {
  const { width, height } = st.frame;
  const n = width * height;
  const patchOf = new Int32Array(n).fill(-1);
  const items = st.itemStart.length - 1;
  const itemPatch = new Int32Array(items).fill(-1);
  const stack = new Int32Array(Math.max(16, st.cellOf.length));
  const covered = (i: number) => st.cellStart[i + 1]! > st.cellStart[i]!;
  let count = 0;
  for (let k = 0; k < items; k++) {
    const a = st.itemStart[k]!;
    if (a === st.itemStart[k + 1]) continue;
    const seed = st.cellOf[a]!;
    if (patchOf[seed] === -1) {
      const p = count++;
      let top = 0;
      patchOf[seed] = p;
      stack[top++] = seed;
      while (top > 0) {
        const i = stack[--top]!;
        const row = (i / width) | 0;
        const col = i - row * width;
        for (let dy = -1; dy <= 1; dy++) {
          const r = row + dy;
          if (r < 0 || r >= height) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const c = col + dx;
            if ((dx === 0 && dy === 0) || c < 0 || c >= width) continue;
            const j = r * width + c;
            if (patchOf[j] !== -1 || !covered(j)) continue;
            patchOf[j] = p;
            stack[top++] = j; // each covered cell is pushed once, so the stack never outgrows the stamped cells
          }
        }
      }
    }
    itemPatch[k] = patchOf[seed]!;
  }
  return { patchOf, itemPatch, count };
}
