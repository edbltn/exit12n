// The final map's selection, read only, for the results page at https://exit12n.org/results/ (Eric's addendum, 11/21:
// "must show exactly the proposals /final/ shows ... must not recompute them a second way"). Built on its own as
// final/top-proposals.js beside the page (47-show-the-final-map/35-build-the-module.config.ts): one function,
//
//   import { topProposals } from "https://exit12n.org/final/top-proposals.js";
//   const map = await topProposals();   // { selected, rows: [{ id, title, ... }], at, api, ... }
//
// which reads the proposals from the votes API (GET /submissions, nothing else), runs 10's finalMapOf, the function the
// page runs, and places the rows on final-ground.json (beside it): the ramp and the land cover.
import { z } from "zod";
import { atItsOwnSize } from "@vote-on-proposals/10-define-proposal-types";
import { submissionSchema } from "@vote-on-proposals/20-describe-a-submission";
import { finalMapOf, type CoverGrid, type FinalGround, type FinalMap, type FinalSubmission } from "./10-choose-the-final-map";

/** The feed as the page reads it (15-ask-the-votes-api): the same schema and the same sizes, so the same footprints. */
export function asThePageReadsIt(feed: unknown): FinalSubmission[] { return z.array(submissionSchema).parse(feed).map(atItsOwnSize); }

/** The votes API the build names (VITE_API_URL: production's for exit12n.org). */
export const BUILT_API: string = ((import.meta.env?.VITE_API_URL as string | undefined) ?? "").replace(/\/$/, "");

/** final-ground.json as written (40-write-the-final-files): the cover grid's cells as runs [class, count, class, count, …]. */
export interface EncodedGround { origin: FinalGround["origin"]; ramp: FinalGround["ramp"]; cover: Omit<CoverGrid, "cells"> & { runs: number[] } }

export function encodeCover(grid: CoverGrid): EncodedGround["cover"] {
  const runs: number[] = [];
  for (let i = 0; i < grid.cells.length;) {
    let j = i;
    while (j < grid.cells.length && grid.cells[j] === grid.cells[i]) j++;
    runs.push(grid.cells[i]!, j - i);
    i = j;
  }
  const { cells: _cells, ...rest } = grid;
  return { ...rest, runs };
}

export function decodeGround(g: EncodedGround): FinalGround {
  const { runs, ...rest } = g.cover;
  const cells = new Uint8Array(rest.cols * rest.rows);
  let at = 0;
  for (let k = 0; k < runs.length; k += 2) { cells.fill(runs[k]!, at, at + runs[k + 1]!); at += runs[k + 1]!; }
  if (at !== cells.length) throw new Error(`final-ground.json: ${at} cells for a ${rest.cols} x ${rest.rows} grid`);
  return { origin: g.origin, ramp: g.ramp, cover: { ...rest, cells } };
}

export interface TopProposals extends FinalMap {
  /** When the proposals were read (ISO). */
  at: string;
  /** The votes API they were read from. */
  api: string;
  /** Whether the ramp and land cover came with them (final-ground.json beside the module answered). */
  placed: boolean;
}

/** The final map now: the proposals read from the API, the selection and its rows by the page's own function. */
export async function topProposals(opts: { api?: string; ground?: FinalGround | null; fetch?: typeof fetch } = {}): Promise<TopProposals> {
  const get = opts.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const api = (opts.api ?? BUILT_API).replace(/\/$/, "");
  if (!api) throw new Error("topProposals: no votes API (pass { api })");
  const groundP = opts.ground !== undefined ? Promise.resolve(opts.ground)
    : get(new URL("./final-ground.json", import.meta.url).href).then((r) => (r.ok ? r.json().then((g: EncodedGround) => decodeGround(g)) : null), () => null);
  const at = new Date().toISOString();
  const subs = await get(`${api}/submissions`).then((r) => { if (!r.ok) throw new Error(`GET ${api}/submissions: ${r.status}`); return r.json().then(asThePageReadsIt); });
  const ground = await groundP;
  return { at, api, placed: !!ground, ...finalMapOf(subs, ground) };
}
