// Simplify phone terrain after road surfaces have adjusted its drawn positions.
// Copy buffers to a worker so the main thread can finish loading the map in parallel.
import { BufferAttribute } from "three";
import type { TerrainTile } from "./30-shape-the-terrain";
import { coarsenGroundBuffers, type PhoneTileBuffers } from "./31-coarsen-ground-buffers";

export const PHONE_GROUND_ERROR_M = 0.05;
/** A tile's buffers as the coarsening reads them: in lattice order (row · nc + column, then the skirt). A tile that keeps
 *  only its drawn vertices (30's `slot`) is spread back over its lattice for it; the vertices it left out are never read. */
function latticeBuffers(t: TerrainTile): PhoneTileBuffers {
  const pos = t.mesh.geometry.getAttribute("position").array as Int16Array;
  const indices = Object.fromEntries(Object.entries(t.indexFor).map(([s, index]) => [s, (index.array as Uint16Array).slice()]));
  if (!t.slot) return { nc: t.nc, nr: t.nr, gridVertices: t.gridVertices, positions: pos.slice(), indices, heightStep: t.heightStep };
  const slot = t.slot, lattice = new Uint16Array(pos.length / 3), positions = new Int16Array(3 * slot.length);
  for (let i = 0; i < slot.length; i++) { const j = slot[i]!; if (j < 0) continue; lattice[j] = i; positions.set(pos.subarray(3 * j, 3 * j + 3), 3 * i); }
  for (const a of Object.values(indices)) for (let q = 0; q < a.length; q++) a[q] = lattice[a[q]!]!;
  return { nc: t.nc, nr: t.nr, gridVertices: t.nc * t.nr, positions, indices, heightStep: t.heightStep };
}

export async function coarsenPhoneGroundOffThread(tiles: readonly TerrainTile[]) {
  const buffers: PhoneTileBuffers[] = tiles.map(latticeBuffers);
  const runHere = () => coarsenGroundBuffers(buffers);
  const result = typeof Worker === "undefined" ? runHere() : await new Promise<ReturnType<typeof coarsenGroundBuffers>>((resolve) => {
    const source = `const coarsen = (${coarsenGroundBuffers.toString()}); onmessage = (e) => { const result = coarsen(e.data); postMessage(result, result.tiles.flatMap(t => [t.positions.buffer, ...Object.values(t.indices).map(a => a.buffer)])); };`;
    const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
    let worker: Worker;
    try { worker = new Worker(url); }
    catch { URL.revokeObjectURL(url); resolve(runHere()); return; }
    const finish = () => { worker.terminate(); URL.revokeObjectURL(url); };
    worker.onmessage = (e: MessageEvent<ReturnType<typeof coarsenGroundBuffers>>) => { finish(); resolve(e.data); };
    // Keep a safe local fallback if a browser refuses a worker. Buffers are copied, not transferred,
    // so they remain available for that fallback; only the resulting indices are transferred back.
    worker.onerror = () => { finish(); resolve(runHere()); };
    worker.postMessage(buffers);
  });
  result.tiles.forEach((data, i) => {
    const t = tiles[i]!;
    for (const [key, lattice] of Object.entries(data.indices)) {
      let values = lattice;
      if (t.slot) {
        // back to the kept vertices; every vertex a coarse face uses was drawn before, so it is kept (else the stride stays as it was)
        values = new Uint16Array(lattice.length);
        let lost = false;
        for (let q = 0; q < lattice.length; q++) { const j = t.slot[lattice[q]!]!; if (j < 0) { lost = true; break; } values[q] = j; }
        if (lost) continue;
      }
      const stride = Number(key), index = new BufferAttribute(values, 1);
      t.indexFor[stride] = index;
      if (t.stride === stride) t.mesh.geometry.setIndex(index);
    }
  });
  return result.stats;
}
