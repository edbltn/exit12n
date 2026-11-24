import { describe, expect, it } from "vitest";
import type { TopGhost, TopProposal, TopVote } from "./05-define-the-contract";
import { chooseTopMap, topInputOf, type FeedSubmission } from "./00-choose-the-top-map";
import { OverlapTable } from "./10-measure-the-overlaps";
import { finalTurnOf } from "./25-find-the-final-turn";
import { randomMap } from "./check-it-works/05-make-random-maps";
import feed from "./fixtures/production-2026-11-21.json";

/** Production's 104 proposals of 11/21 (voter and author hashes replaced), as the API serves them. */
const production = (feed as unknown as (FeedSubmission & { lengthM?: number | null })[]).map((s) => ({ ...s, lengthM: s.lengthM ?? undefined }));
/** The static final map's own call (47-show-the-final-map/10 on branch final-map-2026-11-21): past every phase, pooled. */
const staticFinal = (proposals: readonly TopProposal[], votes: readonly TopVote[], ghosts: readonly TopGhost[]) =>
  chooseTopMap(proposals, votes, ghosts, { phase: Number.MAX_SAFE_INTEGER, phaseVotes: "upto", ghosts: "after", phases: "pool", overlaps: new OverlapTable() });

const at = (id: string, phase: number): TopProposal => ({ id, createdAt: phase, phase, kind: "point", shape: "square", widthM: 2, coords: [[10 * phase, 0, 0]], removal: false, geometryKey: id });

describe("the final turn: the turn past every placement and every vote", () => {
  it("is 0 with nothing placed, and one past the last placement", () => {
    expect(finalTurnOf([], [], [])).toBe(0);
    expect(finalTurnOf([at("a", 0)], [], [])).toBe(1);
    expect(finalTurnOf([at("a", 0), at("b", 3)], [], [])).toBe(4);
  });
  it("reaches the latest vote and the latest joint vote", () => {
    const vote: TopVote = { userId: "u", proposalId: "a", dir: 1, phase: 6 };
    const joint: TopGhost = { userId: "u", proposalId: "a", jointId: "j", members: ["a", "b"], phase: 9 };
    expect(finalTurnOf([at("a", 0)], [vote], [])).toBe(6);
    expect(finalTurnOf([at("a", 0)], [vote], [joint])).toBe(9);
  });
  it("is the turn the top map itself calls the last (its maxPhase), so the two never drift apart", () => {
    const { proposals, votes, ghosts } = randomMap(7, 40, { phases: 5 });
    const end = finalTurnOf(proposals, votes, ghosts);
    expect(chooseTopMap(proposals, votes, ghosts, { viewerId: "nobody", viewerOwnIds: [], phase: 0, overlaps: new OverlapTable() }).maxPhase).toBe(end);
  });
});

describe("the map at the final turn (Vote mode)", () => {
  it("considers every proposal and counts every vote, whoever looks: a newcomer's map is the last placer's", () => {
    const { proposals, votes, ghosts } = randomMap(11, 60, { phases: 6 });
    const end = finalTurnOf(proposals, votes, ghosts);
    const newcomer = chooseTopMap(proposals, votes, ghosts, { viewerId: "nobody", viewerOwnIds: [], phase: end, overlaps: new OverlapTable() });
    const author = chooseTopMap(proposals, votes, ghosts, { viewerId: proposals[0]!.authorId ?? "u0", viewerOwnIds: [proposals[0]!.id], phase: end, overlaps: new OverlapTable() });
    expect(Object.keys(newcomer.scores).length).toBe(proposals.length);
    expect(newcomer.selected).toEqual(author.selected);
    expect(newcomer.scores).toEqual(author.scores);
  });
  it("is the static final map's choice on random maps with phases and joint votes", () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const { proposals, votes, ghosts } = randomMap(seed, 50, { phases: 4 });
      const top = chooseTopMap(proposals, votes, ghosts, { viewerId: "nobody", viewerOwnIds: [], phase: finalTurnOf(proposals, votes, ghosts), overlaps: new OverlapTable() });
      expect([...top.selected].sort(), `seed ${seed}`).toEqual([...staticFinal(proposals, votes, ghosts).selected].sort());
    }
  });
  it("is the static final map's choice on production's proposals of 11/21: 77 of 104", () => {
    const { proposals, votes, ghosts } = topInputOf(production, []);
    const final = staticFinal(proposals, votes, ghosts);
    expect(final.selected.length).toBe(77);
    for (const viewerId of ["p1", "nobody"]) {
      const top = chooseTopMap(proposals, votes, ghosts, { viewerId, viewerOwnIds: [], phase: finalTurnOf(proposals, votes, ghosts), overlaps: new OverlapTable() });
      expect([...top.selected].sort(), viewerId).toEqual([...final.selected].sort());
    }
  });
});
