import { describe, expect, it, vi } from "vitest";
import { chooseSuggestions, type SuggestionInput } from "./67-choose-the-suggestions";
const make = (): SuggestionInput => ({ visible: [], areas: [], currentAreaIds: [], vote: vi.fn(), visitArea: vi.fn(), takeInstead: vi.fn(), link: vi.fn() });
describe("chooseSuggestions", () => {
  it("puts the most voted visible proposal first, including zero votes", async () => {
    const input = { ...make(), visible: [{ id: "a", name: "Bench", votes: 0 }, { id: "b", name: "Tree", votes: 3 }] };
    const [s] = chooseSuggestions(input); expect(s?.kind).toBe("vote-top-visible"); expect(s?.proposalIds).toEqual(["b"]);
    await s?.run(); expect(input.vote).toHaveBeenCalledWith("b", 1);
    expect(chooseSuggestions({ ...input, visible: input.visible.slice(0, 1) })[0]?.proposalIds).toEqual(["a"]);
  });
  it("words the vote as Vote on <name> with + and − as its two options (the strip, Eric, 11/21)", async () => {
    const input = { ...make(), visible: [{ id: "b", name: "Tree", votes: 3 }] };
    const [s] = chooseSuggestions(input);
    expect(s).toMatchObject({ kind: "vote-top-visible", name: "Tree", title: "Vote on Tree" });
    await s?.run(); await s?.against?.();
    expect(input.vote).toHaveBeenNthCalledWith(1, "b", 1);   // + and − take the one vote path the proposal's own buttons take
    expect(input.vote).toHaveBeenNthCalledWith(2, "b", -1);
  });
  it("visits a different proposal-bearing indexed area only when none is visible", async () => {
    const input = { ...make(), currentAreaIds: ["here"], areas: [{ id: "here", name: "Here", proposalIds: ["a"], distanceM: 0 }, { id: "empty", name: "Empty", proposalIds: [], distanceM: 1 }, { id: "next", name: "Next", proposalIds: ["b"], distanceM: 20 }] };
    const [s] = chooseSuggestions(input); expect(s?.kind).toBe("go-elsewhere"); expect(s?.against).toBeUndefined(); expect(s).toMatchObject({ name: "Next", title: "Move to Next" }); await s?.run(); expect(input.visitArea).toHaveBeenCalledWith("next");
    expect(chooseSuggestions({ ...input, visible: [{ id: "a", name: "A", votes: 1, alreadyVoted: true }] })).toEqual([]);
  });
  it("offers replacement then linking in the same format with both directions in the card", async () => {
    const input = { ...make(), nearby: { mineId: "mine", targetId: "theirs", targetName: "Bench", distanceM: 2, targetVotes: 0, identical: true } };
    const suggestions = chooseSuggestions(input);
    expect(suggestions.map(s => s.kind)).toEqual(["vote-identical-instead", "link-my-vote"]);
    expect(suggestions[1]?.body).toContain("Your vote here is only cast if that proposal wins");
    expect(suggestions[1]?.body).toContain("if yours wins, your vote is cast on that one too");
    for (const s of suggestions) { expect(s.title && s.body && s.actionLabel && s.id).toBeTruthy(); await s.run(); }
    expect(input.link).toHaveBeenCalledWith("mine", "theirs"); expect(input.takeInstead).toHaveBeenCalledWith("mine", "theirs");
    expect(chooseSuggestions({ ...input, dismissedIds: suggestions.map(s => s.id) })).toEqual([]);
  });
});
