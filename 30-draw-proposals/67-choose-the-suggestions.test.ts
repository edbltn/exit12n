import { describe, expect, it, vi } from "vitest";
import { chooseSuggestions, type SuggestionInput } from "./67-choose-the-suggestions";
const first = () => 0;
const make = (): SuggestionInput => ({ visible: [], areas: [], currentAreaIds: [], random: first, vote: vi.fn(), visitArea: vi.fn(), downvote: vi.fn(), link: vi.fn() });
describe("chooseSuggestions", () => {
  it("draws the vote suggestion from what is in view, whatever its votes, including zero votes", async () => {
    const input = { ...make(), visible: [{ id: "a", name: "Bench", votes: 0 }, { id: "b", name: "Tree", votes: 3 }] };
    const [s] = chooseSuggestions(input); expect(s?.kind).toBe("vote-in-view"); expect(s?.proposalIds).toEqual(["a"]);
    await s?.run(); expect(input.vote).toHaveBeenCalledWith("a", 1);
    expect(chooseSuggestions({ ...input, visible: input.visible.slice(1) })[0]?.proposalIds).toEqual(["b"]);
  });
  it("words the vote as Vote on <name> with + and − as its two options (the strip, Eric, 11/21)", async () => {
    const input = { ...make(), visible: [{ id: "b", name: "Tree", votes: 3 }] };
    const [s] = chooseSuggestions(input);
    expect(s).toMatchObject({ kind: "vote-in-view", name: "Tree", title: "Vote on Tree", body: "A proposal in view that you have not voted on. + backs it, − is against it." });
    await s?.run(); await s?.against?.();
    expect(input.vote).toHaveBeenNthCalledWith(1, "b", 1);   // + and − take the one vote path the proposal's own buttons take
    expect(input.vote).toHaveBeenNthCalledWith(2, "b", -1);
  });
});
const five = ["a", "b", "c", "d", "e"].map((id, i) => ({ id, name: id.toUpperCase(), votes: [0, 1, 7, 40, 900][i]! }));
const picked = (over: Partial<SuggestionInput>) => chooseSuggestions({ ...make(), visible: five, ...over })[0]?.proposalIds[0];
describe("the vote suggestion is drawn at random (Eric, 11/21: \"If it's a vote suggestion, please randomize it\")", () => {
  it("can draw the first, a middle and the last eligible proposal", () => {
    expect(picked({ random: () => 0 })).toBe("a");
    expect(picked({ random: () => 0.5 })).toBe("c");
    expect(picked({ random: () => 0.999999 })).toBe("e");
  });
  it("gives every proposal the same chance whatever its votes: 3,000 draws on five very different counts", () => {
    let seed = 12345;
    const random = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
    const tally: Record<string, number> = {};
    for (let i = 0; i < 3000; i++) { const id = picked({ random })!; tally[id] = (tally[id] ?? 0) + 1; }
    for (const id of ["a", "b", "c", "d", "e"]) { const share = (tally[id] ?? 0) / 3000; expect(share, id).toBeGreaterThan(0.15); expect(share, id).toBeLessThan(0.25); }
  });
  it("is the same draw whatever order the proposals come in", () => {
    expect(picked({ random: () => 0.5, visible: [...five].reverse() })).toBe("c");
  });
  it("never draws one I voted on, one I closed, or one out of view", () => {
    const visible = [{ ...five[0]!, alreadyVoted: true }, five[1]!, five[2]!, five[3]!];   // e is not in view
    for (const r of [0, 0.34, 0.67, 0.999]) expect(["b", "c"]).toContain(picked({ visible, random: () => r, dismissedIds: ["vote:d"] }));
  });
  it("holds the pick: the same one stays while it is eligible, in any order and whatever the random source says", () => {
    expect(picked({ heldId: "d", random: () => 0 })).toBe("d");
    expect(picked({ heldId: "d", random: () => 0.9, visible: [...five].reverse() })).toBe("d");
  });
  it("draws again only when the held one is no longer eligible", () => {
    expect(picked({ heldId: "d", random: () => 0, dismissedIds: ["vote:d"] })).toBe("a");
    expect(picked({ heldId: "d", random: () => 0, visible: five.filter((p) => p.id !== "d") })).toBe("a");
    expect(picked({ heldId: "d", random: () => 0, visible: five.map((p) => p.id === "d" ? { ...p, alreadyVoted: true } : p) })).toBe("a");
  });
});
describe("chooseSuggestions, the rest", () => {
  it("gives the vote an open that calls the host's open once with the proposal's id, and the move none (Eric, 11/21)", async () => {
    const open = vi.fn();
    const [s] = chooseSuggestions({ ...make(), open, visible: [{ id: "b", name: "Tree", votes: 3 }] });
    await s?.open?.();
    expect(open).toHaveBeenCalledOnce(); expect(open).toHaveBeenCalledWith("b");
    expect(s).not.toHaveProperty("locate");
    const [move] = chooseSuggestions({ ...make(), open, currentAreaIds: [], areas: [{ id: "n", name: "Next", proposalIds: ["b"], distanceM: 20 }] });
    expect(move?.kind).toBe("go-elsewhere"); expect(move?.open).toBeUndefined();
    expect(chooseSuggestions({ ...make(), visible: [{ id: "b", name: "Tree", votes: 3 }] })[0]?.open).toBeUndefined();   // a host with no open offers none
  });
  it("visits a different proposal-bearing indexed area only when none is visible", async () => {
    const input = { ...make(), currentAreaIds: ["here"], areas: [{ id: "here", name: "Here", proposalIds: ["a"], distanceM: 0 }, { id: "empty", name: "Empty", proposalIds: [], distanceM: 1 }, { id: "next", name: "Next", proposalIds: ["b"], distanceM: 20 }] };
    const [s] = chooseSuggestions(input); expect(s?.kind).toBe("go-elsewhere"); expect(s?.against).toBeUndefined(); expect(s).toMatchObject({ name: "Next", title: "Move to a hotspot 20 m away" }); await s?.run(); expect(input.visitArea).toHaveBeenCalledWith("next");
    expect(chooseSuggestions({ ...input, visible: [{ id: "a", name: "A", votes: 1, alreadyVoted: true }] })).toEqual([]);
  });
  it("words the move by its distance: to 10 m under a km, in km above", () => {
    const title = (distanceM: number) => chooseSuggestions({ ...make(), currentAreaIds: [], areas: [{ id: "n", name: "Next", proposalIds: ["b"], distanceM }] })[0]?.title;
    expect(title(40)).toBe("Move to a hotspot 40 m away");
    expect(title(126)).toBe("Move to a hotspot 130 m away");
    expect(title(1240)).toBe("Move to a hotspot 1.2 km away");
  });
  it("offers linking then downvoting in the same format with both directions in the card", async () => {
    const input = { ...make(), nearby: { mineId: "mine", targetId: "theirs", targetName: "Bench", distanceM: 2, targetVotes: 0 } };
    const suggestions = chooseSuggestions(input);
    expect(suggestions.map(s => s.kind)).toEqual(["link-my-vote", "downvote-nearby"]);
    expect(suggestions[0]?.body).toContain("Your vote here is only cast if that proposal wins");
    expect(suggestions[0]?.body).toContain("if yours wins, your vote is cast on that one too");
    for (const s of suggestions) { expect(s.title && s.body && s.actionLabel && s.id).toBeTruthy(); await s.run(); }
    expect(input.link).toHaveBeenCalledWith("mine", "theirs"); expect(input.downvote).toHaveBeenCalledWith("theirs");
    expect(chooseSuggestions({ ...input, dismissedIds: suggestions.map(s => s.id) })).toEqual([]);
  });
});

