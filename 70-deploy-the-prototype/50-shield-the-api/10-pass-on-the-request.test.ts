import { afterEach, describe, expect, it, vi } from "vitest";
import worker, { type Env, type RateLimit } from "./10-pass-on-the-request";

/** The binding as Cloudflare runs it, minus the sliding window: `limit` calls per key, then refusals. */
function limiter(limit: number): RateLimit & { seen: string[] } {
  const counts = new Map<string, number>();
  const seen: string[] = [];
  return {
    seen,
    async limit({ key }) {
      seen.push(key);
      const n = (counts.get(key) ?? 0) + 1;
      counts.set(key, n);
      return { success: n <= limit };
    },
  };
}

const env = (over: Partial<Env> = {}): Env => ({
  ORIGIN: "https://exit12n-api-staging-katze52zaq-uc.a.run.app",
  ORIGIN_SECRET: "s3cret-0123456789abcdef",
  ALLOWED_ORIGINS: "https://sphericalharmonics.org",
  PER_ADDRESS: limiter(1000),
  WRITES_PER_ADDRESS: limiter(1000),
  ...over,
});

const page = { Origin: "https://sphericalharmonics.org", "CF-Connecting-IP": "203.0.113.9" };
const at = (path: string, init: RequestInit = {}) => new Request(`https://exit12n-api-shield.example.workers.dev${path}`, init);

function upstream(answer: () => Response = () => new Response("[]", { status: 200, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "https://sphericalharmonics.org", Vary: "Origin" } })) {
  const calls: Request[] = [];
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(new Request(input, init));
    return answer();
  }));
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("the shield in front of the votes API", () => {
  it("forwards to the origin with the secret and the client's address, and answers with the origin's own reply", async () => {
    const calls = upstream();
    const r = await worker.fetch(at("/api/submissions?since=1", { headers: { ...page, "X-Voter-Id": "voter-aaaaaaaa" } }), env());
    expect(r.status).toBe(200);
    expect(r.headers.get("access-control-allow-origin")).toBe("https://sphericalharmonics.org");
    expect(r.headers.get("vary")).toBe("Origin");
    const sent = calls[0]!;
    expect(sent.url).toBe("https://exit12n-api-staging-katze52zaq-uc.a.run.app/api/submissions?since=1");
    expect(sent.headers.get("x-exit12n-origin")).toBe("s3cret-0123456789abcdef");
    expect(sent.headers.get("x-exit12n-client-ip")).toBe("203.0.113.9");
    expect(sent.headers.get("x-voter-id")).toBe("voter-aaaaaaaa");
    expect(sent.headers.get("origin")).toBe("https://sphericalharmonics.org");
  });

  it("never lets a caller choose the secret or the address", async () => {
    const calls = upstream();
    await worker.fetch(at("/api/me", { headers: { ...page, "X-Exit12n-Origin": "guess", "X-Exit12n-Client-Ip": "10.0.0.1" } }), env());
    expect(calls[0]!.headers.get("x-exit12n-origin")).toBe("s3cret-0123456789abcdef");
    expect(calls[0]!.headers.get("x-exit12n-client-ip")).toBe("203.0.113.9");
  });

  it("carries a write's body and method", async () => {
    const calls = upstream(() => new Response('{"id":"x"}', { status: 201 }));
    const body = JSON.stringify({ dir: 1 });
    const r = await worker.fetch(at("/api/submissions/sub-1/vote", { method: "POST", body, headers: { ...page, "Content-Type": "application/json" } }), env());
    expect(r.status).toBe(201);
    expect(calls[0]!.method).toBe("POST");
    expect(await calls[0]!.text()).toBe(body);
  });

  it("passes a live socket's upgrade through", async () => {
    const calls = upstream(() => new Response(null, { status: 200, headers: { "X-Upgraded": "yes" } }));
    const r = await worker.fetch(at("/api/live?name=Ann", { headers: { ...page, Upgrade: "websocket", Connection: "Upgrade", "Sec-WebSocket-Key": "dGhlIHNhbXBsZSBub25jZQ==", "Sec-WebSocket-Version": "13" } }), env());
    expect(r.headers.get("x-upgraded")).toBe("yes"); // the origin's own answer, returned as it is (on Cloudflare a 101 with its webSocket)
    expect(calls[0]!.url).toBe("https://exit12n-api-staging-katze52zaq-uc.a.run.app/api/live?name=Ann");
    expect(calls[0]!.headers.get("upgrade")).toBe("websocket");
    expect(calls[0]!.headers.get("x-exit12n-origin")).toBe("s3cret-0123456789abcdef");
  });

  it("limits a burst from one address with a 429 a page can read, and lets another address through", async () => {
    const calls = upstream();
    const e = env({ PER_ADDRESS: limiter(3) });
    const codes = [];
    for (let i = 0; i < 5; i++) codes.push((await worker.fetch(at("/api/submissions", { headers: page }), e)).status);
    expect(codes).toEqual([200, 200, 200, 429, 429]);
    expect(calls.length).toBe(3);
    const r = await worker.fetch(at("/api/submissions", { headers: page }), e);
    expect(r.headers.get("access-control-allow-origin")).toBe("https://sphericalharmonics.org");
    expect(r.headers.get("retry-after")).toBe("10");
    expect(((await r.json()) as { detail: string }).detail).toMatch(/too many/);
    const other = await worker.fetch(at("/api/submissions", { headers: { ...page, "CF-Connecting-IP": "198.51.100.4" } }), e);
    expect(other.status).toBe(200);
  });

  it("holds writes to their own, tighter limit and leaves reads alone", async () => {
    upstream();
    const e = env({ WRITES_PER_ADDRESS: limiter(1) });
    const post = () => worker.fetch(at("/api/submissions/x/vote", { method: "POST", body: "{}", headers: page }), e);
    expect((await post()).status).toBe(200);
    expect((await post()).status).toBe(429);
    expect((await worker.fetch(at("/api/submissions", { headers: page }), e)).status).toBe(200);
  });

  it("a 429 for a page from elsewhere carries no CORS grant", async () => {
    upstream();
    const r = await worker.fetch(at("/api/submissions", { headers: { ...page, Origin: "https://evil.example" } }), env({ PER_ADDRESS: limiter(0) }));
    expect(r.status).toBe(429);
    expect(r.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("is not an open proxy: only /api/ is passed on", async () => {
    const calls = upstream();
    for (const p of ["/", "/exit12n/", "/apix", "/http://evil.example/api/"]) {
      expect((await worker.fetch(at(p, { headers: page }), env())).status).toBe(404);
    }
    expect(calls.length).toBe(0);
  });

  it("refuses to run without its origin or secret rather than forward unlocked", async () => {
    const calls = upstream();
    expect((await worker.fetch(at("/api/submissions", { headers: page }), env({ ORIGIN_SECRET: "" }))).status).toBe(503);
    expect((await worker.fetch(at("/api/submissions", { headers: page }), env({ ORIGIN: "" }))).status).toBe(503);
    expect(calls.length).toBe(0);
  });

  it("answers 502 when the origin cannot be reached", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("connect ECONNREFUSED"); }));
    const r = await worker.fetch(at("/api/submissions", { headers: page }), env());
    expect(r.status).toBe(502);
    expect(r.headers.get("access-control-allow-origin")).toBe("https://sphericalharmonics.org");
  });
});

