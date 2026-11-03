import { describe, expect, it } from "vitest";
import { PerspectiveCamera } from "three";
import { GhostTicker, TICK, backoffMs, ghostMessage, socketUrl, viewChanged, viewRectOf, type Placing } from "./70-share-the-presence";
import { LOOK } from "./75-show-the-ghosts";

describe("the socket's address", () => {
  it("follows the API: /api under the page in dev, the API's own host in a build", () => {
    expect(socketUrl("/api", "http://localhost:5173/?view=ramp", "Anonymous Capybara")).toBe("ws://localhost:5173/api/live?name=Anonymous+Capybara");
    expect(socketUrl("/exit12n/api/", "https://sphericalharmonics.org/exit12n/", "Maya")).toBe("wss://sphericalharmonics.org/exit12n/api/live?name=Maya");
    expect(socketUrl("https://exit12n-api-xyz.a.run.app/api", "https://sphericalharmonics.org/exit12n/", "Bo")).toBe("wss://exit12n-api-xyz.a.run.app/api/live?name=Bo");
  });
});

describe("interest management: what the page sees", () => {
  it("bounds the ground under a camera looking straight down, plus a margin", () => {
    const cam = new PerspectiveCamera(60, 1, 1, 10_000);
    cam.position.set(100, 210, -50); // over local (100, 50), 200 m above the plane at 10 m
    cam.lookAt(100, 10, -50.0001);
    const r = viewRectOf(cam, 10, 5000);
    const half = 200 * Math.tan(Math.PI / 6); // 115 m
    const m = Math.max(40, 0.25 * 2 * half);
    expect(r.minX).toBeCloseTo(100 - half - m, -1);
    expect(r.maxX).toBeCloseTo(100 + half + m, -1);
    expect(r.minY).toBeCloseTo(50 - half - m, -1);
    expect(r.maxY).toBeCloseTo(50 + half + m, -1);
  });
  it("stops rays over the horizon at the reach", () => {
    const cam = new PerspectiveCamera(60, 2, 1, 10_000);
    cam.position.set(0, 30, 0);
    cam.lookAt(0, 30, -100); // level: the upper corners never meet the ground
    const r = viewRectOf(cam, 0, 800);
    expect(r.maxY).toBeLessThanOrEqual(800 + 0.25 * 1700 + 1);
    expect(r.maxY).toBeGreaterThan(500);
  });
  it("sends a new view only when it moved enough", () => {
    const a = { minX: 0, minY: 0, maxX: 400, maxY: 400 };
    expect(viewChanged(null, a)).toBe(true);
    expect(viewChanged(a, { ...a, minX: 10 })).toBe(false); // under 5 % of 400 m
    expect(viewChanged(a, { ...a, minX: 30 })).toBe(true);
  });
});

const bench: Placing = { typeId: "add-bench", x: 12.345, y: -7.81, rotationDeg: -30, shape: "square", widthM: 3 };

describe("the placement's tick", () => {
  it("carries a small rounded delta with the proposal's name", () => {
    const m = ghostMessage(bench);
    expect(m).toEqual({ t: "ghost", x: 12.3, y: -7.8, typeId: "add-bench", label: "Add bench", turn: 330, shape: "square", r: 1.5 });
    expect(JSON.stringify(m).length).toBeLessThan(110);
    expect(ghostMessage({ ...bench, typeId: "create-your-own", label: "Reading garden" }).label).toBe("Reading garden");
  });
  it("sends at most 2 a second, a resting placement every 5 s, and its end at once", () => {
    expect(TICK.ghostMs).toBe(500); // halved on 2026-11-03: the fan-out is 2·N·(N−1) a second, not 4
    expect(LOOK.glideMs).toBe(TICK.ghostMs); // a ghost glides from one tick to the next, never stands between them
    const t = new GhostTicker();
    expect(t.due(0)).toBeNull();
    t.set(bench);
    expect(t.due(0)).toContain('"ghost"');
    t.set({ ...bench, x: 13 });
    expect(t.due(100)).toBeNull(); // within the tick
    expect(t.due(TICK.ghostMs)).toContain('"x":13');
    expect(t.due(TICK.ghostMs * 2)).toBeNull(); // unchanged: nothing
    expect(t.due(TICK.ghostMs + TICK.keepAliveMs)).toContain('"x":13'); // keep-alive
    expect(t.set(null)).toBe(true); // the end goes out at once
    expect(t.due(TICK.ghostMs + TICK.keepAliveMs + 1)).toBe('{"t":"ghost","gone":true}');
    expect(t.active).toBe(false);
    expect(t.due(99_999)).toBeNull();
    // a placement that never went out ends silently
    t.set(bench); t.set(null);
    expect(t.due(100_000)).toBeNull();
  });
  it("counts the bytes of a minute of placing", () => {
    const t = new GhostTicker();
    let bytes = 0;
    for (let ms = 0; ms < 60_000; ms += 16) { t.set({ ...bench, x: ms / 100 }); bytes += t.due(ms)?.length ?? 0; }
    expect(bytes).toBeLessThan(120 * 110); // ≤ 2 a second, each under 110 bytes
  });
});

