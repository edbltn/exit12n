import { keptSession } from "@vote-on-proposals/30-identify-the-voter";
// One spoken line to one action id, through the shared decision endpoint (POST /api/decide on the votes API,
// 40-vote-on-proposals/51-decide-cheaply.py). The page sends only the words and the choices; the model's token stays on
// the server. No answer in time, or any error, is "not understood": voice never blocks the map.
import { z } from "zod";
import { API_BASE, NoAnswerError, fetchWithin } from "@vote-on-proposals/40-store-through-the-api";
import type { DecideChoice } from "./10-list-the-actions";

export interface Decided {
  action: string | null;
  confidence: number;
  /** Which path answered: the endpoint's cache, local match, model or fallback, or "offline" when it did not answer. */
  by: "cache" | "local" | "model" | "fallback" | "offline";
  cached: boolean;
  /** The endpoint's own time (ms), the model's call in it when it was asked; for the voice log (35). */
  ms?: number;
  /** Why it did not answer (timeout, network, http 503, bad answer), when `by` is "offline". */
  error?: string;
}

const decidedSchema = z.object({
  action: z.string().nullable(),
  confidence: z.number(),
  by: z.enum(["cache", "local", "model", "fallback"]),
  cached: z.boolean(),
  ms: z.number().optional(),
});

/** Why a call gave no answer, in a word or two, for the voice log. */
export function whyNoAnswer(e: unknown): string {
  if (e instanceof NoAnswerError) return "timeout";
  if (e instanceof z.ZodError || e instanceof SyntaxError) return "bad answer";
  if (e instanceof TypeError) return "network"; // fetch rejects with a TypeError when the network fails
  return "failed";
}

/** A spoken command waits at most this long for its answer (the model's own deadline is 2 s on the server). */
export const DECIDE_TIMEOUT_MS = 4000;

/** The endpoint keeps at most this much of the recent conversation (51's DecideIn.context). */
export const CONTEXT_MAX = 2000;

/** `context` is the recent voice conversation (30's, bounded), which the model hears and the endpoint's cache keys on. */
export async function askForADecision(question: string, choices: readonly DecideChoice[], opts: { base?: string; fetchImpl?: typeof fetch; context?: string } = {}): Promise<Decided> {
  const context = (opts.context ?? "").slice(-CONTEXT_MAX);
  const body = JSON.stringify({ app: "exit12n", kind: "action", question: question.slice(0, 500), choices, ...(context ? { context } : {}) });
  try {
    const init: RequestInit = { method: "POST", headers: { "Content-Type": "application/json", ...(keptSession() ? { Authorization: `Bearer ${keptSession()}` } : {}) }, body };
    const r = opts.fetchImpl
      ? await opts.fetchImpl(`${opts.base ?? API_BASE}/decide`, init)
      : await fetchWithin(`${opts.base ?? API_BASE}/decide`, init, "Understanding what was said", DECIDE_TIMEOUT_MS);
    if (!r.ok) return { action: null, confidence: 0, by: "offline", cached: false, error: `http ${r.status}` };
    return decidedSchema.parse(await r.json());
  } catch (e) {
    console.warn("Understanding what was said", e);
    return { action: null, confidence: 0, by: "offline", cached: false, error: whyNoAnswer(e) };
  }
}

/** A place in the area's voice index (POST /api/decide/place): its tile's centre is where the camera goes. */
export interface Spot { id: string; label: string; kind: string; x: number; y: number; tile?: string; centre?: [number, number] }
export interface FoundPlace {
  /** place: one place (a tile); partial: only an area (a band of streets or one street); none: nothing named. */
  status: "place" | "partial" | "none";
  place: Spot | null;
  node: Spot | null;
  by: Decided["by"];
  /** named: its whole name was said; street: by the cross street said; nearest: a shared name, the one nearest the camera or at the end of the area the words named ("the north end"); walk: the model. */
  how?: "named" | "street" | "nearest" | "walk" | null;
  confidence: number;
  /** For the voice log (35): the local score of the place chosen, the places that scored next, the endpoint's own time
   *  (ms), and why it did not answer. */
  score?: number | null;
  runnersUp?: { id: string; label: string; score: number }[];
  ms?: number;
  error?: string;
}

