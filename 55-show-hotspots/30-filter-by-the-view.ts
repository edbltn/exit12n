// The views of the placed proposals, set by the toolbar's two switches (Mine, Others') and kept between visits.
// The switches choose which drawings show, never the hotspots (the lead, 2026-11-04): the heat and the clusters are always
// found from everyone's drawings, mine and my votes included, inside the clusters the finder scores as emerging consensus
// (48-score-the-consensus: enough voters, little conflict), and they show only while Others' is on (filterThePair's
// `showsHotspots`). Both on: others' drawings in full inside those clusters, the rest of theirs faint, mine in full. Only
// Mine: only the drawings I made or voted on, in full, and no hotspots. Only Others': the same as both on with the drawings
// I made hidden. Both off: nothing. One filter drives both the drawing step (each drawing's look) and the hotspot layer
// (the rows the finder gets, and whether it shows). filterTheView is the two older single views the pair is built from.
import { z } from "zod";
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

/** The toolbar's two switches: my drawings and votes, everyone else's. Both on by default. */
export interface ViewPair { mine: boolean; others: boolean }
export const BOTH_ON: ViewPair = { mine: true, others: true };

/** The pair kept between visits (both on when nothing, or nonsense, is kept); the old single choice is read as its pair:
 *  "mine" only Mine, "others" (the old default) both on. */
const KeptPair = z.object({ mine: z.boolean(), others: z.boolean() });
export function keptPair(): ViewPair {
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
  try { localStorage.setItem(VIEW_KEY, JSON.stringify({ mine: p.mine, others: p.others })); } catch { /* a private window */ }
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
  /** Whether the hotspots (heat, outlines, labels, the leaderboard's clusters) show. */
  showsHotspots: boolean;
}

/** The filter for a view, from every drawing on the map and the finder's result over all of them. */
export function filterTheView(mode: ViewMode, subs: readonly Submission[], me: Me | null, all: HotspotResult | null): ViewFilter {
  const mine = (s: Pick<Submission, "authorId" | "votes">) => !!me && isMineRow(s, me);
  if (mode === "mine") {
    return { mode, outside: "hidden", lookOf: (s) => (mine(s) ? "full" : "hidden"), heatRows: subs.filter(mine), showsHotspots: true };
  }
  const inside = new Set<string>();
  for (const h of all?.hotspots ?? []) if (h.emerging) for (const id of h.allocatedIds) inside.add(id);
  return {
    mode,
    outside: OUTSIDE,
    lookOf: (s) => (inside.has(s.id) ? "full" : mine(s) ? "faint" : OUTSIDE),
    heatRows: subs.filter((s) => inside.has(s.id)),
    showsHotspots: true,
  };
}

/** A look as the drawing step's opacity: 1 full, FAINT_OPACITY faint, 0 hidden. */
export function opacityOfLook(look: Look): number {
  return look === "full" ? 1 : look === "faint" ? FAINT_OPACITY : 0;
}

/** The filter for the toolbar's pair. The heat's rows are the Others' view's over every drawing, mine and my votes
 *  included, whatever the pair; the hotspots show only while Others' is on. Both on: the Others' view's looks with my own
 *  drawings always in full; only Mine: the Mine view's looks; only Others': both on's looks with the drawings I made
 *  hidden; both off: nothing shown. */
export function filterThePair(pair: ViewPair, subs: readonly Submission[], me: Me | null, all: HotspotResult | null): ViewFilter {
  const drewIt = (s: Pick<Submission, "authorId">) => !!me && s.authorId === me.authorId;
  const everyone = filterTheView("others", subs, me, all);
  const heat = { heatRows: everyone.heatRows, showsHotspots: pair.others };
  if (pair.mine && pair.others) return { ...everyone, ...heat, lookOf: (s) => (drewIt(s) ? "full" : everyone.lookOf(s)) };
  if (pair.mine) return { ...filterTheView("mine", subs, me, all), ...heat };
  if (!pair.others) return { mode: "others", outside: "hidden", lookOf: () => "hidden", ...heat };
  return { ...everyone, ...heat, lookOf: (s) => (drewIt(s) ? "hidden" : everyone.lookOf(s)) };
}
