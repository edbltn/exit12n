// The public contract of 45-choose-the-top-map (contract.md section 5): what the app hands in, what it gets back, and
// every switch with its default. README.md explains each one; plan.md section 5 is the definition this code follows.
//
// Coordinates are local east-north-up metres (20-show-the-ground/10-measure-in-metres.ts); only plan view (x, y) is
// used. Pure data in and out: no DOM, no clock, no randomness and nothing about who is looking beyond the turn and
// their own proposals, so any input order, and any visitor at the same turn on the same data, gets the same result.

import type { GhostRule, PhaseRule, PhaseVotes } from "../20-show-the-ground/12-know-the-area";
import type { OverlapTable } from "./10-measure-the-overlaps";

export type { GhostRule, PhaseRule, PhaseVotes };
export type XY = [number, number];

export interface TopProposal {
  id: string;
  createdAt: number;
  authorId?: string;
  /** The zero-based phase before placement. */
  phase: number;
  kind: "point" | "line";
  /** Points only; absent is a circle. */
  shape?: "circle" | "square";
  /** A circle's diameter, a square's side (a rectangle's X extent), a line's width, in metres. */
  widthM: number;
  /** A rectangle: its length along the turned Y axis. Squares only. */
  lengthM?: number;
  /** Squares: degrees clockwise from north. */
  rotationDeg?: number;
  /** A point: its centre (the first coordinate). A line: its path. A move: where the thing would go. */
  coords: readonly (readonly [number, number, number])[];
  /** What it is called (its own name, else its type's), compared without case or outer spaces: two proposals with one
   *  name never conflict (SAME_NAME_PROPOSALS_COMPETE). Absent: it has no name to share. */
  name?: string;
  /** A remove-<kind>: competes for its footprint like any other proposal (unless REMOVALS_STAND_ASIDE). */
  removal: boolean;
  /** Changes whenever the footprint does (the overlap cache's key with the id). */
  geometryKey: string;
}

/** One direct vote: a + or a −, stamped with the voter's phase when cast. */
export interface TopVote {
  userId: string;
  proposalId: string;
  dir: 1 | -1;
  phase: number;
}

/** One conditional (ghost) + vote: userId voted for jointId's members together, this one among them. */
export interface TopGhost {
  userId: string;
  proposalId: string;
  jointId: string;
  members: readonly string[];
  phase: number;
}

export interface TopOptions {
  /** R3–R5: own proposals and others from earlier phases, ranked by votes up to this turn. */
  viewerId?: string;
  viewerOwnIds?: readonly string[];
  /** The phase to show; default the highest phase of a proposal with a counted + vote (K). */
  phase?: number;
  /** Two proposals conflict when they overlap by more than theta × the smaller one's area. Default 0.10. */
  theta?: number;
  /** (a) A vote counts for phase j when its phase is at most j (`upto`, default) or exactly j (`exact`). */
  phaseVotes?: PhaseVotes;
  /** (b) A ghost vote counts once another member of its joint is selected (`after`, default), or from the start. */
  ghosts?: GhostRule;
  /** (c) `stack` (default): phase by phase, each on top of the last. `pool`: every proposal up to the phase at once. */
  phases?: PhaseRule;
  /** Branch points the tie search may expand per run before it falls back to the deterministic choice. Default 5000. */
  budget?: number;
  /** A warm table kept by the caller across runs. Default: one kept by this module. */
  overlaps?: OverlapTable;
  /** Solve each part of the conflict graph that no joint links on its own. Exact; off only to test that it is. */
  split?: boolean;
  /** Removals conflict with nothing (true) or compete for their footprint like everything else (false, the default:
   *  REMOVALS_STAND_ASIDE). */
  removalsExempt?: boolean;
  /** A path (a drawn line) and an object (a placed square or circle) compete when their footprints overlap (true) or
   *  never do (false, the default: PATHS_AND_OBJECTS_COMPETE). */
  pathsAndObjectsCompete?: boolean;
  /** A removal competes with other removals only, and shares the map with every path and object on its spot (true, the
   *  default: REMOVALS_ONLY_AMONG_THEMSELVES), or competes with everything that shares its footprint (false). */
  removalsOnlyAmongThemselves?: boolean;
  /** Two proposals with the same name compete when they overlap (true) or never do (false, the default:
   *  SAME_NAME_PROPOSALS_COMPETE). */
  sameNamesCompete?: boolean;
  /** A downvoted proposal (its direct votes, every turn counted, one count per person, below zero) competes like any
   *  other (true) or yields to everything it overlaps (false, the default: DOWNVOTED_PROPOSALS_BLOCK). */
  downvotedBlock?: boolean;
}

/** The three switches that decide which pairs may compete at all (the overlap decides the rest). One value of them
 *  travels with each run, so the conflict graph, the pair check and the collision check read the same rule. */
export interface ConflictRules {
  removalsExempt: boolean;
  pathsAndObjectsCompete: boolean;
  removalsOnlyAmongThemselves: boolean;
  sameNamesCompete: boolean;
}

export type ResolvedOptions = Required<Omit<TopOptions, "phase" | "overlaps" | "viewerId" | "viewerOwnIds">>;

