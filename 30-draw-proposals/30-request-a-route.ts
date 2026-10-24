// Main-thread client for the routing workers: lat/lon in, draped lat/lon/z out.
// Each leg is routed on the finest grid that holds both its ends: the 1 m inner grid
// around the easement, else the 2 m neighbourhood grid. One worker per grid, started
// on its first leg.
import type { GroundGrid } from "@show-the-ground/20-load-the-ground";
import type { Cell } from "./10-route-over-the-surface";

export interface LatLonZ { lat: number; lon: number; z: number }
export interface Leg { points: LatLonZ[]; lengthM: number; ms: number }
interface LatLon { lat: number; lon: number }

class GridWorker {
  private worker: Worker;
  private ready: Promise<void>;
  private seq = 0;
  private pending = new Map<number, { resolve: (l: Leg) => void; reject: (e: Error) => void }>();

  constructor(readonly grid: GroundGrid) {
    this.worker = new Worker(new URL("./20-route-in-a-worker.ts", import.meta.url), { type: "module" });
    this.ready = new Promise((resolve) => {
      const onReady = (ev: MessageEvent) => { if (ev.data?.type === "ready") { this.worker.removeEventListener("message", onReady); resolve(); } };
      this.worker.addEventListener("message", onReady);
    });
    this.worker.addEventListener("message", (ev: MessageEvent) => {
      const m = ev.data;
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (m.type === "error") { p.reject(new Error(m.message)); return; }
      const points: LatLonZ[] = m.points.map(([c, r, z]: [number, number, number]) => ({ ...this.grid.latLonOfCell(c, r), z }));
      p.resolve({ points, lengthM: m.lengthM, ms: m.ms });
    });
    const { meta, heights } = grid;
    this.worker.postMessage({ type: "init", width: meta.width, height: meta.height, cellEastM: meta.cellEastM, cellNorthM: meta.cellNorthM, heights });
  }

  async route(from: LatLon, to: LatLon): Promise<Leg> {
    await this.ready;
    const id = ++this.seq;
    const { width, height } = this.grid.meta;
    const toCell = (p: LatLon): Cell => {
      const [c, r] = this.grid.cellOf(p.lat, p.lon);
      return [Math.min(width - 1, Math.max(0, Math.round(c))), Math.min(height - 1, Math.max(0, Math.round(r)))];
    };
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ type: "route", id, from: toCell(from), to: toCell(to) });
    });
  }
}

export class SurfaceRouter {
  private workers = new Map<GroundGrid, GridWorker>();
  /** grids: finest first. */
  constructor(private grids: GroundGrid[]) {
    if (!grids.length) throw new Error("no grid to route on");
  }

  /** The finest grid holding both ends (the coarsest when none does; ends clamp to its edge). */
  gridFor(from: LatLon, to: LatLon): GroundGrid {
    return this.grids.find((g) => g.contains(from.lat, from.lon) && g.contains(to.lat, to.lon)) ?? this.grids[this.grids.length - 1]!;
  }

  /** A leg draped every cell or so (~1 m on the inner grid, ~2 m on the neighbourhood's). */
  route(from: LatLon, to: LatLon): Promise<Leg> {
    const grid = this.gridFor(from, to);
    let w = this.workers.get(grid);
    if (!w) { w = new GridWorker(grid); this.workers.set(grid, w); }
    return w.route(from, to);
  }
}
