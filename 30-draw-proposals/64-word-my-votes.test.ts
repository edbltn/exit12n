import { readFileSync } from "node:fs";
import { App } from "@show-the-ground/05-keep-the-app-state";
import { describe, expect, it } from "vitest";
import { myVotesIn, noteWords, placedOf, markWords, type MyJoint, type MySub } from "./64-word-my-votes";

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
    expect(got.note).toEqual({ kind: "conditional-in", jointId: abc.id, groupSize: 3, inherited: false, others: ["a", "c"] });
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
    expect(noteWords({ kind: "conditional-in", jointId: "j", groupSize: 3, inherited: false, others: ["b", "c"] })).toBe("Linked to 2 others: counts if one of them wins");
    expect(noteWords({ kind: "conditional-in", jointId: "j", groupSize: 3, inherited: true, others: ["b", "c"] })).toBe("Linked to 2 others: counts if one of them wins");
    expect(noteWords({ kind: "conditional-in", jointId: "j", groupSize: 2, inherited: false, others: ["b"] }, () => "Food truck")).toBe("Linked to Food truck: counts if it wins");
    expect(noteWords({ kind: "together-on", jointId: "j", count: 3 })).toBe("You voted together on 3 of these");
    expect(noteWords(null)).toBe("");
    expect(markWords({ kind: "none" })).toBe("Not voted");
    expect(markWords({ kind: "direct", dir: 1 })).toBe("You voted +");
    expect(markWords({ kind: "direct", dir: -1 })).toBe("You voted −");
    expect(markWords({ kind: "conditional", jointId: "j", groupSize: 3, inherited: false })).toBe("Linked to 2 others: counts if one of them wins");
  });
});

import { jointViewHtml, markHtml, mineViewHtml, placedWords, togglePlan, toggleState } from "./64-word-my-votes";
import { paneFaults } from "@show-the-ground/78-build-a-pane";

describe("the vote's mark", () => {
  it("is a word, not a lone + or − (a list of proposals already shows counts with signs): for, against, linked", () => {
    expect(markHtml({ kind: "direct", dir: 1 }, false)).toMatch(/>for</);
    expect(markHtml({ kind: "direct", dir: -1 }, false)).toMatch(/>against</);
    const c = markHtml({ kind: "conditional", jointId: "j", groupSize: 3, inherited: false }, false);
    expect(c).toMatch(/>1 linked</);
    expect(c).toMatch(/class="mark conditional"/);
    expect(c).not.toMatch(/circle/);
    expect(c).toMatch(/Linked to 2 others: counts if one of them wins/);
    expect(markHtml({ kind: "none" }, false)).toBe("");
  });
  it("says how many linked votes stand behind it: 1 linked, 2 linked, and no mark for none (Eric, 11/21)", () => {
    const m = { kind: "conditional", jointId: "j", groupSize: 3, inherited: false } as const;
    expect(markHtml(m, true, 1)).toMatch(/<\/svg>1 linked<\/span>$/);
    expect(markHtml(m, true, 1)).toContain('title="1 linked vote');
    expect(markHtml(m, true, 2)).toMatch(/<\/svg>2 linked<\/span>$/);
    expect(markHtml(m, false, 2)).toContain('aria-label="2 linked votes');
    expect(markHtml({ kind: "none" }, true, 2)).toBe("");
  });
  it("draws the conditional + in a circle outline only when the flag is on", () => {
    const ringed = markHtml({ kind: "conditional", jointId: "j", groupSize: 3, inherited: false }, true);
    expect(ringed).toMatch(/class="mark conditional circle"/);
    // the pin's own mark for a conditional vote, a + in a circle's outline, stands before the word (Eric, 2026-11-21: the two agree)
    expect(ringed).toMatch(/<svg class="cond-ring" viewBox="0 0 14 14" width="14" height="14" aria-hidden="true"><circle cx="7" cy="7" r="6"[^>]*\/><path d="M7 4v6M4 7h6"[^>]*\/><\/svg>1 linked<\/span>$/);
    expect(markHtml({ kind: "conditional", jointId: "j", groupSize: 3, inherited: false }, false)).not.toContain("cond-ring");
    expect(markHtml({ kind: "direct", dir: 1 }, true)).not.toMatch(/circle/);
  });
});

