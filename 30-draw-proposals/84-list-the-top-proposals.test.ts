import { describe, expect, it } from "vitest";
import { TOP_N, stepThrough, topListHtml, topProposals, rankTopMapProposals, rankSelectProposals } from "./84-list-the-top-proposals";

type V = { voterId: string; dir: 1 | -1 };
const sub = (id: string, ups: number, downs: number, createdAt = 0) => ({
  id, createdAt, votes: [...Array.from({ length: ups }, (_, i): V => ({ voterId: `u${i}`, dir: 1 })), ...Array.from({ length: downs }, (_, i): V => ({ voterId: `d${i}`, dir: -1 }))],
});

describe("the top proposals", () => {
  it("ranks the most voted first by their count, ties in placement order", () => {
    const list = topProposals([sub("a", 1, 0, 5), sub("b", 3, 1, 1), sub("c", 2, 0, 2), sub("d", 3, 1, 9), sub("e", 4, 2, 3)]);
    expect(list.map((s) => s.id)).toEqual(["b", "c", "e", "d", "a"]);
  });
  it("leaves out what no one is for (hidden), and keeps at most ten", () => {
    const many = Array.from({ length: 14 }, (_, i) => sub(`s${i}`, 1 + (i % 3), 0, i));
    expect(topProposals(many)).toHaveLength(TOP_N);
    expect(topProposals([sub("gone", 0, 2), sub("kept", 1, 0)]).map((s) => s.id)).toEqual(["kept"]);
  });
  it("steps through the list both ways, round, and from outside it to its ends", () => {
    const ids = ["a", "b", "c"];
    expect(stepThrough(ids, "a", 1)).toBe("b");
    expect(stepThrough(ids, "c", 1)).toBe("a");
    expect(stepThrough(ids, "a", -1)).toBe("c");
    expect(stepThrough(ids, "zz", 1)).toBe("a");
    expect(stepThrough(ids, null, -1)).toBe("c");
    expect(stepThrough([], "a", 1)).toBeNull();
  });
  it("lists each with its rank, name and count, each a button that opens it", () => {
    const html = topListHtml([{ id: "a<b", name: "Tennis <court>", net: 3, color: "#123456" }, { id: "c", name: "Bench", net: -1, color: "#654321" }], "c");
    expect(html).toContain('data-id="a&lt;b"');
    expect(html).toContain("Tennis &lt;court&gt;");
    expect(html).toMatch(/1\.[\s\S]*Tennis[\s\S]*\+3/);
    expect(html).toMatch(/2\.[\s\S]*Bench[\s\S]*−1/);
    expect(html).toContain('aria-current="true"');
    expect(topListHtml([], null)).toContain("Nothing proposed yet");
  });
});

import { topViewHtml, inheritedWords } from "./84-list-the-top-proposals";

