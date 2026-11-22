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
  /** A removal is the kind it is drawn as, so a removal of a road is a path (true, the default:
   *  REMOVALS_KEEP_THEIR_KIND), or neither kind, so it competes with paths and objects alike (false). */
  removalsKeepTheirKind?: boolean;
}

/** The three switches that decide which pairs may compete at all (the overlap decides the rest). One value of them
 *  travels with each run, so the conflict graph, the pair check and the collision check read the same rule. */
export interface ConflictRules {
  removalsExempt: boolean;
  pathsAndObjectsCompete: boolean;
  removalsKeepTheirKind: boolean;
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

/** Which kind a removal is. A remove-<kind> is drawn on the footprint of the thing it removes: a road, or a walk path, as
 *  the line it is (a path), a tree, a court or a building as the circle or square it is (an object). With this on a
 *  removal competes only with its own kind, so a removed road stands beside a plaza built on its strip and loses only
 *  to another path or removal of the road. false makes a removal neither kind: it competes with paths and objects
 *  alike, as it did at 18:38 on 11/21. */
export const REMOVALS_KEEP_THEIR_KIND = true;

export const DEFAULT_TOP_OPTIONS: ResolvedOptions = {
  theta: 0.1,
  phaseVotes: "upto",
  ghosts: "after",
  phases: "stack",
  budget: 5000,
  split: true,
  removalsExempt: REMOVALS_STAND_ASIDE,
  pathsAndObjectsCompete: PATHS_AND_OBJECTS_COMPETE,
  removalsKeepTheirKind: REMOVALS_KEEP_THEIR_KIND,
};

/** The conflict rules of some options, the defaults where they say nothing. */
export function conflictRulesOf(o: Pick<TopOptions, "removalsExempt" | "pathsAndObjectsCompete" | "removalsKeepTheirKind"> = {}): ConflictRules {
  return {
    removalsExempt: o.removalsExempt ?? DEFAULT_TOP_OPTIONS.removalsExempt,
    pathsAndObjectsCompete: o.pathsAndObjectsCompete ?? DEFAULT_TOP_OPTIONS.pathsAndObjectsCompete,
    removalsKeepTheirKind: o.removalsKeepTheirKind ?? DEFAULT_TOP_OPTIONS.removalsKeepTheirKind,
  };
}

/** The one rule that says whether two proposals may compete at all (when they overlap by more than theta they then
 *  do). A path and an object never do; a removal is the kind it is drawn as; with removals standing aside a removal
 *  never does. */
export function mayCompete(a: Pick<TopProposal, "kind" | "removal">, b: Pick<TopProposal, "kind" | "removal">, rules: ConflictRules): boolean {
  if (rules.removalsExempt && (a.removal || b.removal)) return false;
  if (rules.pathsAndObjectsCompete || a.kind === b.kind) return true;
  // a path against an object: unless a removal that is neither kind is one of them
  return !rules.removalsKeepTheirKind && (!!a.removal || !!b.removal);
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
