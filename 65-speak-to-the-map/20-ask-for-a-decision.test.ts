import { describe, expect, it } from "vitest";
import { CONTEXT_MAX, askForADecision } from "./20-ask-for-a-decision";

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
