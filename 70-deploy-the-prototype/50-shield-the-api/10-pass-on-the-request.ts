// Pass each request for the votes API on to Cloud Run through Cloudflare, so a flood stops at Cloudflare's edge.
// The Worker (config in wrangler.jsonc beside it) answers only /api/…: it counts each client address with two of
// Cloudflare's rate-limiting bindings (every request but a CORS preflight, and the writes on their own), answers 429 over either,
// and forwards the rest to ORIGIN with the shared secret (X-Exit12n-Origin) and the client's address
// (X-Exit12n-Client-Ip), which the API's origin lock (40-vote-on-proposals/49-hold-back-a-flood.py) requires once
// EXIT12N_ORIGIN_SECRET is set there. The origin's reply, CORS headers and a live socket's upgrade included, is
// returned as it is. The limits are per Cloudflare location and eventually consistent (Cloudflare's own words):
// a brake on one address, not an exact count; the API keeps its own exact ones behind it.

/** Cloudflare's rate-limiting binding (`ratelimits` in wrangler.jsonc). */
export interface RateLimit {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  /** The API's own address, e.g. https://exit12n-api-staging-katze52zaq-uc.a.run.app (no path). */
  ORIGIN: string;
  /** The shared secret the API's origin lock expects (`wrangler secret put ORIGIN_SECRET`). */
  ORIGIN_SECRET: string;
  /** The pages a 429 or 502 from here may be read by (the API's EXIT12N_ALLOWED_ORIGINS), comma-separated. */
  ALLOWED_ORIGINS: string;
  PER_ADDRESS: RateLimit;
  WRITES_PER_ADDRESS: RateLimit;
}

/** The binding's period (wrangler.jsonc): how long a refused client should wait at most. */
const PERIOD_S = 10;
const WRITES = new Set(["POST", "PUT", "DELETE", "PATCH"]);

// CF-Connecting-IP comes from Cloudflare, not X-Forwarded-For or the caller's origin headers.
// URL parses and canonicalizes IPv6, including compressed and IPv4-embedded forms.
function networkKey(address: string): string {
  if (/^(?:\d{1,3}\.){3}\d{1,3}$/.test(address)) {
    const octets = address.split(".").map(Number);
    return octets.every((n) => n <= 255) ? octets.join(".") : "unknown";
  }
  if (!address.includes(":")) return "unknown";
  try {
    const host = new URL(`http://[${address}]/`).hostname;
    const parts = host.slice(1, -1).split(":");
    const empty = parts.indexOf("");
    if (empty !== -1) {
      const left = parts.slice(0, empty).filter(Boolean);
      const right = parts.slice(empty + 1).filter(Boolean);
      parts.splice(0, parts.length, ...left, ...Array(8 - left.length - right.length).fill("0"), ...right);
    }
    const words = parts.map((part) => parseInt(part, 16));
    if (words.length !== 8 || words.some(Number.isNaN)) return "unknown";
    if (words.slice(0, 5).every((word) => word === 0) && words[5] === 0xffff) {
      return [words[6]! >> 8, words[6]! & 255, words[7]! >> 8, words[7]! & 255].join(".");
    }
    return `${words.slice(0, 4).map((word) => word.toString(16)).join(":")}::/64`;
  } catch {
    return "unknown";
  }
}

function refuse(request: Request, env: Env, status: number, detail: string, extra: Record<string, string> = {}): Response {
  const headers: Record<string, string> = { "Content-Type": "application/json", ...extra };
  const origin = request.headers.get("Origin");
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((o) => o.trim()).filter(Boolean);
  if (origin && allowed.includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
    headers["Access-Control-Expose-Headers"] = "Retry-After";
    headers["Vary"] = "Origin";
  }
  return new Response(JSON.stringify({ detail }), { status, headers });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return new Response("Not found", { status: 404 });
    if (!env.ORIGIN || !env.ORIGIN_SECRET) return refuse(request, env, 503, "the shield has no origin or secret configured");

    const address = request.headers.get("CF-Connecting-IP") ?? "unknown";
    const key = networkKey(address);
    const busy = { "Retry-After": String(PERIOD_S) };
    // A CORS preflight is not counted: refused, the browser would report a CORS failure instead of a readable 429,
    // and the request it clears is counted anyway (browsers keep a preflight for the API's max-age, 600 s).
    const preflight = request.method === "OPTIONS";
    if (!preflight && !(await env.PER_ADDRESS.limit({ key })).success) {
      return refuse(request, env, 429, `too many requests from this address; try again in ${PERIOD_S} s`, busy);
    }
    if (WRITES.has(request.method) && !(await env.WRITES_PER_ADDRESS.limit({ key })).success) {
      return refuse(request, env, 429, `too many changes from this address; try again in ${PERIOD_S} s`, busy);
    }

    const target = new URL(url.pathname + url.search, env.ORIGIN);
    // Keep OAuth's registered callback and host-only transaction cookie on their original host.
    // All ordinary API calls, including start/redeem/logout, still travel through the secret-bearing proxy.
    if (request.method === "GET" && ["/api/auth/login", "/api/auth/callback"].includes(url.pathname)) {
      return new Response(null, { status: 302, headers: { Location: target.toString(), "Cache-Control": "no-store" } });
    }
    const headers = new Headers(request.headers);
    headers.set("X-Exit12n-Origin", env.ORIGIN_SECRET);
    headers.set("X-Exit12n-Client-Ip", address);
    try {
      // A body is read whole (the API refuses over 2 MB anyway), so the forward needs no streaming upload.
      const body = request.method === "GET" || request.method === "HEAD" ? null : await request.arrayBuffer();
      // A live socket's upgrade is a GET with Upgrade: websocket; Cloudflare answers it with the origin's 101 and the
      // socket, which is returned as it is, and its messages are not requests (developers.cloudflare.com/workers/platform/pricing/).
      return await fetch(target.toString(), { method: request.method, headers, body, redirect: "manual" });
    } catch {
      return refuse(request, env, 502, "the votes API did not answer");
    }
  },
};