describe("Mine's line", () => {
  it("says the objects placed and the phase I am in", () => {
    expect(placedWords(4, 5)).toBe("4 objects placed · turn 5");
    expect(placedWords(1, 2)).toBe("1 object placed · turn 2");
    expect(placedWords(0, 1)).toBe("No objects placed · turn 1");
  });
});

describe("the joint view", () => {
  const rows = [
    { id: "a", name: "Bench", color: "#0a0", net: 2, mark: { kind: "conditional", jointId: "j", groupSize: 3, inherited: false } as const },
    { id: "b", name: "Tree <x>", color: "#0a0", net: 0, mark: { kind: "none" } as const },
    { id: "c", name: "Bin", color: "#0a0", net: -1, mark: { kind: "direct", dir: 1 } as const },
  ];
  it("lists every member, opens each, and offers Vote for all together", () => {
    const html = jointViewHtml({ rows: [...rows], note: null, allVoted: false, circle: false });
    expect(html.match(/data-member="/g)).toHaveLength(3);
    expect(html).toMatch(/id="joint-all"[^>]*>Vote for all together</);
    expect(html).toMatch(/data-open="a"/);
    expect(html).toContain("Tree &lt;x&gt;");
  });
  it("a conditional + per member, pressed where I have voted", () => {
    const html = jointViewHtml({ rows: [...rows], note: null, allVoted: false, circle: false });
    expect(html).toMatch(/data-cond="a"[^>]*aria-pressed="true"/);
    expect(html).toMatch(/data-cond="b"[^>]*aria-pressed="false"/);
  });
  it("lists a path and objects alike: each opens, each has its own switch, and no size control comes with the path (Eric, 11/21)", () => {
    const mix = [
      { id: "bench", name: "Bench", color: "#0a0", net: 1, mark: { kind: "none" } as const, typeId: "add-bench" },
      { id: "lane", name: "Add bike lane", color: "#0a0", net: 0, mark: { kind: "conditional", jointId: "j", groupSize: 2, inherited: false } as const, typeId: "add-bike-lane" },
      { id: "tree", name: "Tree", color: "#0a0", net: 0, mark: { kind: "none" } as const, typeId: "add-tree" },
    ];
    const html = jointViewHtml({ rows: mix, note: null, allVoted: false, circle: false });
    expect(html.match(/data-member="/g)).toHaveLength(3);
    for (const id of ["bench", "lane", "tree"]) { expect(html).toMatch(new RegExp(`data-open="${id}"`)); expect(html).toMatch(new RegExp(`data-cond="${id}"`)); }
    expect(html).toMatch(/data-cond="lane"[^>]*aria-pressed="true"/);
    expect(html).not.toMatch(/type="range"|slider|width-m|length-m/i);
  });
  it("once all are voted the button takes the votes back", () => {
    const html = jointViewHtml({ rows: [...rows], note: null, allVoted: true, circle: false });
    expect(html).toMatch(/id="joint-all"[^>]*aria-pressed="true"[^>]*>Take back my votes</);
  });
  it("says a note under the title when there is one, and says what a conditional vote is", () => {
    const html = jointViewHtml({ rows: [...rows], note: { kind: "together-on", jointId: "j", count: 3 }, allVoted: false, circle: false });
    expect(html).toContain("You voted together on 3 of these");
    expect(html).toMatch(/linked: it counts only if another of these proposals wins/i);
  });
});

describe("the joint view on a phone (Eric, 11/21: \"the multi-selection linked proposal doesn't have enough info on mobile\")", () => {
  const three = [
    { id: "a", name: "Bench by the water", color: "#0a0", net: 2, mark: { kind: "conditional", jointId: "j", groupSize: 3, inherited: false } as const },
    { id: "b", name: "Tree", color: "#0a0", net: 0, mark: { kind: "none" } as const },
    { id: "c", name: "A very long name that a phone's row has to cut: Community garden with raised beds and a tool shed", color: "#0a0", net: -1, mark: { kind: "direct", dir: 1 } as const },
  ];
  it("puts every member, with its count and its mark, and the total in the one section a peek shows", () => {
    const html = jointViewHtml({ rows: [...three], note: null, allVoted: false, circle: false });
    for (const n of ["Bench by the water", "Tree", "Community garden"]) expect(html).toContain(n);
    expect(html.match(/data-member="/g)).toHaveLength(3);
    expect(html).toMatch(/>\+2<[\s\S]*>1 linked</);
    expect(html).toMatch(/id="joint-total"[\s\S]*>\+1</);   // +2 + 0 − 1
  });
  it("the total is the members' counts summed, for two as for three", () => {
    expect(jointViewHtml({ rows: three.slice(0, 2), note: null, allVoted: false, circle: false })).toMatch(/id="joint-total"[\s\S]*>\+2</);
    expect(jointViewHtml({ rows: [three[2]!, { ...three[1]!, net: -3 }], note: null, allVoted: false, circle: false })).toMatch(/id="joint-total"[\s\S]*>−4</);
  });
  it("a long name keeps its full text as the row's title, to be cut with an ellipsis", () => {
    expect(jointViewHtml({ rows: [...three], note: null, allVoted: false, circle: false })).toMatch(/title="A very long name[^"]*raised beds and a tool shed"/);
  });
  it("stays inside the pane system", () => {
    expect(paneFaults(jointViewHtml({ rows: [...three], note: null, allVoted: false, circle: false }))).toEqual([]);
  });
  it("the phone's peek hides none of the joint view, and scrolls it when it is taller than the sheet", () => {
    const css = readFileSync(new URL("../20-show-the-ground/90-style-the-page.css", import.meta.url), "utf8");
    const hides = [...css.matchAll(/^\s*#rail\[data-detent="peek"\] ([^{]+) > :not\(\.peek-keep\) \{/gm)].map((m) => m[1]!);
    expect(hides.length).toBeGreaterThan(0);
    expect(hides.join(" ")).not.toContain("#joint-view");
    const panes = readFileSync(new URL("../20-show-the-ground/79-style-the-panes.css", import.meta.url), "utf8");
    expect(panes).toMatch(/#rail\[data-panel\]\[data-detent="peek"\]\[data-view="joint"\] \.panel-body \{[^}]*overflow-y: auto/);
  });
});

describe("Mine follows the phase as it arrives", () => {
  const render = (app: App) => mineViewHtml({ ...placedOf(app.state.myPhase), phases: true, rows: [], signIn: "" });
  it("counts the placements as the phase less one, never below none", () => {
    expect(placedOf(1)).toEqual({ placements: 1, phase: 1 });
    expect(placedOf(5)).toEqual({ placements: 5, phase: 5 });
    expect(placedOf(0)).toEqual({ placements: 0, phase: 0 });
    expect(placedOf(undefined)).toEqual({ placements: 0, phase: 0 });
  });
  it("shows a placement's phase when it arrives, not the start-up snapshot", () => {
    const app = new App();
    expect(render(app)).toContain("No objects placed · turn 0");
    app.setMyPhase(2);
    expect(render(app)).toContain("2 objects placed · turn 2");
    expect(render(app)).not.toContain("No objects");
  });
});

describe("Mine", () => {
  it("shows the line, the proposals I voted for, and the sign-in row", () => {
    const html = mineViewHtml({ placements: 4, phase: 5, phases: true, rows: [{ id: "a", name: "Bench", color: "#0a0", net: 2, mark: { kind: "direct", dir: 1 } }], signIn: `<div id="sign-in-row">x</div>` });
    expect(html).toContain("4 objects placed · turn 5");
    expect(html).toMatch(/data-open="a"/);
    expect(html).toContain(`id="sign-in-row"`);
  });
  it("says what to do when nothing is voted for, and drops the phase line when phases are off", () => {
    const html = mineViewHtml({ placements: 0, phase: 1, phases: false, rows: [], signIn: "" });
    expect(html).toMatch(/<p class="pane-hint" id="mine-empty">Nothing yet\. Tap a proposal on the map to vote\.<\/p>/);
    expect(html).not.toMatch(/phase/);
  });
  it("tells a newcomer at turn 0, who sees nothing of anyone else's yet, to place something first (Eric, 2026-11-21)", () => {
    const html = mineViewHtml({ placements: 0, phase: 0, phases: true, rows: [], signIn: "" });
    expect(html).toMatch(/<p class="pane-hint" id="mine-empty">Nothing yet\. Place something to see what others proposed, then tap one to vote\.<\/p>/);
    expect(mineViewHtml({ placements: 2, phase: 2, phases: true, rows: [], signIn: "" })).toContain("Nothing yet. Tap a proposal on the map to vote.");
  });
  it("is built only from the system's sections and rows: the line, then My votes with its count", () => {
    const rows = [{ id: "a", name: "Bench", color: "#0a0", net: 2, mark: { kind: "direct", dir: 1 } as const }, { id: "b", name: "Bin", color: "#0a0", net: -1, mark: { kind: "direct", dir: -1 } as const }];
    const html = mineViewHtml({ placements: 4, phase: 5, phases: true, rows, signIn: "" });
    expect(paneFaults(html)).toEqual([]);
    expect(paneFaults(mineViewHtml({ placements: 0, phase: 1, phases: true, rows: [], signIn: "" }))).toEqual([]);
    expect(html).toMatch(/<p class="pane-lead peek-keep" id="mine-line">4 objects placed · turn 5<\/p>/);
    expect(html).toMatch(/<h3 class="pane-label">My votes · 2<\/h3>/);
    expect(html).toMatch(/<button type="button" class="pane-row member-open" data-kind="proposal" data-open="a" data-member="a" title="Open it">/);
    expect(html).toMatch(/<span class="count">−1<\/span><span class="mark direct"[^>]*>against<\/span>/);
  });
});

describe("the joint view, in the system", () => {
  const rows = [
    { id: "a", name: "Bench", color: "#0a0", net: 2, mark: { kind: "conditional", jointId: "j", groupSize: 3, inherited: false } as const },
    { id: "b", name: "Tree", color: "#0a0", net: 0, mark: { kind: "none" } as const },
  ];
  it("is the one primary action, a note when there is one, then the selected as proposal rows, each with its switch", () => {
    const html = jointViewHtml({ rows, note: { kind: "together-on", jointId: "j", count: 2 }, allVoted: false, circle: false });
    expect(paneFaults(html)).toEqual([]);
    expect(html).toMatch(/^<div class="pane-actions peek-keep" id="joint-vote"><button type="button" class="btn primary wide" id="joint-all" aria-pressed="false">Vote for all together<\/button><\/div>/);
    expect(html).toMatch(/<p class="pane-hint" id="joint-note">You voted together on 2 of these<\/p>/);
    expect(html).toMatch(/<h3 class="pane-label">Selected<\/h3>/);
    // a member's own conditional + is a switch, the row's one small control
    expect(html).toMatch(/<button type="button" class="icon-btn cond-toggle" data-cond="a" aria-pressed="true"[^>]*><span class="sw"><\/span><\/button>/);
    expect(html).toMatch(/<p class="pane-hint" id="joint-help">/);
  });
});

describe("the line that says Select several is on (Eric, 2026-11-20: nobody is left in a mode they cannot see)", () => {
  it("says what the mode does for the hand that uses it, and its button ends it", async () => {
    const { groupModeHtml, groupModeWords } = await import("./64-word-my-votes");
    expect(groupModeWords(true)).toBe("Selecting several: tap proposals, or drag a box.");
    expect(groupModeWords(false)).toBe("Selecting several: click proposals, or drag a box.");
    const html = groupModeHtml(true);
    expect(html).toContain(`<span id="group-mode-words">Selecting several: tap proposals, or drag a box.</span>`);
    expect(html).toContain(`<button type="button" class="textbtn" id="group-mode-done">Done</button>`);
  });
});

it("explains which proposal must win in the conditional note", () => {
  expect(noteWords({ kind: "conditional-in", jointId: "j", groupSize: 2, inherited: false, others: ["b"] })).toBe("Linked to the other proposal: counts if it wins");
});

describe("a proposal I voted for shows toggled in the view of linked proposals (Eric, 2026-11-21)", () => {
  const joint = { id: "j", members: ["a", "b"], votes: [{ voterId: "me", submissionId: "b" }] };
  const sub = (id: string, dir?: 1 | -1) => ({ id, votes: dir ? [{ voterId: "me", dir }, { voterId: "x", dir: 1 }] : [{ voterId: "x", dir: 1 }] });
  it("the switch is pressed for a direct + as well as a linked one, and for neither a − nor no vote", () => {
    const rows = [
      { id: "a", name: "A", color: "#0a0", net: 1, mark: { kind: "direct", dir: 1 } as const },
      { id: "b", name: "B", color: "#0a0", net: 1, mark: { kind: "conditional", jointId: "j", groupSize: 2, inherited: false } as const },
      { id: "c", name: "C", color: "#0a0", net: 1, mark: { kind: "direct", dir: -1 } as const },
      { id: "d", name: "D", color: "#0a0", net: 1, mark: { kind: "none" } as const },
    ];
    const html = jointViewHtml({ rows, note: null, allVoted: false, circle: false });
    expect(html).toMatch(/data-cond="a"[^>]*aria-pressed="true"/);
    expect(html).toMatch(/data-cond="b"[^>]*aria-pressed="true"/);
    expect(html).toMatch(/data-cond="c"[^>]*aria-pressed="false"/);
    expect(html).toMatch(/data-cond="d"[^>]*aria-pressed="false"/);
  });
  it("says what the switch does: a pressed one takes my vote back, an unpressed one links it", () => {
    const html = jointViewHtml({ rows: [{ id: "a", name: "A", color: "#0a0", net: 1, mark: { kind: "direct", dir: 1 } }, { id: "d", name: "D", color: "#0a0", net: 0, mark: { kind: "none" } }], note: null, allVoted: false, circle: false });
    expect(html).toMatch(/data-cond="a"[^>]*title="Take your vote back"/);
    expect(html).toMatch(/data-cond="d"[^>]*title="Vote for it, linked: it counts if another of these wins"/);
  });
  it("reads my state on a member from the proposal's votes and the joint's", () => {
    expect(toggleState("me", sub("a", 1), [joint])).toEqual({ direct: 1, linked: false, on: true });
    expect(toggleState("me", sub("b"), [joint])).toEqual({ direct: 0, linked: true, on: true });
    expect(toggleState("me", sub("b", 1), [joint])).toEqual({ direct: 1, linked: true, on: true });
    expect(toggleState("me", sub("a", -1), [joint])).toEqual({ direct: -1, linked: false, on: false });
    expect(toggleState("me", sub("a"), [joint])).toEqual({ direct: 0, linked: false, on: false });
    expect(toggleState("me", sub("a"), [])).toEqual({ direct: 0, linked: false, on: false });
  });
  it("untoggling takes back what is there, whichever kind; toggling on casts a linked vote, never a direct one", () => {
    expect(togglePlan({ direct: 1, linked: false, on: true })).toEqual(["unvote"]);
    expect(togglePlan({ direct: 0, linked: true, on: true })).toEqual(["unlink"]);
    expect(togglePlan({ direct: 1, linked: true, on: true })).toEqual(["unvote", "unlink"]);
    expect(togglePlan({ direct: 0, linked: false, on: false })).toEqual(["link"]);
    // a − against it and a linked + for it do not stand together: the − goes first
    expect(togglePlan({ direct: -1, linked: false, on: false })).toEqual(["unvote", "link"]);
  });
});
