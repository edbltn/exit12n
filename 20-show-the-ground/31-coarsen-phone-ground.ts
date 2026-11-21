// Simplify phone terrain after road surfaces have adjusted its drawn positions.
// Copy buffers to a worker so the main thread can finish loading the map in parallel.
import { BufferAttribute } from "three";
import type { TerrainTile } from "./30-shape-the-terrain";
import { coarsenGroundBuffers, type PhoneTileBuffers } from "./31-coarsen-ground-buffers";

export const PHONE_GROUND_ERROR_M = 0.05;
export async function coarsenPhoneGroundOffThread(tiles: readonly TerrainTile[]) {
  const buffers: PhoneTileBuffers[] = tiles.map((t) => ({ nc: t.nc, nr: t.nr, gridVertices: t.gridVertices,
    positions: (t.mesh.geometry.getAttribute("position").array as Float32Array).slice(),
    indices: Object.fromEntries(Object.entries(t.indexFor).map(([s, index]) => [s, (index.array as Uint16Array).slice()])),
  }));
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
    for (const [key, values] of Object.entries(data.indices)) {
      const stride = Number(key), index = new BufferAttribute(values, 1);
      t.indexFor[stride] = index;
      if (t.stride === stride) t.mesh.geometry.setIndex(index);
    }
  });
  return result.stats;
}
