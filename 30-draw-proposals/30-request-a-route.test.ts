import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GroundGrid, type GroundMeta } from "@show-the-ground/20-load-the-ground";
import { ROUTE_TIMEOUT_MS, SurfaceRouter } from "./30-request-a-route";

function grid(bbox: [number, number, number, number], cells: number): GroundGrid {
  const meta: GroundMeta = {
    bbox, width: cells, height: cells, cellLatDeg: (bbox[3] - bbox[1]) / cells, cellLonDeg: (bbox[2] - bbox[0]) / cells,
    cellNorthM: 1, cellEastM: 1, origin: { lat: 40.8, lon: -73.96 }, rowOrder: "north-first",
    minHeight: 0, maxHeight: 0, heightsFile: "h", orthoFile: "o", orthoPx: [1, 1],
  };
  return new GroundGrid(meta, new Float32Array(cells * cells));
}

describe("SurfaceRouter.gridFor", () => {
  const inner = grid([-73.97, 40.79, -73.95, 40.81], 4);
  const middle = grid([-73.99, 40.77, -73.93, 40.83], 4);
  const router = new SurfaceRouter([inner, middle]);
  it("routes on the finest grid that holds both ends", () => {
    expect(router.gridFor({ lat: 40.80, lon: -73.96 }, { lat: 40.805, lon: -73.955 })).toBe(inner);
  });
  it("moves to the coarser grid when one end leaves the finer one", () => {
    expect(router.gridFor({ lat: 40.80, lon: -73.96 }, { lat: 40.78, lon: -73.98 })).toBe(middle);
    expect(router.gridFor({ lat: 40.70, lon: -73.96 }, { lat: 40.80, lon: -73.96 })).toBe(middle); // nowhere: the coarsest, clamped
  });
});

// A stand-in Worker: records what it was sent; `reply` decides what (if anything) comes back.
type Reply = (msg: { type: string; id?: number }, w: FakeWorker) => void;
class FakeWorker {
  static made: FakeWorker[] = [];
  static reply: Reply = () => {};
  onerror: ((ev: Event) => void) | null = null;
  onmessageerror: ((ev: MessageEvent) => void) | null = null;
  terminated = false;
  private listeners: ((ev: MessageEvent) => void)[] = [];
  constructor() { FakeWorker.made.push(this); }
  addEventListener(_t: string, f: (ev: MessageEvent) => void) { this.listeners.push(f); }
  removeEventListener(_t: string, f: (ev: MessageEvent) => void) { this.listeners = this.listeners.filter((g) => g !== f); }
  postMessage(msg: { type: string; id?: number }) { queueMicrotask(() => FakeWorker.reply(msg, this)); }
  send(data: unknown) { for (const f of [...this.listeners]) f({ data } as MessageEvent); }
  terminate() { this.terminated = true; }
}
const answers: Reply = (msg, w) => {
  if (msg.type === "init") w.send({ type: "ready" });
  if (msg.type === "route") w.send({ type: "path", id: msg.id, points: [[0, 0, 1], [1, 1, 2]], lengthM: 1.4, ms: 1 });
};