describe("the Top view", () => {
  const rows = [{ id: "a", name: "Bench", net: 5, inherited: 2, color: "#0a0" }, { id: "b", name: "Tree", net: 1, inherited: 0, color: "#0a0" }];
  it("says a count with its inherited votes: +5, 2 inherited", () => {
    expect(inheritedWords(5, 2)).toBe("+5, 2 inherited");
    expect(inheritedWords(5, 0)).toBe("+5");
    expect(inheritedWords(0, 1)).toBe("0, 1 inherited");
  });
  it("lists the rows, ranked, each opening its proposal", () => {
    const html = topViewHtml({ rows, current: "b", phase: 3, maxPhase: 5, phases: true, approximate: false, showAll: false });
    expect(html).toMatch(/id="top-row-1"[^>]*data-id="a"/);
    expect(html).toMatch(/data-id="b"[^>]*aria-current="true"/);
    expect(html).toContain("+5, 2 inherited");
  });
  it("steps the phases: Turn 3 of 5, with a button each way, each disabled at its end", () => {
    const html = topViewHtml({ rows, admin: true, current: null, phase: 3, maxPhase: 5, phases: true, approximate: false, showAll: false });
    expect(html).toContain("Turn 3 of 5");
    expect(html).toMatch(/id="phase-prev"(?![^>]*disabled)/);
    expect(html).toMatch(/id="phase-next"(?![^>]*disabled)/);
    expect(topViewHtml({ rows, admin: true, current: null, phase: 0, maxPhase: 5, phases: true, approximate: false, showAll: false })).toMatch(/id="phase-prev"[^>]*disabled/);
    expect(topViewHtml({ rows, admin: true, current: null, phase: 5, maxPhase: 5, phases: true, approximate: false, showAll: false })).toMatch(/id="phase-next"[^>]*disabled/);
  });
  it("has no stepper with phases off or one phase, and says when the result is approximate", () => {
    expect(topViewHtml({ rows, current: null, phase: 1, maxPhase: 1, phases: true, approximate: false, showAll: false })).not.toMatch(/phase-prev/);
    expect(topViewHtml({ rows, current: null, phase: 3, maxPhase: 5, phases: false, approximate: false, showAll: false })).not.toMatch(/phase-prev/);
    expect(topViewHtml({ rows, current: null, phase: 1, maxPhase: 1, phases: true, approximate: true, showAll: false })).toMatch(/approximate/i);
  });
  it("offers Show all, pressed when on", () => {
    expect(topViewHtml({ rows, admin: true, current: null, phase: 1, maxPhase: 1, phases: true, approximate: false, showAll: true })).toMatch(/id="top-show-all"[^>]*aria-pressed="true"/);
  });
  it("says so when nothing is proposed", () => {
    expect(topViewHtml({ rows: [], current: null, phase: 1, maxPhase: 1, phases: true, approximate: false, showAll: false })).toMatch(/Nothing proposed yet/);
  });
});


describe("Top list order, independent of map selection", () => {
  it("ranks selected proposals by displayed count including linked support, ties by placement", () => {
    const rows = [sub("earlier", 1, 0, 1), sub("later", 4, 0, 2), sub("linked", 0, 0, 3), sub("loser", 99, 0, 0)];
    const map = { selected: ["later", "linked", "earlier"], scores: { earlier: 4, later: 4, linked: 5, loser: 99 } };
    expect(rankTopMapProposals(rows, map).map(s => s.id)).toEqual(["linked", "earlier", "later"]);
    expect(map.selected).toEqual(["later", "linked", "earlier"]);
    expect(rows.map(s => s.id)).toEqual(["earlier", "later", "linked", "loser"]);
  });
  it("keeps selected zero counts and sorts equal timestamps by id in any input order", () => {
    const rows = [sub("b", 0, 0, 1), sub("a", 0, 0, 1)];
    const map = { selected: ["b", "missing", "a"], scores: { a: 0, b: 0 } };
    expect(rankTopMapProposals(rows, map).map(s => s.id)).toEqual(["a", "b"]);
    expect(rankTopMapProposals([...rows].reverse(), map).map(s => s.id)).toEqual(["a", "b"]);
  });
});


describe("Select lists every proposal by vote differential", () => {
  it("includes unsupported, negative and linked-zero proposals, without using linked counts", () => {
    const linked = { ...sub("linked", 0, 0, 4), conditionalVotes: 100 };
    const rows = [sub("negative", 1, 3, 0), linked, sub("empty", 0, 0, 2), sub("positive", 4, 1, 3), sub("tie", 3, 0, 1)];
    expect(rankSelectProposals(rows).map(s => s.id)).toEqual(["tie", "positive", "empty", "linked", "negative"]);
    expect(rows.map(s => s.id)).toEqual(["negative", "linked", "empty", "positive", "tie"]);
  });
  it("does not truncate the list and settles equal placement times by id", () => {
    const rows = Array.from({ length: 20 }, (_, i) => sub(`p${String(i).padStart(2, "0")}`, 0, 0));
    expect(rankSelectProposals([...rows].reverse())).toEqual(rows);
    expect(rankSelectProposals([])).toEqual([]);
  });
});

it("R8 gives only admins turn navigation and Show all", () => {
  const o = { rows: [], current: null, phase: 0, maxPhase: 3, phases: true, approximate: false, showAll: false };
  expect(topViewHtml(o)).not.toMatch(/id="phase-prev"|id="phase-next"|id="top-show-all"/);
  expect(topViewHtml({ ...o, admin: true })).toContain('Turn 0 of 3');
  expect(topViewHtml({ ...o, admin: true })).toMatch(/id="phase-prev"[^>]*disabled/);
});
