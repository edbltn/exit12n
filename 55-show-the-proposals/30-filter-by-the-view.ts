// The views of the placed proposals, set by the toolbar's two switches (Mine, Others') and kept between visits.
// The switches choose which drawings show, and nothing else: others' drawings show in full wherever they are, mine in
// full. Both on: everything. Only Mine: the drawings I made or voted on. Only Others': the same as both on with the
// drawings I made hidden. Both off: nothing. The drawing step reads each drawing's look from this one filter.
import { z } from "zod";
import { FINAL } from "@vote-on-proposals/16-show-only-the-top";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";

/** The old single choice of the checks: "mine" is only Mine on, "others" both on. */
export type ViewMode = "mine" | "others";
/** How the drawing step shows a drawing: as it is, or not at all. */
export type Look = "full" | "hidden";
export interface Me { authorId: string; voterId: string }

/** Where the choice is kept between visits (the pair; an old single choice, "mine" or "others", is read as its pair). */
export const VIEW_KEY = "exit12n.layers.view";

/** The toolbar's two switches: my drawings and votes, everyone else's. Both on by default. */
export interface ViewPair { mine: boolean; others: boolean }
export const BOTH_ON: ViewPair = { mine: true, others: true };

/** The pair kept between visits (both on when nothing, or nonsense, is kept); the old single choice is read as its pair:
 *  "mine" only Mine, "others" (the old default) both on. */
const KeptPair = z.object({ mine: z.boolean(), others: z.boolean() });
export function keptPair(): ViewPair {
  if (FINAL) return { ...BOTH_ON };   // the final map opens with everything it shows, whatever /map/ kept (40/16)
  try {
    const v = localStorage.getItem(VIEW_KEY);
    if (v === "mine") return { mine: true, others: false };
    if (!v || v === "others") return { ...BOTH_ON };
    const p = KeptPair.safeParse(JSON.parse(v));
    if (p.success) return { mine: p.data.mine, others: p.data.others };
  } catch { /* no storage, or nonsense kept */ }
  return { ...BOTH_ON };
}
export function rememberPair(p: ViewPair): void {
  if (FINAL) return;
  try { localStorage.setItem(VIEW_KEY, JSON.stringify({ mine: p.mine, others: p.others })); } catch { /* a private window */ }
}

/** Mine: I drew it, or I have a vote on it. */
export function isMineRow(s: Pick<Submission, "authorId" | "votes">, me: Me): boolean {
  return s.authorId === me.authorId || s.votes.some((v) => v.voterId === me.voterId);
}

export interface ViewFilter {
  /** How the drawing step shows a drawing. */
  lookOf(s: Pick<Submission, "id" | "authorId" | "votes">): Look;
}

/** A look as the drawing step's opacity: 1 full, 0 hidden. */
export function opacityOfLook(look: Look): number {
  return look === "full" ? 1 : 0;
}

/** The filter for the toolbar's pair. Both on: every drawing in full. Only Mine: the drawings I made or voted on. Only
 *  Others': every drawing but the ones I made (one I only voted on is someone else's). Both off: none. */
export function filterThePair(pair: ViewPair, me: Me | null): ViewFilter {
  const drewIt = (s: Pick<Submission, "authorId">) => !!me && s.authorId === me.authorId;
  if (pair.mine && pair.others) return { lookOf: () => "full" };
  if (pair.mine) return { lookOf: (s) => (me && isMineRow(s, me) ? "full" : "hidden") };
  if (pair.others) return { lookOf: (s) => (drewIt(s) ? "hidden" : "full") };
  return { lookOf: () => "hidden" };
}
