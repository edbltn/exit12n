import { describe, expect, it } from "vitest";
import { myVotesIn, noteWords, markWords, type MyJoint, type MySub } from "./64-word-my-votes";

const ME = "me", THEM = "them";
const sub = (id: string, ...votes: [string, 1 | -1][]): MySub => ({ id, votes: votes.map(([voterId, dir]) => ({ voterId, dir })) });
const joint = (members: string[], ...mine: string[]): MyJoint => ({ id: `j-${members.join("")}`, members, votes: mine.map((submissionId) => ({ voterId: ME, submissionId })) });
const subs = ["a", "b", "c", "d", "e"].map((id) => sub(id));

// Amendment 1, as agent-bridge reads it: one member alone is a proposal (not voted, a line to the group); two or more
// members of a joint I voted in show my vote as conditional; a selection wider than that joint shows none of it.
describe("how my vote shows (amendment 1)", () => {
  const abc = joint(["a", "b", "c"], "a", "b", "c");

  it("a single member selected alone shows not voted, with a line to the group holding my conditional vote", () => {
    const got = myVotesIn(["b"], subs, [abc], ME, null);
    expect(got.marks.b).toEqual({ kind: "none" });
    expect(got.note).toEqual({ kind: "conditional-in", jointId: abc.id, groupSize: 3, inherited: false });
  });

  it("two of the three show my vote on each, as conditional on the other members", () => {
    const got = myVotesIn(["a", "b"], subs, [abc], ME, null);
    expect(got.marks.a).toEqual({ kind: "conditional", jointId: abc.id, groupSize: 3, inherited: false });
    expect(got.marks.b).toEqual({ kind: "conditional", jointId: abc.id, groupSize: 3, inherited: false });
    expect(got.note).toBeNull();
  });

  it("the whole joint shows the conditional votes too", () => {
    const got = myVotesIn(["a", "b", "c"], subs, [abc], ME, null);
    expect(Object.values(got.marks).every((m) => m.kind === "conditional")).toBe(true);
  });

  it("a selection wider than the joint shows none of it, with a line saying how many I voted together on", () => {
    const got = myVotesIn(["a", "b", "c", "d"], subs, [abc], ME, null);
    expect(Object.values(got.marks)).toEqual([{ kind: "none" }, { kind: "none" }, { kind: "none" }, { kind: "none" }]);
    expect(got.note).toEqual({ kind: "together-on", jointId: abc.id, count: 3 });
  });

  it("a wider selection shows my votes in its own exact joint, when I cast any", () => {
    const abcd = joint(["a", "b", "c", "d"], "a", "d");
    const got = myVotesIn(["a", "b", "c", "d"], subs, [abc, abcd], ME, null);
    expect(got.marks.a).toEqual({ kind: "conditional", jointId: abcd.id, groupSize: 4, inherited: false });
    expect(got.marks.d).toEqual({ kind: "conditional", jointId: abcd.id, groupSize: 4, inherited: false });
    expect(got.marks.b).toEqual({ kind: "none" });
    expect(got.note).toBeNull();
  });

  it("a selection that fits inside several of my joints names the smallest", () => {
    const abcd = joint(["a", "b", "c", "d"], "a", "b");
    const got = myVotesIn(["a", "b"], subs, [abcd, abc], ME, null);
    expect(got.marks.a).toMatchObject({ kind: "conditional", jointId: abc.id, groupSize: 3 });
  });

  it("a joint I have not voted in shows nothing", () => {
    const theirs: MyJoint = { id: "j-x", members: ["a", "b"], votes: [{ voterId: THEM, submissionId: "a" }] };
    const got = myVotesIn(["a", "b"], subs, [theirs], ME, null);
    expect(got.marks.a).toEqual({ kind: "none" });
    expect(got.note).toBeNull();
  });

  it("only the members I voted on in the joint are conditional; the others are none", () => {
    const part = joint(["a", "b", "c"], "a");
    const got = myVotesIn(["a", "b"], subs, [part], ME, null);
    expect(got.marks.a).toMatchObject({ kind: "conditional" });
    expect(got.marks.b).toEqual({ kind: "none" });
  });
});