describe("reconnecting", () => {
  it("waits 1, 2, 4 … up to 30 s, give or take a fifth", () => {
    expect(backoffMs(0, () => 0.5)).toBe(1000);
    expect(backoffMs(3, () => 0.5)).toBe(8000);
    expect(backoffMs(10, () => 1)).toBeCloseTo(36_000);
    expect(backoffMs(10, () => 0)).toBeCloseTo(24_000);
  });
});

// ── the channel on a fake socket: the poll while degraded, the resync, live and offline (audit A-14, F-12) ──
import { afterEach, beforeEach, vi } from "vitest";
import { Scene } from "three";
import { POLL, refreshDelayMs, sharePresence, type SocketLike } from "./70-share-the-presence";
import type { LiveState } from "@show-the-ground/70-lay-out-the-chrome";

class FakeSocket implements SocketLike {
  readyState = 0;
  sent: string[] = [];
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  send(text: string): void { this.sent.push(text); }
  close(): void { if (this.readyState === 3) return; this.readyState = 3; this.onclose?.({} as CloseEvent); }
  open(): void { this.readyState = 1; this.onopen?.({} as Event); }
  hear(m: object): void { this.onmessage?.({ data: JSON.stringify(m) } as MessageEvent); }
  /** The far end went away: the browser fires close. */
  drop(): void { this.readyState = 3; this.onclose?.({} as CloseEvent); }
}

function channelOnAFakeSocket(random?: () => number) {
  const sockets: FakeSocket[] = [];
  const camera = new PerspectiveCamera(60, 1, 1, 10_000);
  camera.position.set(0, 200, 0); camera.lookAt(0, 0, -0.001);
  const ground = {
    scene: new Scene(), camera, canvas: { clientHeight: 800 } as HTMLCanvasElement, requestRender: () => {}, surfaceHeightAt: () => 10,
    rig: { pose: { x: 0, y: 0, distance: 200 }, focusZ: 10 }, onFrame: () => () => {},
    controls: { setLive: vi.fn<(state: LiveState) => void>() },
  };
  const app = { report: (e: unknown) => { throw e; }, on: () => () => {} };
  const setPollMs = vi.fn<(ms: number) => void>(), refresh = vi.fn(async () => {});
  const presence = sharePresence(app as never, ground as never, { submissions: () => [], setPollMs, refresh }, {
    name: "Maya", url: "ws://test/api/live", open: () => { const s = new FakeSocket(); sockets.push(s); return s; }, random,
  });
  return { presence, sockets, setPollMs, refresh, stats: presence.stats, setLive: ground.controls.setLive };
}

