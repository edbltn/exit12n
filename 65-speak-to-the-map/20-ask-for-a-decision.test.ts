import { describe, expect, it, vi } from "vitest";
import { CONTEXT_MAX, askForADecision, askForAPlace, askForRouteEnds } from "./20-ask-for-a-decision";

describe("asking the endpoint with the recent conversation (Eric, 11/22)", () => {
  async function sent(context?: string): Promise<Record<string, unknown>> {
    let body: Record<string, unknown> = {};
    const fetchImpl = (async (_u: string, init: RequestInit) => { body = JSON.parse(String(init.body)); return new Response(JSON.stringify({ action: null, confidence: 0, by: "local", cached: false })); }) as unknown as typeof fetch;
    await askForADecision("the whole length", [], { fetchImpl, base: "http://x", ...(context === undefined ? {} : { context }) });
    return body;
  }
  it("sends the conversation as the context, its newest end when it is long, and none when there is none", async () => {
    expect((await sent("Earlier: “add a bike path”")).context).toBe("Earlier: “add a bike path”");
    expect(await sent("")).not.toHaveProperty("context");
    expect(await sent()).not.toHaveProperty("context");
    const long = "x".repeat(CONTEXT_MAX) + "the newest turn";
    expect((await sent(long)).context).toBe(long.slice(-CONTEXT_MAX));
  });
});


it("sends the kept account session on every model-assisted voice route", async () => {
  vi.stubGlobal("localStorage", { getItem: (key: string) => key === "exit12n.session" ? "local-session-fixture" : null });
  const headers: HeadersInit[] = [];
  const fetchImpl = (async (_url: string, init: RequestInit) => { headers.push(init.headers!); return new Response("{}", { status: 500 }); }) as typeof fetch;
  try {
    await askForADecision("perhaps", [], { base: "/api", fetchImpl });
    await askForAPlace("perhaps", "", null, { base: "/api", fetchImpl });
    await askForRouteEnds("start", "end", "", null, { base: "/api", fetchImpl });
    expect(headers).toHaveLength(3);
    expect(headers.every(h => new Headers(h).get("Authorization") === "Bearer local-session-fixture")).toBe(true);
  } finally { vi.unstubAllGlobals(); }
});
