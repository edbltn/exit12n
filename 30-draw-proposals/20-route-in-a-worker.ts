// Web Worker: holds a copy of the height field and answers routing requests
// off the main thread. Protocol in 30-request-a-route.ts.
import { densify, shortestSurfacePath, shortestSurfacePathAnyway, type Cell, type HeightField } from "./10-route-over-the-surface";

let field: HeightField | null = null;

self.onmessage = (ev: MessageEvent) => {
  const msg = ev.data;
  if (msg.type === "init") {
    field = { width: msg.width, height: msg.height, cellEastM: msg.cellEastM, cellNorthM: msg.cellNorthM, heights: new Float32Array(msg.heights) };
    (self as unknown as Worker).postMessage({ type: "ready" });
    return;
  }
  if (msg.type === "route") {
    if (!field) { (self as unknown as Worker).postMessage({ type: "error", id: msg.id, message: "The routing worker got a route before its ground (not initialised)." }); return; }
    const t0 = performance.now();
    try {
      const path = (msg.anyway ? shortestSurfacePathAnyway : shortestSurfacePath)(field, msg.from as Cell, msg.to as Cell, msg.domain);
      const dense = densify(field, path.cells);
      // Return fractional cell coordinates + height; the main thread maps them to lat/lon.
      const points = dense.map(([x, y, z]) => [x / field!.cellEastM, y / field!.cellNorthM, z]);
      (self as unknown as Worker).postMessage({ type: "path", id: msg.id, points, lengthM: path.lengthM, ms: performance.now() - t0 });
    } catch (e) {
      (self as unknown as Worker).postMessage({ type: "error", id: msg.id, message: String((e as Error)?.message ?? e) });
    }
  }
};