describe("the channel, on a fake socket", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("polls faster while the room says it is degraded, and re-reads once on its resync", async () => {
    const { presence, sockets, setPollMs, refresh, setLive } = channelOnAFakeSocket();
    const ws = sockets[0]!;
    ws.open();
    expect(setPollMs).toHaveBeenLastCalledWith(POLL.open);
    await vi.advanceTimersByTimeAsync(TICK.refreshDebounceMs + TICK.refreshJitterMs + 1);
    expect(refresh).toHaveBeenCalledTimes(1); // whatever happened while it was closed
    ws.hear({ t: "ping", degraded: true });
    expect(setPollMs).toHaveBeenLastCalledWith(POLL.degraded);
    expect(presence.stats.degraded).toBe(true);
    ws.hear({ t: "ping", degraded: true });
    expect(setPollMs).toHaveBeenCalledTimes(2); // said once, not on every ping
    expect(setLive.mock.calls.map(([s]) => s)).toEqual(["live", "degraded"]); // the toolbar's dot follows
    ws.hear({ t: "resync" });
    expect(setPollMs).toHaveBeenLastCalledWith(POLL.open);
    expect(presence.stats.degraded).toBe(false);
    expect(setLive).toHaveBeenLastCalledWith("live");
    await vi.advanceTimersByTimeAsync(TICK.refreshDebounceMs + TICK.refreshJitterMs + 1);
    expect(refresh).toHaveBeenCalledTimes(2);
    ws.hear({ t: "ping" });
    await vi.advanceTimersByTimeAsync(TICK.refreshDebounceMs + TICK.refreshJitterMs + 1);
    expect(refresh).toHaveBeenCalledTimes(2); // a plain ping re-reads nothing
    presence.close();
  });

  it("says live or offline as the socket closes and reopens, clearing the ghosts in between", async () => {
    const { presence, sockets, setPollMs, stats, setLive } = channelOnAFakeSocket();
    const ws = sockets[0]!;
    expect(stats.connected).toBe(false);
    ws.open();
    expect(stats.connected).toBe(true);
    ws.hear({ t: "ghost", who: "p1", name: "Peer", typeId: "add-tree", label: "Add tree", x: 0, y: 0, turn: 0, shape: "circle", r: 2.5 });
    expect(stats.ghosts).toBe(1);
    ws.drop();
    expect(stats.connected).toBe(false);
    expect(stats.ghosts).toBe(0);
    expect(setPollMs).toHaveBeenLastCalledWith(POLL.closed);
    expect(setLive.mock.calls.map(([s]) => s)).toEqual(["live", "offline"]); // the toolbar's dot says so
    await vi.advanceTimersByTimeAsync(3000); // a socket that did not last reconnects after 2 s ±20 %
    expect(sockets).toHaveLength(2);
    sockets[1]!.open();
    expect(stats.connected).toBe(true);
    expect(setPollMs).toHaveBeenLastCalledWith(POLL.open);
    expect(setLive).toHaveBeenLastCalledWith("live");
    presence.close();
    expect(stats.connected).toBe(false);
    expect(setLive).toHaveBeenLastCalledWith("offline");
  });
});

// ── load relief (2026-11-03): at 100 pages every event made every page re-read the list 100 ms later ──
describe("the re-read after the room's events", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("waits 2 s plus up to 1 s of jitter, chosen once per page", () => {
    expect(TICK.refreshDebounceMs).toBe(2000);
    expect(TICK.refreshJitterMs).toBe(1000);
    expect(refreshDelayMs(() => 0)).toBe(2000);
    expect(refreshDelayMs(() => 0.5)).toBe(2500);
    expect(refreshDelayMs(() => 0.999)).toBeLessThan(3000);
  });

  it("plays a placement's effect at once and re-reads once for a burst of events, after this page's delay", async () => {
    let draws = 0;
    const { presence, sockets, refresh, stats } = channelOnAFakeSocket(() => { draws++; return 0.25; }); // this page: 2,250 ms
    const ws = sockets[0]!;
    ws.open();
    await vi.advanceTimersByTimeAsync(2250);
    refresh.mockClear();
    ws.hear({ t: "placed", id: "p-000001", kind: "point", typeId: "add-bench", color: "#8a6d3b", x: 10, y: 20, name: "Bo" });
    expect(stats.effects).toBe(1); // the effect does not wait for the re-read
    expect(stats.effectId).toBe("p-000001");
    await vi.advanceTimersByTimeAsync(500);
    ws.hear({ t: "changed", kind: "vote", id: "p-000001" });
    ws.hear({ t: "changed", kind: "submission", id: "s-000002" });
    ws.hear({ t: "placed", id: "p-000003", kind: "point", typeId: "add-tree", color: "#6f9b2c", x: 0, y: 0, name: null });
    expect(stats.effects).toBe(2);
    await vi.advanceTimersByTimeAsync(2250 - 500 - 1);
    expect(refresh).not.toHaveBeenCalled(); // inside the delay of the first event
    await vi.advanceTimersByTimeAsync(1);
    expect(refresh).toHaveBeenCalledTimes(1); // one re-read covers all four
    ws.hear({ t: "changed", kind: "vote", id: "p-000003" });
    await vi.advanceTimersByTimeAsync(2250);
    expect(refresh).toHaveBeenCalledTimes(2); // the next event, the same delay
    expect(draws).toBe(1); // the jitter was drawn once for the page
    presence.close();
  });
});
