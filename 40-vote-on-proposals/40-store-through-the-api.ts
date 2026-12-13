// The SubmissionStore backed by the votes API (50-serve-the-votes.py): proxied by Vite at
// /api in dev, at VITE_API_URL in a build. Every reply is parsed against its schema, so a
// changed API fails here, loudly, with the route and the field.
import { z } from "zod";
import { keptSession, keepSession } from "./30-identify-the-voter";
import { BOOT } from "@show-the-ground/13-know-the-build";
import { parseAs } from "@show-the-ground/15-read-the-data-files";
import { submissionSchema, jointSchema, meSchema, type Joint, type Me, type InsteadPair, type Submission, type SubmissionStore } from "./20-describe-a-submission";
import { atItsOwnSize } from "./10-define-proposal-types";

/** The votes API: VITE_API_URL when the build names one (a separate host), else /api under the base path. A build
 *  served to a check may be given another by its build.json (the loader hands it on); a published one never is. */
export const API_BASE: string = (BOOT?.info.api || (import.meta.env.VITE_API_URL as string | undefined) || `${import.meta.env.BASE_URL}api`).replace(/\/$/, "");

const insteadSchema = z.object({ mine: submissionSchema, target: submissionSchema });

/** How long a call to the API may take before it is given up (a Cloud Run cold start is a few seconds; a stalled
 *  proxy is forever). */
export const FETCH_TIMEOUT_MS = 8000;

/** The API answered with an error status. */
export class HttpError extends Error {
  constructor(readonly what: string, readonly status: number, body: string) {
    super(`${what}: ${status} ${body
      .replace("drawing storage limit reached; remove a drawing before adding more", "proposal storage limit reached; remove a proposal before adding more")
      .replace("forkedFrom names no drawing", "forkedFrom names no proposal").slice(0, 200)}`);
    this.name = "HttpError";
  }
}
/** The API did not answer in time (the request is aborted). */
export class NoAnswerError extends Error {
  constructor(what: string, ms: number) { super(`${what}: no answer in ${ms / 1000} s`); this.name = "NoAnswerError"; }
}

/** `fetch`, given up after `ms`: the request is aborted and this rejects with a NoAnswerError, whether or not the
 *  fetch heeds the abort. (A manual AbortController rather than AbortSignal.timeout: older Safari lacks it.) */
export function fetchWithin(url: string, init: RequestInit, what: string, ms = FETCH_TIMEOUT_MS): Promise<Response> {
  const ctl = new AbortController();
  return new Promise<Response>((resolve, reject) => {
    const timer = setTimeout(() => { ctl.abort(); reject(new NoAnswerError(what, ms)); }, ms);
    fetch(url, { ...init, signal: ctl.signal }).then(
      (r) => { clearTimeout(timer); resolve(r); },
      (e: unknown) => { clearTimeout(timer); reject(e); },
    );
  });
}

/** Fired on the window when the API refused this page's session and the token was dropped: the page reloads on it
 *  (05-start-the-app), so it never goes on running as someone it no longer is (contract section 4). */
export const SESSION_ENDED = "exit12n:session-ended";

// Credentials are scoped to API + voter: staging and production have different signing keys.
const deviceTokens = new Map<string, string>();
const enrolling = new Map<string, Promise<string>>();
const deviceKey = (base: string, voter: string) => `exit12n.device-token.${base}.${voter}`;
function deviceToken(base: string, voter: string): string | null {
  const key = deviceKey(base, voter);
  try { return localStorage.getItem(key) ?? deviceTokens.get(key) ?? null; }
  catch { return deviceTokens.get(key) ?? null; }
}
async function enrolDevice(base: string, voter: string): Promise<string> {
  const key = deviceKey(base, voter);
  let pending = enrolling.get(key);
  if (!pending) {
    pending = (async () => {
      const r = await fetchWithin(base + "/device", { method: "POST", headers: { "X-Voter-Id": voter } }, "Register this browser");
      if (!r.ok) throw new HttpError("Register this browser", r.status, await r.text());
      const { token } = z.object({ token: z.string().min(1).max(256) }).parse(await r.json());
      deviceTokens.set(key, token);
      try { localStorage.setItem(key, token); } catch { /* usable for this page when storage is unavailable */ }
      return token;
    })();
    enrolling.set(key, pending);
  }
  try { return await pending; } finally { enrolling.delete(key); }
}

/** A call to the API: migrate an anonymous browser on first contact, then use its signed credential. */
export async function callTheApi<T>(base: string, voterId: string, method: string, path: string, schema: z.ZodType<T> | null, body?: unknown): Promise<T> {
  const what = `${method} ${path}`, token = keptSession();
  const send = (proof: string | null) => fetchWithin(base + path, {
    method, headers: { "Content-Type": "application/json", "X-Voter-Id": voterId, ...(proof ? { "X-Device-Token": proof } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body),
  }, what);
  let r = await send(deviceToken(base, voterId));
  if (r.status === 401 && !token && (await r.clone().json().catch(() => null))?.detail === "device credential required") {
    r = await send(await enrolDevice(base, voterId));
  }
  if (!r.ok) {
    if (r.status === 401 && token) { keepSession(null); globalThis.dispatchEvent?.(new Event(SESSION_ENDED)); }
    throw new HttpError(what, r.status, await r.text());
  }
  if (!schema || r.status === 204) return undefined as T;
  return parseAs(schema, await r.json(), what);
}

/** Whether a failed call is worth another go: no answer, a dropped connection, a 5xx or a 429 (a rate limit, the API's
 *  or the shield's: busy, not refused); never another 4xx or a bad reply. */
export function worthRetrying(e: unknown): boolean {
  if (e instanceof HttpError) return e.status >= 500 || e.status === 429;
  return e instanceof NoAnswerError || e instanceof TypeError; // fetch rejects with a TypeError when the network fails
}

/** Run `fn` up to `tries` times, waiting baseMs, 2·baseMs, 4·baseMs… between, while its failure is worth retrying. */
export async function retrying<T>(fn: () => Promise<T>, { tries = 3, baseMs = 500 }: { tries?: number; baseMs?: number } = {}): Promise<T> {
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) {
      if (i + 1 >= tries || !worthRetrying(e)) throw e;
      await new Promise((r) => setTimeout(r, baseMs * 2 ** i));
    }
  }
}

