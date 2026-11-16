// The hotspot finder off the main thread: 50-find-hotspots is pure, so a Web Worker
// (06-answer-in-the-worker.ts) runs it and paints the heat image (10-paint-the-heat) there,
// and hands the grids back by transfer, not by copy. The main thread's side is `HotspotFinder`:
// one worker, started on the first find; a find that has not come back in 5 s, or a worker that
// breaks, rejects what is waiting and drops the worker, and the next find starts a new one
// (the pattern of 30-draw-proposals/30-request-a-route). A caller whose find is rejected runs
// `answer` itself, on the main thread, so the map still gets its hotspots.
import { findHotspots, type HotspotOptions, type HotspotResult, type Submission } from "@find-hotspots/00-find-hotspots";
import { startAWorker } from "@show-the-ground/14-start-a-worker";
import { heatToRGBA } from "./10-paint-the-heat";
import hotspotWorkerUrl from "./06-answer-in-the-worker.ts?worker&url";

/** A find that has not come back by then is given up (they take ~0.1 s at 300 drawings; a worker the OS killed never answers). */
export const FIND_TIMEOUT_MS = 5000;

export interface FindRequest { type: "find"; id: number; rows: Submission[]; options: Partial<HotspotOptions>; image: boolean }
export type FindReply =
  | { type: "found"; id: number; result: HotspotResult | null; rgba?: Uint8ClampedArray; findMs: number; imageMs: number }
  | { type: "error"; id: number; message: string };
export type Found = Extract<FindReply, { type: "found" }>;

/** What the worker does with one request: find the hotspots in `rows` and, when asked, paint the heat image. */
export function answer(req: FindRequest, colourOf: (typeId: string) => string): FindReply {
  try {
    const t0 = performance.now();
    const result = req.rows.length ? findHotspots(req.rows, req.options) : null;
    const t1 = performance.now();
    const rgba = req.image && result ? heatToRGBA(result.heat, colourOf) : undefined;
    return { type: "found", id: req.id, result, ...(rgba ? { rgba } : {}), findMs: t1 - t0, imageMs: performance.now() - t1 };
  } catch (e) {
    return { type: "error", id: req.id, message: String((e as Error)?.message ?? e) };
  }
}

/** The buffers a reply can hand over instead of copying: the heat grid's arrays and the image, each once. */
export function transferablesOf(reply: FindReply): ArrayBuffer[] {
  if (reply.type !== "found") return [];
  const out = new Set<ArrayBuffer>();
  const heat = reply.result?.heat as unknown as Record<string, unknown> | undefined;
  for (const v of Object.values(heat ?? {})) if (ArrayBuffer.isView(v) && v.buffer instanceof ArrayBuffer) out.add(v.buffer);
  if (reply.rgba && reply.rgba.buffer instanceof ArrayBuffer) out.add(reply.rgba.buffer);
  return [...out];
}

/** The real worker (a module worker, bundled by Vite). */
const startWorker = () => startAWorker(hotspotWorkerUrl);

/** The main thread's side: one worker, timed out and restarted as the routing workers are. */
export class HotspotFinder {
  private worker: Worker | null = null;
  private seq = 0;
  private pending = new Map<number, { resolve: (r: Found) => void; reject: (e: Error) => void }>();

  constructor(private readonly makeWorker: () => Worker = startWorker, private readonly timeoutMs = FIND_TIMEOUT_MS) {}

  private start(): Worker {
    const worker = this.makeWorker();
    this.worker = worker;
    worker.onmessage = (ev: MessageEvent) => {
      const m = ev.data as FindReply;
      const p = this.pending.get(m?.id);
      if (!p) return;
      this.pending.delete(m.id);
      if (m.type === "error") p.reject(new Error(m.message));
      else p.resolve(m);
    };
    const broke = (what: string) => () => this.drop(worker, new Error(`The hotspot worker stopped (${what}); the next find starts a new one.`));
    worker.onerror = broke("a script error");
    worker.onmessageerror = broke("an unreadable reply");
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

  /** Find the hotspots in `rows` off the main thread; `image` also paints the heat image there. */
  find(rows: Submission[], options: Partial<HotspotOptions>, { image = false }: { image?: boolean } = {}): Promise<Found> {
    let worker: Worker;
    try { worker = this.worker ?? this.start(); } catch (e) { return Promise.reject(e instanceof Error ? e : new Error(String(e))); }
    const id = ++this.seq;
    return new Promise<Found>((resolve, reject) => {
      const timer = setTimeout(() => {
        // a worker that misses one reply is presumed stuck or dead: start over
        this.drop(worker, new Error(`The hotspots did not come back in ${this.timeoutMs / 1000} s; the next find starts a new worker.`));
      }, this.timeoutMs);
      this.pending.set(id, { resolve: (r) => { clearTimeout(timer); resolve(r); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      try {
        worker.postMessage({ type: "find", id, rows, options, image } satisfies FindRequest);
      } catch (e) {
        // rows that cannot be cloned: this request fails, the worker is fine
        const p = this.pending.get(id);
        this.pending.delete(id);
        p?.reject(e instanceof Error ? e : new Error(String(e)));
      }
    });
  }
}