const spotSchema = z.object({ id: z.string(), label: z.string(), kind: z.string(), x: z.number(), y: z.number(),
  tile: z.string().optional(), centre: z.tuple([z.number(), z.number()]).optional() });
const foundSchema = z.object({
  status: z.enum(["place", "partial", "none"]),
  place: spotSchema.nullable(),
  node: spotSchema.nullable(),
  by: z.enum(["cache", "local", "model", "fallback"]),
  how: z.enum(["named", "street", "nearest", "walk"]).nullable().optional(),
  confidence: z.number(),
  score: z.number().nullable().optional(),
  runnersUp: z.array(z.object({ id: z.string(), label: z.string(), score: z.number() })).optional(),
  ms: z.number().optional(),
});
const NOTHING: FoundPlace = { status: "none", place: null, node: null, by: "offline", confidence: 0 };

/** Which place in the area's voice index the words describe; `near` is the camera's focus (local metres), which tells
 *  apart places that share a name. Any failure is "none": the action alone then decides. */
export async function askForAPlace(question: string, area: string, near: readonly [number, number] | null,
  opts: { base?: string; fetchImpl?: typeof fetch; walk?: boolean } = {}): Promise<FoundPlace> {
  const body = JSON.stringify({ app: "exit12n", area, question: question.slice(0, 500), walk: opts.walk ?? true,
    ...(near ? { near: [Math.round(near[0]), Math.round(near[1])] } : {}) });
  try {
    const init: RequestInit = { method: "POST", headers: { "Content-Type": "application/json", ...(keptSession() ? { Authorization: `Bearer ${keptSession()}` } : {}) }, body };
    const url = `${opts.base ?? API_BASE}/decide/place`;
    const r = opts.fetchImpl ? await opts.fetchImpl(url, init) : await fetchWithin(url, init, "Finding the place", DECIDE_TIMEOUT_MS + 2000);
    if (!r.ok) return { ...NOTHING, error: `http ${r.status}` };
    return foundSchema.parse(await r.json());
  } catch (e) {
    console.warn("Finding the place", e);
    return { ...NOTHING, error: whyNoAnswer(e) };
  }
}

/** A pair is resolved atomically; exact ground anchors, never camera tile centres. */
export interface FoundRoute {
  status: "route" | "ambiguous" | "none";
  from: Spot | null;
  to: Spot | null;
  confidence: number;
  by: Decided["by"];
  message?: string;
}
const routeSchema = z.object({ status: z.enum(["route", "ambiguous", "none"]), from: spotSchema.nullable(), to: spotSchema.nullable(),
  confidence: z.number().min(0).max(1), by: z.enum(["local", "model", "fallback", "cache"]), message: z.string().max(500).optional() });
export async function askForRouteEnds(from: string, to: string, area: string, near: readonly [number, number] | null,
  opts: { base?: string; fetchImpl?: typeof fetch } = {}): Promise<FoundRoute> {
  const none: FoundRoute = { status: "none", from: null, to: null, confidence: 0, by: "offline", message: "Could not find both path ends. Please name the start and end." };
  try {
    const init: RequestInit = { method: "POST", headers: { "Content-Type": "application/json", ...(keptSession() ? { Authorization: `Bearer ${keptSession()}` } : {}) },
      body: JSON.stringify({ app: "exit12n", area, from: from.slice(0, 500), to: to.slice(0, 500), ...(near ? { near: [...near] } : {}) }) };
    const r = opts.fetchImpl ? await opts.fetchImpl(`${opts.base ?? API_BASE}/decide/route`, init)
      : await fetchWithin(`${opts.base ?? API_BASE}/decide/route`, init, "Finding the path ends", DECIDE_TIMEOUT_MS);
    if (!r.ok) return none;
    return routeSchema.parse(await r.json());
  } catch { return none; }
}
