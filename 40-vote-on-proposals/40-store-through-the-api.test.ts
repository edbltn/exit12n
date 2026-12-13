import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiStore, FETCH_TIMEOUT_MS, HttpError, retrying, untilItAnswers } from "./40-store-through-the-api";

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

describe("untilItAnswers keeps asking with backoff, capped, until the call answers", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  it("resolves with the first answer, having waited 2 s, 4 s, 8 s… at most 30 s between tries", async () => {
    let calls = 0;
    const me = vi.fn(async () => { calls++; if (calls < 7) throw new TypeError("Failed to fetch"); return { ok: calls }; });
    const p = untilItAnswers(me, { baseMs: 2000, maxMs: 30000 });
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toBe(1);
    await vi.advanceTimersByTimeAsync(2000); expect(calls).toBe(2);
    await vi.advanceTimersByTimeAsync(4000); expect(calls).toBe(3);
    await vi.advanceTimersByTimeAsync(8000); expect(calls).toBe(4);
    await vi.advanceTimersByTimeAsync(16000); expect(calls).toBe(5);
    await vi.advanceTimersByTimeAsync(30000); expect(calls).toBe(6);
    await vi.advanceTimersByTimeAsync(29999); expect(calls).toBe(6);
    await vi.advanceTimersByTimeAsync(1);
    await expect(p).resolves.toEqual({ ok: 7 });
  });
  it("tries at once when woken (the browser came back online)", async () => {
    let calls = 0, wake = (): void => {};
    const me = vi.fn(async () => { calls++; if (calls < 2) throw new TypeError("Failed to fetch"); return calls; });
    const p = untilItAnswers(me, { baseMs: 2000, maxMs: 30000, onWake: (w) => { wake = w; } });
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toBe(1);
    wake();
    await vi.advanceTimersByTimeAsync(0);
    await expect(p).resolves.toBe(2);
  });
});

import { worthRetrying } from "./40-store-through-the-api";

describe("what is worth another go", () => {
  it("retries a 429 (the shield's or the API's rate limit: busy, not refused) and a 5xx, never another 4xx", () => {
    expect(worthRetrying(new HttpError("POST /submissions", 429, "too many requests"))).toBe(true);
    expect(worthRetrying(new HttpError("POST /submissions", 503, ""))).toBe(true);
    expect(worthRetrying(new HttpError("POST /submissions", 400, ""))).toBe(false);
    expect(worthRetrying(new HttpError("POST /submissions", 403, ""))).toBe(false);
  });
});

// The review of 2026-11-16: Riverside's fixed sizes were applied to every read, on Exit 12N too, where two live proposals
// would have shrunk and an owner's next edit would have saved the smaller size.
describe("a read never changes a stored size where the area has no fixed sizes", () => {
  const stored = (typeId: string, widthM: number) => ({ id: `s-${typeId}`, kind: "point", typeId, widthM, lengthM: null, shape: "square", color: "#336699", coords: [[10, 20, 0]], authorId: "a1", votes: [], createdAt: 1 });
  type Store = typeof import("./40-store-through-the-api");
  async function storeFor(area: string): Promise<Store> {
    vi.resetModules();
    vi.stubEnv("VITE_AREA", area);
    try { return await import("./40-store-through-the-api"); } finally { vi.unstubAllEnvs(); }
  }
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

  it("Exit 12N: a 10.6 m bike parking and a 7.6 m bench are read as they are stored, and so is an edit's answer", async () => {
    const { ApiStore: Exit12n } = await storeFor("");
    vi.stubGlobal("fetch", vi.fn(async () => json(200, [stored("add-bike-parking", 10.6), stored("add-bench", 7.6)])));
    expect((await new Exit12n("v1", "/api").list()).map((s) => s.widthM)).toEqual([10.6, 7.6]);
    vi.stubGlobal("fetch", vi.fn(async () => json(200, stored("add-bike-parking", 10.6))));
    const saved = await new Exit12n("v1", "/api").update({ ...stored("add-bike-parking", 10.6), note: "edited" } as never);
    expect(saved.widthM).toBe(10.6);
  });

  it("Riverside: the same rows come back at the type's own size (Eric's 40 m drinking fountain is a 1.5 m one)", async () => {
    const { ApiStore: Riverside } = await storeFor("riverside-85-120");
    vi.stubGlobal("fetch", vi.fn(async () => json(200, [stored("add-bike-parking", 10.6), stored("drinking-fountain", 40)])));
    expect((await new Riverside("v1", "/api").list()).map((s) => s.widthM)).toEqual([1, 1.5]);
  });
});

