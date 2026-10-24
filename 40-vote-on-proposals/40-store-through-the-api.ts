// The SubmissionStore backed by the votes API (50-serve-the-votes.py): proxied by Vite at
// /api in dev, at VITE_API_URL in a build. Every reply is parsed against its schema, so a
// changed API fails here, loudly, with the route and the field.
import { z } from "zod";
import { parseAs } from "@show-the-ground/15-read-the-data-files";
import { submissionSchema, type Submission, type SubmissionStore } from "./20-describe-a-submission";

/** The votes API: VITE_API_URL when the build names one (a separate host), else /api under the base path. */
export const API_BASE: string = ((import.meta.env.VITE_API_URL as string | undefined) || `${import.meta.env.BASE_URL}api`).replace(/\/$/, "");

const meSchema = z.object({ authorId: z.string(), countingId: z.string() });

export class ApiStore implements SubmissionStore {
  constructor(private voterId: string, private base = API_BASE) {}
  private async call<T>(method: string, path: string, schema: z.ZodType<T, z.ZodTypeDef, unknown> | null, body?: unknown): Promise<T> {
    const r = await fetch(this.base + path, {
      method, headers: { "Content-Type": "application/json", "X-Voter-Id": this.voterId }, body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${(await r.text()).slice(0, 200)}`);
    if (!schema || r.status === 204) return undefined as T;
    return parseAs(schema, await r.json(), `${method} ${path}`);
  }
  /** The server-side author id (a hash of the voter id). */
  me(): Promise<{ authorId: string; countingId: string }> { return this.call("GET", "/me", meSchema); }
  list(): Promise<Submission[]> { return this.call("GET", "/submissions", z.array(submissionSchema)); }
  add(s: Submission): Promise<Submission> { return this.call("POST", "/submissions", submissionSchema, s); }
  update(s: Submission): Promise<Submission> { return this.call("PUT", `/submissions/${s.id}`, submissionSchema, s); }
  async remove(id: string): Promise<void> { await this.call("DELETE", `/submissions/${id}`, null); }
  vote(id: string, _voterId: string, dir: 1 | -1 | 0): Promise<Submission> { return this.call("POST", `/submissions/${id}/vote`, submissionSchema, { dir }); }
}
