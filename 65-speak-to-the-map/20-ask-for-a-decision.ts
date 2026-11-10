// One spoken line to one action id, through the shared decision endpoint (POST /api/decide on the votes API,
// 40-vote-on-proposals/51-decide-cheaply.py). The page sends only the words and the choices; the model's token stays on
// the server. No answer in time, or any error, is "not understood": voice never blocks the map.
import { z } from "zod";
import { API_BASE, fetchWithin } from "@vote-on-proposals/40-store-through-the-api";
import type { DecideChoice } from "./10-list-the-actions";

export interface Decided {
  action: string | null;
  confidence: number;
  /** Which path answered: the endpoint's cache, local match, model or fallback, or "offline" when it did not answer. */
  by: "cache" | "local" | "model" | "fallback" | "offline";
  cached: boolean;
}

const decidedSchema = z.object({
  action: z.string().nullable(),
  confidence: z.number(),
  by: z.enum(["cache", "local", "model", "fallback"]),
  cached: z.boolean(),
});

/** A spoken command waits at most this long for its answer (the model's own deadline is 2 s on the server). */
export const DECIDE_TIMEOUT_MS = 4000;

export async function askForADecision(question: string, choices: readonly DecideChoice[], opts: { base?: string; fetchImpl?: typeof fetch } = {}): Promise<Decided> {
  const body = JSON.stringify({ app: "exit12n", kind: "action", question: question.slice(0, 500), choices });
  try {
    const init: RequestInit = { method: "POST", headers: { "Content-Type": "application/json" }, body };
    const r = opts.fetchImpl
      ? await opts.fetchImpl(`${opts.base ?? API_BASE}/decide`, init)
      : await fetchWithin(`${opts.base ?? API_BASE}/decide`, init, "Understanding what was said", DECIDE_TIMEOUT_MS);
    if (!r.ok) return { action: null, confidence: 0, by: "offline", cached: false };
    return decidedSchema.parse(await r.json());
  } catch (e) {
    console.warn("Understanding what was said", e);
    return { action: null, confidence: 0, by: "offline", cached: false };
  }
}
