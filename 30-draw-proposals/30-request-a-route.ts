// Main-thread client for the routing workers: lat/lon in, draped lat/lon/z out.
// Each leg is routed on the finest grid that holds both its ends: the 1 m inner grid
// around the easement, else the 2 m neighbourhood grid. One worker per grid, started
// on its first leg.
import { startAWorker } from "@show-the-ground/14-start-a-worker";
import type { GroundGrid } from "@show-the-ground/20-load-the-ground";
import routeWorkerUrl from "./20-route-in-a-worker.ts?worker&url";
import type { Cell } from "./10-route-over-the-surface";

export interface LatLonZ { lat: number; lon: number; z: number }
export interface Leg { points: LatLonZ[]; lengthM: number; ms: number }
interface LatLon { lat: number; lon: number }

/** A route that has not come back by then is given up (they take well under 0.1 s; a worker the OS killed never answers). */
export const ROUTE_TIMEOUT_MS = 5000;

/** One worker for one grid. A route that times out, or a worker that errors, rejects what is waiting and drops the
 *  worker; the next route starts a fresh one with the same grid. */
class GridWorker {
  private worker: Worker | null = null;
  private ready: Promise<void> = Promise.resolve();
  private seq = 0;
  private pending = new Map<number, { resolve: (l: Leg) => void; reject: (e: Error) => void }>();

  constructor(readonly grid: GroundGrid) {}

  private start(): Worker {
    const worker = startAWorker(routeWorkerUrl);
    this.worker = worker;
    let failReady: (e: Error) => void = () => {};
    this.ready = new Promise((resolve, reject) => {
      failReady = reject;
      const onReady = (ev: MessageEvent) => { if (ev.data?.type === "ready") { worker.removeEventListener("message", onReady); resolve(); } };
      worker.addEventListener("message", onReady);
    });
    this.ready.catch(() => {}); // a waiting route() hears it; nobody waiting is fine
    worker.addEventListener("message", (ev: MessageEvent) => {
      const m = ev.data;
      const p = this.pending.get(m?.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (m.type === "error") { p.reject(new Error(m.message)); return; }
      const points: LatLonZ[] = m.points.map(([c, r, z]: [number, number, number]) => ({ ...this.grid.latLonOfCell(c, r), z }));
      p.resolve({ points, lengthM: m.lengthM, ms: m.ms });
    });
    const broke = (what: string) => () => {
      const e = new Error(`The routing worker stopped (${what}); the next route starts a new one.`);
      failReady(e);
      this.drop(worker, e);
    };
    worker.onerror = broke("a script error");
    worker.onmessageerror = broke("an unreadable reply");
    const { meta, heights } = this.grid;
    worker.postMessage({ type: "init", width: meta.width, height: meta.height, cellEastM: meta.cellEastM, cellNorthM: meta.cellNorthM, heights });
    return worker;
  }

  /** Stop this worker (if it is still the current one) and reject everything waiting on it. */
  private drop(worker: Worker, e: Error): void {
    if (this.worker !== worker) return;
    this.worker = null;
    try { worker.terminate(); } catch { /* already gone */ }
    const waiting = [...this.pending.values()];
    this.pending.clear();
    for (const p of waiting) p.reject(e);
  }

  route(from: LatLon, to: LatLon): Promise<Leg> {
    const worker = this.worker ?? this.start();
    const ready = this.ready;
    const id = ++this.seq;
    const { width, height } = this.grid.meta;
    const toCell = (p: LatLon): Cell => {
      const [c, r] = this.grid.cellOf(p.lat, p.lon);
      return [Math.min(width - 1, Math.max(0, Math.round(c))), Math.min(height - 1, Math.max(0, Math.round(r)))];
    };
    return new Promise<Leg>((resolve, reject) => {
      const timer = setTimeout(() => {
        // a worker that misses one reply is presumed stuck or dead: start over
        this.drop(worker, new Error(`The route did not come back in ${ROUTE_TIMEOUT_MS / 1000} s; the next try starts a new routing worker.`));
      }, ROUTE_TIMEOUT_MS);
      const done = { resolve: (l: Leg) => { clearTimeout(timer); resolve(l); }, reject: (e: Error) => { clearTimeout(timer); reject(e); } };
      this.pending.set(id, done);
      ready.then(
        () => { if (this.pending.has(id)) worker.postMessage({ type: "route", id, from: toCell(from), to: toCell(to) }); },
        (e: Error) => { if (this.pending.delete(id)) done.reject(e); },
      );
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