/** Run `fn` until it answers, however long it takes: waiting baseMs, 2·baseMs… up to maxMs between tries (the API
 *  unreachable at load is asked again until it is back). `onWake` hands out a function that cuts the wait short
 *  (the browser's `online` event). A failure not worth retrying (a 4xx) is thrown. */
export function untilItAnswers<T>(fn: () => Promise<T>, { baseMs = 2000, maxMs = 30000, onWake }: { baseMs?: number; maxMs?: number; onWake?: (wake: () => void) => void } = {}): Promise<T> {
  let wake: (() => void) | null = null;
  onWake?.(() => wake?.());
  return (async () => {
    for (let wait = baseMs; ; wait = Math.min(maxMs, wait * 2)) {
      try { return await fn(); } catch (e) { if (!worthRetrying(e)) throw e; }
      await new Promise<void>((r) => { const t = setTimeout(() => { wake = null; r(); }, wait); wake = () => { clearTimeout(t); wake = null; r(); }; });
    }
  })();
}

export class ApiStore implements SubmissionStore {
  constructor(private voterId: string, private base = API_BASE) {}
  private call<T>(method: string, path: string, schema: z.ZodType<T> | null, body?: unknown): Promise<T> {
    return callTheApi(this.base, this.voterId, method, path, schema, body);
  }
  /** The server-side author id (a hash of the voter id). */
  me(): Promise<Me> { return this.call("GET", "/me", meSchema); }
  joints(): Promise<Joint[]> { return this.call("GET", "/joints", z.array(jointSchema)); }
  saveJoint(members: readonly string[]): Promise<Joint> { return this.call("POST", "/joints", jointSchema, { members }); }
  voteJoint(id: string, submissionIds: readonly string[], dir: 1 | 0): Promise<Joint> { return this.call("PUT", `/joints/${encodeURIComponent(id)}/votes`, jointSchema, { submissionIds, dir }); }
  /** Undo (`active` false) or Redo (true) of a placement. The write says where it ends up, not what to change, and the API
   *  answers a repeat as the first (a duplicate changes the turn once), so a call the connection dropped is sent again,
   *  for about five seconds (a web server restarting, a Cloud Run instance waking), before the page says so. */
  placement(id: string, active: boolean) {
    return retrying(() => this.call("PUT", `/submissions/${encodeURIComponent(id)}/placement`, z.object({ submission: submissionSchema, phase: z.number().int() }), { active }), { tries: 5, baseMs: 400 });
  }
  link(mineId: string, targetId: string): Promise<InsteadPair & { joint: Joint }> { return this.call("POST", `/submissions/${encodeURIComponent(mineId)}/link`, insteadSchema.extend({ joint: jointSchema }), { target: targetId }); }
  instead(mineId: string, targetId: string): Promise<InsteadPair> { return this.call("POST", `/submissions/${encodeURIComponent(mineId)}/instead`, insteadSchema, { target: targetId }); }
  undoInstead(mineId: string, targetId: string): Promise<InsteadPair> { return this.call("DELETE", `/submissions/${encodeURIComponent(mineId)}/instead?${new URLSearchParams({ target: targetId })}`, insteadSchema); }
  list(): Promise<Submission[]> { return this.call("GET", "/submissions", z.array(submissionSchema)).then((l) => l.map(atItsOwnSize)); }
  add(s: Submission): Promise<Submission> { return this.call("POST", "/submissions", submissionSchema, s).then(atItsOwnSize); }
  update(s: Submission): Promise<Submission> { return this.call("PUT", `/submissions/${s.id}`, submissionSchema, s).then(atItsOwnSize); }
  async remove(id: string): Promise<void> { await this.call("DELETE", `/submissions/${id}`, null); }
  /** Admin mode (44-remove-as-admin.py): the server asks who I am on each call, so anyone else gets a 403 here. */
  async adminDelete(id: string): Promise<void> { await this.call("DELETE", `/admin/submissions/${encodeURIComponent(id)}`, null); }
  adminRestore(id: string): Promise<Submission> { return this.call("POST", `/admin/submissions/${encodeURIComponent(id)}/restore`, submissionSchema).then(atItsOwnSize); }
  /** A vote says where it ends up (+, − or none), and the API answers a repeat as the first (it replaces this voter's
   *  vote on the proposal), so a try that fails for the moment (a dropped connection, no answer, a 5xx, a 429) is sent
   *  again, twice at most, before the page says so and puts the vote back. A refusal (a 4xx) is not. */
  vote(id: string, _voterId: string, dir: 1 | -1 | 0): Promise<Submission> {
    return retrying(() => this.call("POST", `/submissions/${id}/vote`, submissionSchema, { dir }), { tries: 3, baseMs: 400 }).then(atItsOwnSize);
  }
}
