import { describe, expect, it } from "vitest";
import type { TopGhost, TopVote } from "./05-define-the-contract";
import { VoteBook } from "./20-count-the-votes";

const ids = ["a", "b", "c", "d"];
const v = (userId: string, proposalId: string, dir: 1 | -1, phase = 1): TopVote => ({ userId, proposalId, dir, phase });
/** A joint as ghost votes: each [user, member, phase] for the joint's members. */
const joint = (jointId: string, members: string[], votes: [string, string, number?][]): TopGhost[] =>
  votes.map(([userId, proposalId, phase]) => ({ userId, proposalId, jointId, members, phase: phase ?? 1 }));

const sel = (...on: string[]) => Uint8Array.from(ids.map((id) => (on.includes(id) ? 1 : 0)));
const at = (id: string) => ids.indexOf(id);

describe("counting the votes", () => {
  it("counts one vote per user per proposal, its sign the sum of theirs", () => {
    const book = new VoteBook(ids, [v("u1", "a", 1), v("u1", "a", 1), v("u2", "a", 1), v("u3", "a", -1), v("u4", "a", 1), v("u4", "a", -1), v("u4", "a", -1)], []);
    expect(book.score(at("a"), sel(), 1, "upto", "after")).toEqual({ score: 0, inherited: 0 }); // u1 +1, u2 +1, u3 −1, u4 −1
  });

  it("ignores votes on proposals it was not given", () => {
    const book = new VoteBook(ids, [v("u1", "zz", 1), v("u1", "b", 1)], joint("j", ["b", "zz"], [["u2", "zz"]]));
    expect(book.score(at("b"), sel(), 1, "upto", "after").score).toBe(1);
  });

  it("holds a ghost vote until another member of its joint is selected (after), or counts it at once (always)", () => {
    const joints: TopGhost[] = [...joint("j", ["a", "b", "c"], [["u1", "a"], ["u1", "b"]])];
    const book = new VoteBook(ids, [], joints);
    expect(book.score(at("a"), sel(), 1, "upto", "after")).toEqual({ score: 0, inherited: 0 });
    expect(book.score(at("a"), sel("a"), 1, "upto", "after")).toEqual({ score: 0, inherited: 0 }); // itself is not another member
    expect(book.score(at("a"), sel("c"), 1, "upto", "after")).toEqual({ score: 1, inherited: 1 }); // c holds no vote of u1, still a member
    expect(book.score(at("a"), sel("d"), 1, "upto", "after")).toEqual({ score: 0, inherited: 0 });
    expect(book.score(at("a"), sel(), 1, "upto", "always")).toEqual({ score: 1, inherited: 1 });
  });

  it("counts a user's ghost votes on one proposal once, whichever joints they came through", () => {
    const joints: TopGhost[] = [
      ...joint("j1", ["a", "b"], [["u1", "a"]]),
      ...joint("j2", ["a", "c"], [["u1", "a"]]),
    ];
    const book = new VoteBook(ids, [], joints);
    expect(book.score(at("a"), sel("b", "c"), 1, "upto", "after").score).toBe(1);
    expect(book.score(at("a"), sel("c"), 1, "upto", "after").score).toBe(1);
  });

  it("lets a direct vote beat a ghost vote, either way", () => {
    const joints: TopGhost[] = [...joint("j", ["a", "b"], [["u1", "a"], ["u2", "a"]])];
    const book = new VoteBook(ids, [v("u1", "a", -1), v("u2", "a", 1)], joints);
    expect(book.score(at("a"), sel("b"), 1, "upto", "after")).toEqual({ score: 0, inherited: 0 });
    expect(book.score(at("a"), sel("b"), 1, "upto", "always")).toEqual({ score: 0, inherited: 0 });
  });

  it("counts a vote for phase j when cast up to j (upto) or in j (exact), ghosts too", () => {
    const joints: TopGhost[] = [...joint("j", ["a", "b"], [["u9", "a", 3]])];
    const book = new VoteBook(ids, [v("u1", "a", 1, 1), v("u2", "a", 1, 2), v("u3", "a", 1, 3), v("u4", "a", -1, 2)], joints);
    expect(book.score(at("a"), sel("b"), 1, "upto", "after").score).toBe(1);
    expect(book.score(at("a"), sel("b"), 2, "upto", "after").score).toBe(1);
    expect(book.score(at("a"), sel("b"), 3, "upto", "after")).toEqual({ score: 3, inherited: 1 });
    expect(book.score(at("a"), sel("b"), 2, "exact", "after").score).toBe(0);
    expect(book.score(at("a"), sel("b"), 3, "exact", "after")).toEqual({ score: 2, inherited: 1 });
  });

  it("lets an uncounted direct vote leave the ghost vote in charge", () => {
    // u1 voted − on a in phase 1 and + on it through a joint in phase 2: exact at 2 sees only the ghost
    const joints: TopGhost[] = [...joint("j", ["a", "b"], [["u1", "a", 2]])];
    const book = new VoteBook(ids, [v("u1", "a", -1, 1)], joints);
    expect(book.score(at("a"), sel("b"), 2, "exact", "after").score).toBe(1);
    expect(book.score(at("a"), sel("b"), 2, "upto", "after").score).toBe(-1);
  });

  it("counts phase 1 votes in phase 1 under exact", () => {
    const book = new VoteBook(ids, [v("u1", "a", 1), v("u2", "a", 1)], []);
    expect(book.score(at("a"), sel(), 1, "exact", "after").score).toBe(2);
  });

  it("knows who is for something", () => {
    const joints: TopGhost[] = [...joint("j", ["c", "d"], [["u1", "d"]])];
    const book = new VoteBook(ids, [v("u1", "a", 1), v("u1", "b", -1)], joints);
    expect([0, 1, 2, 3].map((p) => book.someoneIsFor(p))).toEqual([true, false, false, true]);
  });
});