describe("a session the API refuses ends on the page (the page reloads on SESSION_ENDED, 05-start-the-app)", () => {
  const memory = new Map<string, string>();
  const storage = { getItem: (k: string) => memory.get(k) ?? null, setItem: (k: string, v: string) => { memory.set(k, v); }, removeItem: (k: string) => { memory.delete(k); } };
  const fired = vi.fn();
  beforeEach(() => { memory.clear(); fired.mockClear(); vi.stubGlobal("localStorage", storage); vi.stubGlobal("dispatchEvent", (e: Event) => { fired(e.type); return true; }); });
  afterEach(() => { vi.unstubAllGlobals(); });

  it("fires once on a 401 to a request that carried a token, and forgets the token", async () => {
    const { SESSION_ENDED } = await import("./40-store-through-the-api");
    const { keepSession, keptSession } = await import("./30-identify-the-voter");
    keepSession("secret");
    vi.stubGlobal("fetch", vi.fn(async () => json(401, { detail: "session ended" })));
    const e = await new ApiStore("v1", "/api").me().catch((x: unknown) => x);
    expect((e as HttpError).status).toBe(401);
    expect(fired.mock.calls).toEqual([[SESSION_ENDED]]);
    expect(SESSION_ENDED).toBe("exit12n:session-ended");
    expect(keptSession()).toBeNull();
  });
  it("fires nothing on a 401 without a token (an anonymous refusal is no session ending)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(401, { detail: "signed in elsewhere: sign in again" })));
    const e = await new ApiStore("v1", "/api").me().catch((x: unknown) => x);
    expect((e as HttpError).status).toBe(401);
    expect(fired).not.toHaveBeenCalled();
  });
});

describe("admin mode through the API (contract 2)", () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const row = { id: "s1", kind: "point", typeId: "add-bench", widthM: 2, color: "#777777", coords: [[0, 0, 0]], authorId: "a", createdAt: 1, votes: [{ voterId: "a", dir: 1, phase: 1 }] };
  it("removes with DELETE /admin/submissions/{id} and restores with POST …/restore, answering the proposal", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => { calls.push(`${init?.method} ${url}`); return init?.method === "DELETE" ? new Response(null, { status: 204 }) : json(200, row); }));
    const store = new ApiStore("voter-12345", "/api");
    await expect(store.adminDelete("s 1")).resolves.toBeUndefined();
    await expect(store.adminRestore("s 1")).resolves.toMatchObject({ id: "s1", votes: [{ voterId: "a", dir: 1 }] });
    expect(calls).toEqual(["DELETE /api/admin/submissions/s%201", "POST /api/admin/submissions/s%201/restore"]);
  });
  it("a refusal is an HttpError with its status (403 for anyone who is no admin)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(403, { detail: "admins only" })));
    await expect(new ApiStore("voter-12345", "/api").adminDelete("s1")).rejects.toMatchObject({ status: 403 });
  });
  it("me carries admin, email and votes", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(200, { authorId: "u", countingId: "u", userId: "u", phase: 3, placements: 2, signedIn: true, name: "Eric", admin: true, email: "boss@example.org", votes: 5 })));
    await expect(new ApiStore("voter-12345", "/api").me()).resolves.toMatchObject({ admin: true, email: "boss@example.org", votes: 5, phase: 3 });
  });
});


