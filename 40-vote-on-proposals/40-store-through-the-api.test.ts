import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiStore, FETCH_TIMEOUT_MS, HttpError, retrying } from "./40-store-through-the-api";

/** A fetch that never answers (it does hear the abort, as a browser's does). */
const silent = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_, reject) => {
  init?.signal?.addEventListener("abort", () => reject(new DOMException("The operation was aborted.", "AbortError")));
}));
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("ApiStore's calls give up on an API that never answers", () => {
  beforeEach(() => { vi.useFakeTimers(); silent.mockClear(); vi.stubGlobal("fetch", silent); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("rejects /me at the timeout, saying so, and aborts the request", async () => {
    const p = new ApiStore("v1", "/api").me();
    const seen = expect(p).rejects.toThrow(/GET \/me: no answer in 8 s/);
    await vi.advanceTimersByTimeAsync(FETCH_TIMEOUT_MS - 100);
    expect(silent.mock.calls[0]![1]!.signal!.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    await seen;
    expect(silent.mock.calls[0]![1]!.signal!.aborted).toBe(true);
  });

  it("rejects at the timeout even when the fetch ignores the abort", async () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    const p = new ApiStore("v1", "/api").list();
    const seen = expect(p).rejects.toThrow(/no answer/);
    await vi.advanceTimersByTimeAsync(FETCH_TIMEOUT_MS + 10);
    await seen;
  });

  it("names the status on a refusal (an HttpError carrying it)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(503, { detail: "cold" })));
    const e = await new ApiStore("v1", "/api").me().catch((x: unknown) => x);
    expect(e).toBeInstanceOf(HttpError);
    expect((e as HttpError).status).toBe(503);
  });
});

describe("retrying", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("retries a 5xx with backoff and resolves when it answers", async () => {
    const fn = vi.fn()
      .mockRejectedValueOnce(new HttpError("GET /x", 502, "bad gateway"))
      .mockRejectedValueOnce(new HttpError("GET /x", 503, "busy"))
      .mockResolvedValueOnce("ok");
    const p = retrying(fn, { tries: 3, baseMs: 100 });
    await vi.advanceTimersByTimeAsync(99);
    expect(fn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1 + 200);
    await expect(p).resolves.toBe("ok");
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("retries a network error (no answer)", async () => {
    const fn = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce(1);
    const p = retrying(fn, { tries: 2, baseMs: 10 });
    await vi.advanceTimersByTimeAsync(20);
    await expect(p).resolves.toBe(1);
  });

  it("never retries a 4xx: it rejects at once", async () => {
    const fn = vi.fn().mockRejectedValue(new HttpError("GET /x", 404, "not found"));
    await expect(retrying(fn, { tries: 5, baseMs: 10 })).rejects.toMatchObject({ status: 404 });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("gives up after its tries with the last error", async () => {
    const fn = vi.fn().mockRejectedValue(new HttpError("GET /x", 500, "boom"));
    const p = retrying(fn, { tries: 3, baseMs: 10 });
    const seen = expect(p).rejects.toMatchObject({ status: 500 });
    await vi.advanceTimersByTimeAsync(100);
    await seen;
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("does not retry other errors (a reply that fails its schema)", async () => {
    const fn = vi.fn().mockRejectedValue(new Error("GET /x: authorId: Required"));
    await expect(retrying(fn, { tries: 3, baseMs: 10 })).rejects.toThrow(/Required/);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});
