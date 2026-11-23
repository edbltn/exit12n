// The final turn (Eric, 11/23: "redo it as the final turn, showing all proposals so people can vote on everything"): the
// turn past every placement and every vote. A visitor's turn lets them see other people's proposals placed strictly
// before it and counts the votes cast up to it (00, "Viewer turns"), so at this turn every proposal is seen and every
// vote counts, whoever looks: the top map there is the final map. The top map reads the same number as the last turn
// there is (`maxPhase`), so the page's Vote mode and the chooser cannot drift apart. Pure.
import type { TopGhost, TopProposal, TopVote } from "./05-define-the-contract";

/** One past the last placement's turn, and at least the turn of the latest vote and the latest joint vote. 0 with
 *  nothing placed. */
export function finalTurnOf(
  proposals: Iterable<Pick<TopProposal, "phase">>,
  votes: Iterable<Pick<TopVote, "phase">>,
  ghosts: Iterable<Pick<TopGhost, "phase">>,
): number {
  let end = 0;
  for (const p of proposals) end = Math.max(end, (p.phase ?? 0) + 1);
  for (const v of votes) end = Math.max(end, v.phase);
  for (const g of ghosts) end = Math.max(end, g.phase);
  return end;
}