describe("a direct vote always shows as direct", () => {
  const abc = joint(["a", "b", "c"], "a", "b", "c");
  const withDirect = [sub("a", [ME, 1]), sub("b", [ME, -1]), sub("c"), sub("d")];
  it("on one proposal and on a subset", () => {
    expect(myVotesIn(["a"], withDirect, [abc], ME, null).marks.a).toEqual({ kind: "direct", dir: 1 });
    const got = myVotesIn(["a", "b", "c"], withDirect, [abc], ME, null);
    expect(got.marks.a).toEqual({ kind: "direct", dir: 1 });
    expect(got.marks.b).toEqual({ kind: "direct", dir: -1 });
    expect(got.marks.c).toMatchObject({ kind: "conditional" });
  });
  it("on a wider selection", () => {
    expect(myVotesIn(["a", "d"], withDirect, [abc], ME, null).marks.a).toEqual({ kind: "direct", dir: 1 });
  });
  it("another voter's direct vote is not mine", () => {
    expect(myVotesIn(["a"], [sub("a", [THEM, 1])], [], ME, null).marks.a).toEqual({ kind: "none" });
  });
});

describe("inherited: a co-member is on the top map", () => {
  const abc = joint(["a", "b", "c"], "a", "b", "c");
  const top = { selected: ["c", "x"] };
  it("marks the conditional vote of a member whose co-member won", () => {
    expect(myVotesIn(["a"], subs, [abc], ME, top).note).toMatchObject({ kind: "conditional-in", inherited: true });
    expect(myVotesIn(["a", "b"], subs, [abc], ME, top).marks.a).toMatchObject({ inherited: true });
  });
  it("a member that is itself on the top map has no other winner: not inherited by its own win", () => {
    expect(myVotesIn(["c"], subs, [abc], ME, { selected: ["c"] }).note).toMatchObject({ inherited: false });
  });
});

describe("the edges", () => {
  it("an empty selection shows nothing", () => {
    expect(myVotesIn([], subs, [], ME, null)).toEqual({ marks: {}, note: null });
  });
  it("a proposal not in the list is none", () => {
    expect(myVotesIn(["zz"], subs, [], ME, null).marks.zz).toEqual({ kind: "none" });
  });
  it("a wider selection overlapping a joint in one member only has no line (together needs two)", () => {
    const ab = joint(["a", "b"], "a", "b");
    expect(myVotesIn(["a", "d", "e"], subs, [ab], ME, null).note).toBeNull();
  });
  it("the largest overlap wins the line", () => {
    const ab = joint(["a", "b"], "a"), abc = joint(["a", "b", "c"], "a");
    expect(myVotesIn(["a", "b", "c", "d"], subs, [ab, abc], ME, null).note).toEqual({ kind: "together-on", jointId: abc.id, count: 3 });
  });
});

describe("the words", () => {
  it("name each note and mark", () => {
    expect(noteWords({ kind: "conditional-in", jointId: "j", groupSize: 3, inherited: false })).toBe("Your vote here is conditional: in a group of 3");
    expect(noteWords({ kind: "conditional-in", jointId: "j", groupSize: 3, inherited: true })).toBe("Inherited from your group of 3");
    expect(noteWords({ kind: "together-on", jointId: "j", count: 3 })).toBe("You voted together on 3 of these");
    expect(noteWords(null)).toBe("");
    expect(markWords({ kind: "none" })).toBe("Not voted");
    expect(markWords({ kind: "direct", dir: 1 })).toBe("You voted +");
    expect(markWords({ kind: "direct", dir: -1 })).toBe("You voted −");
    expect(markWords({ kind: "conditional", jointId: "j", groupSize: 3, inherited: false })).toBe("Your + is conditional on the other 2");
  });
});
