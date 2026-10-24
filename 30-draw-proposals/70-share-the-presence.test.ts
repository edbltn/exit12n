import { describe, expect, it } from "vitest";
import { PerspectiveCamera } from "three";
import { GhostTicker, TICK, backoffMs, ghostMessage, socketUrl, viewChanged, viewRectOf, type Placing } from "./70-share-the-presence";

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
  it("sends at most 4 a second, a resting placement every 5 s, and its end at once", () => {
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
    expect(bytes).toBeLessThan(240 * 110); // ≤ 4 a second, each under 110 bytes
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