describe("network rate-limit keys", () => {
  it("folds equivalent IPv6 addresses to the same /64 for both limits while forwarding the actual IP", async () => {
    const calls = upstream();
    const all = limiter(100), writes = limiter(100);
    const e = env({ PER_ADDRESS: all, WRITES_PER_ADDRESS: writes });
    for (const ip of ["2001:0DB8:0000:0001::1", "2001:db8:0:1:ffff::2", "2001:db8:0:2::1"]) {
      await worker.fetch(at("/api/junk", { method: "POST", headers: { ...page, "CF-Connecting-IP": ip, "X-Forwarded-For": "1.2.3.4", "X-Exit12n-Client-Ip": "1.2.3.4" } }), e);
    }
    expect(all.seen[0]).toBe(all.seen[1]);
    expect(all.seen[0]).not.toBe(all.seen[2]);
    expect(writes.seen).toEqual(all.seen);
    expect(calls[0]!.headers.get("x-exit12n-client-ip")).toBe("2001:0DB8:0000:0001::1");
  });

  it("folds IPv4-mapped IPv6 into the canonical IPv4 key", async () => {
    upstream();
    const all = limiter(100), writes = limiter(100);
    const e = env({ PER_ADDRESS: all, WRITES_PER_ADDRESS: writes });
    for (const ip of ["192.0.2.1", "::ffff:192.0.2.1", "0:0:0:0:0:ffff:c000:201"]) {
      await worker.fetch(at("/api/junk", { method: "POST", headers: { ...page, "CF-Connecting-IP": ip } }), e);
    }
    expect(new Set(all.seen).size).toBe(1);
    expect(writes.seen).toEqual(all.seen);
  });
});

describe("after review", () => {
  it("does not count a CORS preflight: refused, it would read as a CORS failure, and its request is counted anyway", async () => {
    const calls = upstream(() => new Response(null, { status: 200, headers: { "Access-Control-Allow-Origin": "https://sphericalharmonics.org", "Access-Control-Allow-Methods": "GET, POST" } }));
    const e = env({ PER_ADDRESS: limiter(0), WRITES_PER_ADDRESS: limiter(0) });
    const r = await worker.fetch(at("/api/submissions", { method: "OPTIONS", headers: { ...page, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type,x-voter-id" } }), e);
    expect(r.status).toBe(200);
    expect(r.headers.get("access-control-allow-methods")).toBe("GET, POST");
    expect(calls[0]!.method).toBe("OPTIONS");
    expect((e.PER_ADDRESS as ReturnType<typeof limiter>).seen).toEqual([]);
    expect((await worker.fetch(at("/api/submissions", { method: "POST", body: "{}", headers: page }), e)).status).toBe(429);
  });
});

it("keeps only browser OAuth handshakes on the existing registered origin", async () => {
  const calls = upstream();
  const e = env();
  const query = "?ticket=signed-ticket&returnTo=https%3A%2F%2Fexit12n.org%2Fmap%2F";
  for (const path of ["/api/auth/login", "/api/auth/callback"]) {
    const r = await worker.fetch(at(path + query, { headers: page }), e);
    expect(r.status).toBe(302);
    expect(r.headers.get("location")).toBe(e.ORIGIN + path + query);
    expect(r.headers.get("cache-control")).toBe("no-store");
  }
  expect(calls).toHaveLength(0);
  await worker.fetch(at("/api/auth/redeem", { method: "POST", body: "{}", headers: page }), e);
  expect(calls).toHaveLength(1);
});