describe("a nearby placement's two boxes (Eric, 11/21: \"I never get a suggestion to link a vote\"; \"two suggestion boxes\")", () => {
  const near = { mineId: "mine", targetId: "other", targetName: "Add bench", distanceM: 3, targetVotes: 4 };
  const inView = [{ id: "a", name: "Tree", votes: 2 }];
  it("gives the link, then the downvote, both before any vote in view", () => {
    expect(chooseSuggestions({ ...make(), visible: inView, nearby: near }).map((s) => s.kind)).toEqual(["link-my-vote", "downvote-nearby", "vote-in-view"]);
  });
  it("links mine to the other (mine first); the downvote is on the other alone", async () => {
    const input = { ...make(), nearby: near };
    const [link, down] = chooseSuggestions(input);
    await link?.run();
    expect(input.link).toHaveBeenCalledWith("mine", "other");
    expect(input.downvote).not.toHaveBeenCalled();
    await down?.run();
    expect(input.downvote).toHaveBeenCalledWith("other");
    expect(input.link).toHaveBeenCalledTimes(1);
  });
  it("says which proposal each is about, before what happens", () => {
    const [link, down] = chooseSuggestions({ ...make(), nearby: near });
    expect(link?.body).toBe("Someone proposed a bench 3 m away, with 4 votes for it. Your vote here is only cast if that proposal wins; if yours wins, your vote is cast on that one too. Until then, your proposal can show 0 votes.");
    expect(down?.body).toBe("Someone proposed a bench 3 m away, with 4 votes for it. Your − goes on that proposal and it opens; yours stays as it is.");
  });
  it("closes each box on its own: the X of one (its dismissed id) leaves the other", () => {
    expect(chooseSuggestions({ ...make(), visible: inView, nearby: near, dismissedIds: ["link:mine:other"] }).map((s) => s.kind)).toEqual(["downvote-nearby", "vote-in-view"]);
    expect(chooseSuggestions({ ...make(), visible: inView, nearby: near, dismissedIds: ["downvote:mine:other"] }).map((s) => s.kind)).toEqual(["link-my-vote", "vote-in-view"]);
    expect(chooseSuggestions({ ...make(), visible: inView, nearby: near, dismissedIds: ["link:mine:other", "downvote:mine:other"] }).map((s) => s.kind)).toEqual(["vote-in-view"]);
  });
  it("ties the downvote to the nearby proposal alone, and the link to both (each box says what it is about)", () => {
    const [link, down] = chooseSuggestions({ ...make(), nearby: { mineId: "m", targetId: "t", targetName: "Add bench", distanceM: 3, targetVotes: 2 } });
    expect(link?.proposalIds).toEqual(["m", "t"]);
    expect(down?.proposalIds).toEqual(["t"]);
  });
});