describe("a placement's Undo and Redo are sent again when the connection drops (Eric, 11/21: \"redo, failed to fetch\")", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  const row = { id: "p1", kind: "point", typeId: "add-bench", widthM: 2, shape: "circle", color: "#777777", coords: [[1, 2, 0]], authorId: "a", votes: [{ voterId: "a", dir: 1, phase: 0 }], createdAt: 1, phase: 0 };

  it("goes through when the web server answers a moment later (the same PUT, sent again)", async () => {
    const fetchSpy = vi.fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValue(json(200, { submission: row, phase: 1 }));
    vi.stubGlobal("fetch", fetchSpy);
    const p = new ApiStore("v1", "/api").placement("p1", true);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(p).resolves.toMatchObject({ phase: 1 });
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    for (const call of fetchSpy.mock.calls) { expect(call[0]).toBe("/api/submissions/p1/placement"); expect(call[1]!.method).toBe("PUT"); expect(call[1]!.body).toBe('{"active":true}'); }
  });
  it("gives up with the network's error when the server stays away, so the page can say so", async () => {
    const fetchSpy = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchSpy);
    const p = new ApiStore("v1", "/api").placement("p1", false);
    const seen = expect(p).rejects.toThrow("Failed to fetch");
    await vi.advanceTimersByTimeAsync(30_000);
    await seen;
    expect(fetchSpy.mock.calls.length).toBeGreaterThan(1);
  });
  it("is not sent again when the API refuses it (a 409)", async () => {
    const fetchSpy = vi.fn().mockResolvedValue(json(409, { detail: "not your placement" }));
    vi.stubGlobal("fetch", fetchSpy);
    await expect(new ApiStore("v1", "/api").placement("p1", true)).rejects.toMatchObject({ status: 409 });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

describe("a vote is sent again when its first try fails for the moment (the API treats a repeat as the same vote)", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
  const row = { id: "p1", kind: "point", typeId: "add-bench", widthM: 2, shape: "circle", color: "#777777", coords: [[1, 2, 0]], authorId: "a", votes: [{ voterId: "v", dir: 1, phase: 0 }], createdAt: 1, phase: 0 };

  it("goes through after a dropped connection and a 500 (the same POST, sent again), and answers the proposal as voted", async () => {
    const fetchSpy = vi.fn()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(json(500, "Internal Server Error"))
      .mockResolvedValue(json(200, row));
    vi.stubGlobal("fetch", fetchSpy);
    const p = new ApiStore("v1", "/api").vote("p1", "v", 1);
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(p).resolves.toMatchObject({ id: "p1", votes: [{ voterId: "v", dir: 1 }] });
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    for (const call of fetchSpy.mock.calls) { expect(call[0]).toBe("/api/submissions/p1/vote"); expect(call[1]!.method).toBe("POST"); expect(call[1]!.body).toBe('{"dir":1}'); }
  });
  it("gives up with the last error when the server stays away, so the page can say so and put the vote back", async () => {
    const fetchSpy = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchSpy);
    const p = new ApiStore("v1", "/api").vote("p1", "v", -1);
    const seen = expect(p).rejects.toThrow("Failed to fetch");
    await vi.advanceTimersByTimeAsync(30_000);
    await seen;
    expect(fetchSpy).toHaveBeenCalledTimes(3);
  });
  it("is not sent again when the API refuses it (a 404: the proposal is gone)", async () => {
    const fetchSpy = vi.fn().mockResolvedValue(json(404, { detail: "unknown submission" }));
    vi.stubGlobal("fetch", fetchSpy);
    await expect(new ApiStore("v1", "/api").vote("p1", "v", 1)).rejects.toMatchObject({ status: 404 });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});


describe("server-issued anonymous device credentials", () => {
  it("enrols the current voter once and retries without changing its identity", async () => {
    const token = "d1.signed-device-token";
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response('{"detail":"device credential required"}', { status: 401 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ token })))
      .mockResolvedValueOnce(new Response('[]'))
      .mockResolvedValueOnce(new Response('[]'));
    vi.stubGlobal("fetch", fetch);
    const store = new ApiStore("old-voter-migrated", "/device-migration-test");
    await store.list();
    await store.list();
    expect(fetch.mock.calls.map((c) => c[0])).toEqual(["/device-migration-test/submissions", "/device-migration-test/device", "/device-migration-test/submissions", "/device-migration-test/submissions"]);
    expect(fetch.mock.calls[2]?.[1].headers).toMatchObject({ "X-Voter-Id": "old-voter-migrated", "X-Device-Token": token });
    expect(fetch.mock.calls[3]?.[1].headers).toMatchObject({ "X-Device-Token": token });
  });
});

it("calls proposals proposals in legacy API refusals without changing type names", () => {
  expect(new HttpError("POST /submissions", 429, 'drawing storage limit reached; remove a drawing before adding more').message)
    .toContain("proposal storage limit reached; remove a proposal before adding more");
  expect(new HttpError("POST /submissions", 400, 'forkedFrom names no drawing').message).toContain("forkedFrom names no proposal");
  expect(new HttpError("POST /submissions", 422, 'Drawing room is not a valid type').message).toContain("Drawing room");
});