describe("SurfaceRouter when a worker never answers or breaks", () => {
  const inner = grid([-73.97, 40.79, -73.95, 40.81], 4);
  const a = { lat: 40.80, lon: -73.96 }, b = { lat: 40.805, lon: -73.955 };
  beforeEach(() => { FakeWorker.made = []; FakeWorker.reply = answers; vi.stubGlobal("Worker", FakeWorker); vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("routes through the worker when it answers", async () => {
    const leg = await new SurfaceRouter([inner]).route(a, b);
    expect(leg.points).toHaveLength(2);
    expect(leg.lengthM).toBe(1.4);
  });

  it("preserves terrain routing when no shared supporting feature is identified", async () => {
    const sent: unknown[] = [];
    FakeWorker.reply = (msg, w) => { if (msg.type === "route") sent.push(msg); answers(msg, w); };
    const router = new SurfaceRouter([inner], { features: [], board: [], forbidden: [[[[0,0],[100,0],[100,100],[0,100]]]] });
    await router.route(a, b, 2);
    expect(sent[0]).toMatchObject({ domain: undefined });
  });

  it("asks the worker to lay a leg anyway when told to, and goes on without a support it cannot infer", async () => {
    const sent: { domain?: unknown; anyway?: boolean }[] = [];
    FakeWorker.reply = (msg, w) => { if (msg.type === "route") sent.push(msg as never); answers(msg, w); };
    const deck = { id: "way:1", points: [[0, 0], [400, 400]] as [number, number][], widthM: 400, raised: true };
    const router = new SurfaceRouter([inner], { features: [deck], board: [], forbidden: [] });
    await expect(router.route(a, b, 2)).rejects.toThrow(/no routable height surface/);
    const leg = await router.route(a, b, 2, true);
    expect(leg.points).toHaveLength(2);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ anyway: true, domain: undefined });
  });

  it("does not ask for anyway on an ordinary route", async () => {
    const sent: { anyway?: boolean }[] = [];
    FakeWorker.reply = (msg, w) => { if (msg.type === "route") sent.push(msg as never); answers(msg, w); };
    await new SurfaceRouter([inner]).route(a, b, 2);
    expect(sent[0]!.anyway).toBeFalsy();
  });

  it("preserves fractional endpoint cells and refuses off-grid ends", async () => {
    const sent: unknown[]=[];
    FakeWorker.reply=(msg,w)=>{if(msg.type==='route')sent.push(msg);answers(msg,w);};
    const router=new SurfaceRouter([inner]);
    await router.route(a,b);
    expect(sent[0]).toMatchObject({from:inner.cellOf(a.lat,a.lon),to:inner.cellOf(b.lat,b.lon)});
    await expect(router.route({...a,lat:41},b)).rejects.toThrow(/outside/);
  });

  it("rejects a route that gets no reply within the timeout, then routes again on a new worker", async () => {
    FakeWorker.reply = (msg, w) => { if (msg.type === "init") w.send({ type: "ready" }); }; // routes swallowed
    const router = new SurfaceRouter([inner]);
    const p = router.route(a, b);
    const seen = expect(p).rejects.toThrow(/did not come back/);
    await vi.advanceTimersByTimeAsync(ROUTE_TIMEOUT_MS + 10);
    await seen;
    expect(FakeWorker.made[0]!.terminated).toBe(true);
    FakeWorker.reply = answers;
    const leg = await router.route(a, b);
    expect(leg.points).toHaveLength(2);
    expect(FakeWorker.made).toHaveLength(2);
  });

  it("rejects when the worker never says it is ready", async () => {
    FakeWorker.reply = () => {};
    const p = new SurfaceRouter([inner]).route(a, b);
    const seen = expect(p).rejects.toThrow(/did not come back/);
    await vi.advanceTimersByTimeAsync(ROUTE_TIMEOUT_MS + 10);
    await seen;
  });

  it("rejects at once when the worker errors, and the next route gets a new worker", async () => {
    FakeWorker.reply = (msg, w) => {
      if (msg.type === "init") w.send({ type: "ready" });
      if (msg.type === "route") w.onerror?.({ message: "boom" } as unknown as Event);
    };
    const router = new SurfaceRouter([inner]);
    await expect(router.route(a, b)).rejects.toThrow(/routing worker stopped/i);
    FakeWorker.reply = answers;
    const leg = await router.route(a, b);
    expect(leg.points).toHaveLength(2);
    expect(FakeWorker.made).toHaveLength(2);
  });

  it("rejects when a reply cannot be read (messageerror)", async () => {
    FakeWorker.reply = (msg, w) => {
      if (msg.type === "init") w.send({ type: "ready" });
      if (msg.type === "route") w.onmessageerror?.({} as MessageEvent);
    };
    await expect(new SurfaceRouter([inner]).route(a, b)).rejects.toThrow(/routing worker stopped/i);
  });

  it("passes on the worker's own error reply (a route before init answers with one)", async () => {
    FakeWorker.reply = (msg, w) => {
      if (msg.type === "init") w.send({ type: "ready" });
      if (msg.type === "route") w.send({ type: "error", id: msg.id, message: "worker not initialised" });
    };
    await expect(new SurfaceRouter([inner]).route(a, b)).rejects.toThrow(/not initialised/);
  });
});
