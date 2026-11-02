// The two views of the placed proposals, chosen in the Layers popover and kept between visits.
// Mine: only the drawings I made or voted on, and the heat only from them. Others': others'
// drawings inside the clusters the finder scores as emerging consensus (48-score-the-consensus:
// enough voters, little conflict), the rest of theirs faint, mine faint unless they are part of
// one; the heat only from the drawings inside those clusters. One filter drives both the
// drawing step (each drawing's look) and the hotspot layer (the rows the finder gets).
import type { HotspotResult } from "@find-hotspots/00-find-hotspots";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";

export type ViewMode = "mine" | "others";
/** How the drawing step shows a drawing: as it is, at a low opacity, or not at all. */
export type Look = "full" | "faint" | "hidden";
export interface Me { authorId: string; voterId: string }

/** Where the choice is kept between visits; Others' when nothing (or nonsense) is kept. */
export const VIEW_KEY = "exit12n.layers.view";
/** Others' drawings outside every emerging cluster, in the Others' view: faint, so a new idea can still be found and voted up. */
export const OUTSIDE: Look = "faint";
/** The opacity a faint drawing is painted at (its footprint on the ground and its object). */
export const FAINT_OPACITY = 0.15;

export function keptView(): ViewMode {
  try { return localStorage.getItem(VIEW_KEY) === "mine" ? "mine" : "others"; } catch { return "others"; }
}
export function rememberView(mode: ViewMode): void {
  try { localStorage.setItem(VIEW_KEY, mode); } catch { /* a private window */ }
}

/** Mine: I drew it, or I have a vote on it. */
export function isMineRow(s: Pick<Submission, "authorId" | "votes">, me: Me): boolean {
  return s.authorId === me.authorId || s.votes.some((v) => v.voterId === me.voterId);
}

export interface ViewFilter {
  mode: ViewMode;
  /** The look of others' drawings outside the emerging clusters (Others'). */
  outside: Look;
  /** How the drawing step shows a drawing (one the finder has not seen yet is judged by whose it is). */
  lookOf(s: Pick<Submission, "id" | "authorId" | "votes">): Look;
  /** The drawings the heat and the clusters are found from. */
  heatRows: Submission[];
}

/** The filter for a view, from every drawing on the map and the finder's result over all of them. */
export function filterTheView(mode: ViewMode, subs: readonly Submission[], me: Me | null, all: HotspotResult | null): ViewFilter {
  const mine = (s: Pick<Submission, "authorId" | "votes">) => !!me && isMineRow(s, me);
  if (mode === "mine") {
    return { mode, outside: "hidden", lookOf: (s) => (mine(s) ? "full" : "hidden"), heatRows: subs.filter(mine) };
  }
  const inside = new Set<string>();
  for (const h of all?.hotspots ?? []) if (h.emerging) for (const id of h.allocatedIds) inside.add(id);
  return {
    mode,
    outside: OUTSIDE,
    lookOf: (s) => (inside.has(s.id) ? "full" : mine(s) ? "faint" : OUTSIDE),
    heatRows: subs.filter((s) => inside.has(s.id)),
  };
}

/** A look as the drawing step's opacity: 1 full, FAINT_OPACITY faint, 0 hidden. */
export function opacityOfLook(look: Look): number {
  return look === "full" ? 1 : look === "faint" ? FAINT_OPACITY : 0;
}
