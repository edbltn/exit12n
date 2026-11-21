// The final map's three calls to the votes API, the ones production has always served: the proposals (GET
// /submissions), who this browser counts as (GET /me: the author id and the counting id), and a vote (POST
// /submissions/{id}/vote with {dir}). Each carries the browser's voter id (X-Voter-Id, the editor's own) and nothing
// else: no sign-in session (production's API does not take one, and its CORS refuses the header), no name.
import { z } from "zod";
import { atItsOwnSize } from "@vote-on-proposals/10-define-proposal-types";
import { submissionSchema, type Submission } from "@vote-on-proposals/20-describe-a-submission";
import { HttpError, FETCH_TIMEOUT_MS } from "@vote-on-proposals/40-store-through-the-api";

export interface Ids { authorId: string; countingId: string }
const idsSchema = z.object({ authorId: z.string(), countingId: z.string() }).passthrough();

export class FinalApi {
  constructor(private readonly base: string, private readonly voterId: string, private readonly fetchImpl: typeof fetch = (...a) => fetch(...a)) {}

  private async call<T>(method: "GET" | "POST", path: string, schema: z.ZodType<T, z.ZodTypeDef, unknown>, body?: unknown): Promise<T> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
    try {
      const headers: Record<string, string> = body === undefined ? { "X-Voter-Id": this.voterId } : { "Content-Type": "application/json", "X-Voter-Id": this.voterId };
      const r = await this.fetchImpl(this.base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: ctl.signal });
      if (!r.ok) throw new HttpError(`${method} ${path}`, r.status, await r.text());
      return schema.parse(await r.json());
    } finally { clearTimeout(timer); }
  }

  list(): Promise<Submission[]> { return this.call("GET", "/submissions", z.array(submissionSchema)).then((l) => l.map(atItsOwnSize)); }
  async me(): Promise<Ids> { const m = await this.call("GET", "/me", idsSchema); return { authorId: m.authorId, countingId: m.countingId }; }
  /** The vote counts under the API's own word for who this is (the voter id header); the store interface's voterId is
   *  not sent. */
  vote(id: string, _voterId: string, dir: 1 | -1 | 0): Promise<Submission> {
    return this.call("POST", `/submissions/${encodeURIComponent(id)}/vote`, submissionSchema, { dir }).then(atItsOwnSize);
  }
}
