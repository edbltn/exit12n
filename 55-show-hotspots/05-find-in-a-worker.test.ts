import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Submission } from "@find-hotspots/00-find-hotspots";
import { FIND_TIMEOUT_MS, HotspotFinder, answer, transferablesOf, type FindReply, type FindRequest } from "./05-find-in-a-worker";

const sub = (id: string, x: number, upVoters: number): Submission => ({
  id, kind: "point", typeId: "add-tree", widthM: 4, shape: "square", color: "#000000", coords: [[x, 0, 0]], authorId: `a-${id}`,
  votes: Array.from({ length: upVoters }, (_, i) => ({ voterId: `${id}-v${i}`, dir: 1 as const })), createdAt: 1,
});
const opts = { cellM: 1, bounds: { minX: -8, minY: -8, maxX: 8, maxY: 8 } };
const colourOf = () => "#5a8a1f";

describe("answer: what the worker does with one request (pure)", () => {
  it("finds the hotspots and, when asked, paints the heat image", () => {
    const reply = answer({ type: "find", id: 7, rows: [sub("t", 0, 3), sub("u", 1, 1)], options: opts, image: true }, colourOf);
    expect(reply.type).toBe("found");
    if (reply.type !== "found") return;
    expect(reply.id).toBe(7);
    expect(reply.result?.hotspots.length).toBeGreaterThan(0);
    const { width, height } = reply.result!.heat;
    expect(reply.rgba?.length).toBe(width * height * 4);
    expect(reply.findMs).toBeGreaterThanOrEqual(0);
  });
  it("answers no result for no rows, and no image unless asked", () => {
    const none = answer({ type: "find", id: 1, rows: [], options: opts, image: true }, colourOf);
    expect(none.type === "found" && none.result).toBeNull();
    const plain = answer({ type: "find", id: 2, rows: [sub("t", 0, 1)], options: opts, image: false }, colourOf);
    expect(plain.type === "found" && plain.rgba).toBeUndefined();
  });
  it("hands back the heat's buffers to transfer, each once (no 30 MB copy on the way back)", () => {
    const reply = answer({ type: "find", id: 3, rows: [sub("t", 0, 2)], options: opts, image: true }, colourOf);
    const bufs = transferablesOf(reply);
    expect(bufs.length).toBeGreaterThan(5);
    expect(new Set(bufs).size).toBe(bufs.length);
    if (reply.type === "found") expect(bufs).toContain(reply.rgba!.buffer);
  });
});

// A stand-in Worker: records what it was sent; `reply` decides what (if anything) comes back.
type Reply = (msg: FindRequest, w: FakeWorker) => void;
class FakeWorker {
  static made: FakeWorker[] = [];
  static reply: Reply = () => {};
  onerror: ((ev: Event) => void) | null = null;
  onmessageerror: ((ev: MessageEvent) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  terminated = false;
  sent: FindRequest[] = [];
  constructor() { FakeWorker.made.push(this); }
  postMessage(msg: FindRequest) { this.sent.push(msg); queueMicrotask(() => FakeWorker.reply(msg, this)); }
  send(data: unknown) { this.onmessage?.({ data } as MessageEvent); }
  terminate() { this.terminated = true; }
}
const answers: Reply = (msg, w) => w.send(answer(msg, colourOf));
const makeWorker = () => new FakeWorker() as unknown as Worker;

describe("HotspotFinder: the main thread's side of the worker", () => {
  beforeEach(() => { FakeWorker.made = []; FakeWorker.reply = answers; });
  afterEach(() => { vi.useRealTimers(); });

  it("posts the rows and resolves with the worker's answer", async () => {
    const finder = new HotspotFinder(makeWorker);
    const reply = await finder.find([sub("t", 0, 3)], opts, { image: true });
    expect(FakeWorker.made.length).toBe(1);
    expect(FakeWorker.made[0]!.sent[0]).toMatchObject({ type: "find", image: true });
    expect(reply.result?.hotspots.length).toBe(1);
    expect(reply.rgba).toBeInstanceOf(Uint8ClampedArray);
  });

  it("keeps one worker for many finds, and matches each answer to its request", async () => {
    const finder = new HotspotFinder(makeWorker);
    const [a, b] = await Promise.all([finder.find([sub("t", 0, 1)], opts), finder.find([], opts)]);
    expect(FakeWorker.made.length).toBe(1);
    expect(a.result).not.toBeNull();
    expect(b.result).toBeNull();
  });

  it(`gives up on a find that has not come back in ${FIND_TIMEOUT_MS / 1000} s, and the next find starts a new worker`, async () => {
    vi.useFakeTimers();
    FakeWorker.reply = () => {}; // stuck
    const finder = new HotspotFinder(makeWorker);
    const stuck = finder.find([sub("t", 0, 1)], opts);
    const seen = stuck.then(() => "answered", (e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(FIND_TIMEOUT_MS + 1);
    expect(await seen).toMatch(/did not come back/);
    expect(FakeWorker.made[0]!.terminated).toBe(true);
    FakeWorker.reply = answers;
    vi.useRealTimers();
    const next = await finder.find([sub("t", 0, 1)], opts);
    expect(FakeWorker.made.length).toBe(2);
    expect(next.result).not.toBeNull();
  });

  it("rejects what is waiting when the worker breaks, and starts over on the next find", async () => {
    FakeWorker.reply = (_m, w) => w.onerror?.(new Event("error"));
    const finder = new HotspotFinder(makeWorker);
    await expect(finder.find([sub("t", 0, 1)], opts)).rejects.toThrow(/stopped/);
    expect(FakeWorker.made[0]!.terminated).toBe(true);
    FakeWorker.reply = answers;
    await expect(finder.find([sub("t", 0, 1)], opts)).resolves.toMatchObject({ type: "found" });
    expect(FakeWorker.made.length).toBe(2);
  });

  it("passes on the worker's own error for one request without dropping the worker", async () => {
    FakeWorker.reply = (m, w) => w.send({ type: "error", id: m.id, message: "bad rows" } satisfies FindReply);
    const finder = new HotspotFinder(makeWorker);
    await expect(finder.find([sub("t", 0, 1)], opts)).rejects.toThrow(/bad rows/);
    expect(FakeWorker.made[0]!.terminated).toBe(false);
  });

  it("rejects at once where there is no Worker to start (the caller then finds on the main thread)", async () => {
    const finder = new HotspotFinder(() => { throw new Error("Worker is not defined"); });
    await expect(finder.find([sub("t", 0, 1)], opts)).rejects.toThrow(/not defined/);
  });
});