/** Whether a removal (remove-road, remove-tree…) sits beside whatever shares its footprint. Until 11/21 it did ("a road
 *  taken away under a new plaza is the plaza's ground"), and the final map showed a remove-road under a boardwalk, a
 *  rain garden and a basketball court. Eric, 11/21 18:38: "Proposals that overlap / collide should be tiebroken", so a
 *  removal now competes like every other proposal and the search decides. true is the old rule, one line back. */
export const REMOVALS_STAND_ASIDE = false;

/** Whether a drawn path (a walkway, a lane, a crossing) and a placed object (a square, a model) can keep each other out
 *  of the top proposals when their footprints overlap. Eric, 11/21 19:54: "make it so paths and objects can't conflict
 *  with each other in the top proposal ranking": they cannot, whatever their footprints do. Path against path and
 *  object against object compete as before. true is the rule until then, one line back. */
export const PATHS_AND_OBJECTS_COMPETE = false;

/** Whom a removal competes with. Eric, 11/22 09:59: "Removals must not compete with paths or objects": removing a road
 *  is what invites a new object or a new lane in its place, so a removal shares the map with whatever stands on its spot,
 *  and only another removal of the same ground keeps it out. Eric, 11/22 11:10: the same in the live app, not only on
 *  /final/. false makes a removal compete with everything, as at 18:38 on 11/21. */
export const REMOVALS_ONLY_AMONG_THEMSELVES = true;

/** Whether two proposals with the same name keep each other out. Eric, 11/22 10:25: "Same name never conflicts": two
 *  boardwalks that share 84 % of a strip both show, as do two "Close it to cars". The name is the proposal's own label
 *  when it has one (create-your-own, a removal's words), else its type's label (40-vote-on-proposals/10 nameOf).
 *  true is the rule before, one line back. */
export const SAME_NAME_PROPOSALS_COMPETE = false;

/** Whether a downvoted proposal can keep another off the map. Eric, 11/22 11:10: "a downvoted proposal never blocks a new
 *  placement at all". Downvoted: its direct votes, every turn counted whatever turn is viewed, one count per person (a
 *  person's votes sum to their sign), come to below zero; a joint vote is not counted, and zero is not downvoted. Such a
 *  proposal is placed last, only where nothing else is: it still shows on free ground, and it yields to everything it
 *  overlaps. (A proposal with no + left, withdrawn or hidden, scores at most zero and was never placed unless linked
 *  support was pending; it is downvoted only when a − is left on it.) true is the rule before, one line back. */
export const DOWNVOTED_PROPOSALS_BLOCK = false;

export const DEFAULT_TOP_OPTIONS: ResolvedOptions = {
  theta: 0.1,
  phaseVotes: "upto",
  ghosts: "after",
  phases: "stack",
  budget: 5000,
  split: true,
  removalsExempt: REMOVALS_STAND_ASIDE,
  pathsAndObjectsCompete: PATHS_AND_OBJECTS_COMPETE,
  removalsOnlyAmongThemselves: REMOVALS_ONLY_AMONG_THEMSELVES,
  sameNamesCompete: SAME_NAME_PROPOSALS_COMPETE,
  downvotedBlock: DOWNVOTED_PROPOSALS_BLOCK,
};

/** The conflict rules of some options, the defaults where they say nothing. */
export function conflictRulesOf(o: Pick<TopOptions, "removalsExempt" | "pathsAndObjectsCompete" | "removalsOnlyAmongThemselves" | "sameNamesCompete"> = {}): ConflictRules {
  return {
    removalsExempt: o.removalsExempt ?? DEFAULT_TOP_OPTIONS.removalsExempt,
    pathsAndObjectsCompete: o.pathsAndObjectsCompete ?? DEFAULT_TOP_OPTIONS.pathsAndObjectsCompete,
    removalsOnlyAmongThemselves: o.removalsOnlyAmongThemselves ?? DEFAULT_TOP_OPTIONS.removalsOnlyAmongThemselves,
    sameNamesCompete: o.sameNamesCompete ?? DEFAULT_TOP_OPTIONS.sameNamesCompete,
  };
}

/** The one rule that says whether two proposals may compete at all (when they overlap by more than theta they then
 *  do). Two with the same name never do. A removal competes with removals only; a path and an object never compete;
 *  path against path and object against object do. With removals standing aside a removal never competes. Votes do not
 *  enter here: a downvoted proposal's yielding is the chooser's (00, DOWNVOTED_PROPOSALS_BLOCK). */
export function mayCompete(a: Pick<TopProposal, "kind" | "removal" | "name">, b: Pick<TopProposal, "kind" | "removal" | "name">, rules: ConflictRules): boolean {
  if (!rules.sameNamesCompete && a.name !== undefined && a.name === b.name) return false;
  if (a.removal || b.removal) {
    if (rules.removalsExempt) return false;
    if (rules.removalsOnlyAmongThemselves) return !!a.removal && !!b.removal;
  }
  return rules.pathsAndObjectsCompete || a.kind === b.kind;
}

export interface TopResult {
  /** In the order placed. */
  selected: string[];
  /** Every proposal considered at the phase: its final score (direct counted + inherited). */
  scores: Record<string, number>;
  /** How many of that score are inherited joint votes. */
  inherited: Record<string, number>;
  /** The tie search ran out of budget and took the fallback somewhere (the Top list then says so). */
  approximate: boolean;
  /** How many times the search had to branch on a tie (step 5). */
  branchPoints: number;
  /** The phase shown. */
  phase: number;
  /** K: the highest phase there is (for the stepper). */
  maxPhase: number;
}
