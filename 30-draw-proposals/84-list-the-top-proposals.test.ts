import { describe, expect, it } from "vitest";
import { TOP_N, seatTheListSlot, stepThrough, topListHtml, topProposals, rankTopMapProposals, rankSelectProposals } from "./84-list-the-top-proposals";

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

import { topViewHtml, inheritedWords, phaseStepperRow, PHONE_TOP_ROWS } from "./84-list-the-top-proposals";
import { paneFaults, paneOutline } from "@show-the-ground/78-build-a-pane";

describe("the Top view", () => {
  const rows = [{ id: "a", name: "Bench", net: 5, inherited: 2, color: "#0a0" }, { id: "b", name: "Tree", net: 1, inherited: 0, color: "#0a0" }];
  const view = (o: Partial<Parameters<typeof topViewHtml>[0]> = {}) => topViewHtml({ rows, current: null, phase: 3, maxPhase: 5, phases: true, approximate: false, admin: false, ...o });
  it("says a count with its inherited votes: +5, 2 linked", () => {
    expect(inheritedWords(5, 2)).toBe("+5, 2 linked");
    expect(inheritedWords(5, 0)).toBe("+5");
    expect(inheritedWords(0, 1)).toBe("0, 1 linked");
  });
  it("lists the rows, ranked, each opening its proposal", () => {
    const html = view({ current: "b" });
    expect(html).toMatch(/id="top-row-1"[^>]*data-id="a"/);
    expect(html).toMatch(/data-id="b"[^>]*aria-current="true"/);
    expect(html).toContain("+5, 2 linked");
    expect(html).toMatch(/<button type="button" class="pane-row top-row" data-kind="proposal" id="top-row-1" data-id="a">/);
    expect(html).toMatch(/<span class="rank">1\.<\/span>/);
  });
  it("gives a visitor no control that moves between phases (R8): no stepper, no Show all, one quiet line saying where they are", () => {
    const html = view();
    expect(html).not.toMatch(/phase-prev|phase-next|top-show-all|pane-stepper/);
    expect(html).toMatch(/<p class="pane-hint" id="top-where">You are at turn 3\. Each thing you place shows you more of what others proposed\.<\/p>/);
    expect(html.match(/<p class="pane-hint"/g)).toHaveLength(1);
    expect(view({ phases: false })).not.toMatch(/top-where|turn \d/i);
  });
  it("has no admin section of its own: the stepper and Show every proposal are the account view's (Eric, 2026-11-21)", () => {
    const html = view({ admin: true });
    expect(html).not.toMatch(/phase-prev|phase-next|top-show-all|pane-stepper|top-admin|>Admin</);
    expect(view({ admin: true, approximate: true }).match(/<p class="pane-hint"/g)).toHaveLength(1);
    expect(view({ approximate: true })).toMatch(/approximate/i);
  });
  it("says the stepper row the account view draws: Turn 3 of 5, a button each way, each disabled at its end; none with one phase", () => {
    const row = (phase: number, maxPhase: number) => phaseStepperRow({ phase, maxPhase });
    expect(row(3, 5)).toContain("Turn 3 of 5");
    expect(row(3, 5)).toMatch(/id="phase-prev"(?![^>]*disabled)/);
    expect(row(3, 5)).toMatch(/id="phase-next"(?![^>]*disabled)/);
    expect(row(0, 5)).toMatch(/id="phase-prev"[^>]*disabled/);
    expect(row(5, 5)).toMatch(/id="phase-next"[^>]*disabled/);
    expect(row(0, 0)).toBe("");
  });
  it("says what to do when the list is empty: a newcomer at phase 0 sees only their own, so placing is the way in", () => {
    expect(view({ rows: [], phase: 0 })).toMatch(/<p class="pane-hint" id="top-empty">Nothing here yet\. Place something to see what others proposed\.<\/p>/);
    expect(view({ rows: [], phases: false })).toMatch(/Nothing proposed yet\. Add the first\./);
  });
  it("is built only from the system's sections and rows (Eric, 2026-11-21)", () => {
    for (const html of [view(), view({ admin: true, approximate: true }), view({ rows: [], phase: 0 }), view({ rows: [], phases: false, admin: true })]) expect(paneFaults(html)).toEqual([]);
    // a visitor: the ranked list and its one line; the admin: the list alone (its controls are in the account view)
    expect(paneOutline(view()).map((x) => x.parts?.map((y) => y.cls))).toEqual([["pane-row", "pane-row", "pane-hint"]]);
    expect(paneOutline(view({ admin: true })).map((x) => x.parts?.map((y) => y.cls))).toEqual([["pane-row", "pane-row"]]);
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

it("R8 gives a visitor no turn navigation and no Show all, and the admin none here either: the account view holds them", () => {
  const o = { rows: [], current: null, phase: 0, maxPhase: 3, phases: true, approximate: false };
  expect(topViewHtml(o)).not.toMatch(/id="phase-prev"|id="phase-next"|id="top-show-all"/);
  expect(topViewHtml({ ...o, admin: true })).not.toMatch(/id="phase-prev"|id="phase-next"|id="top-show-all"/);
});

describe("the Top view on a phone (Eric, 11/21: \"show fewer top proposals on mobile too\")", () => {
  const many = Array.from({ length: TOP_N }, (_, i) => ({ id: `p${i}`, name: `P${i}`, net: TOP_N - i, inherited: 0, color: "#0a0" }));
  const html = topViewHtml({ rows: many, current: null, phase: 1, maxPhase: 3, phases: true, approximate: false });
  it("shows fewer rows than the desk's ten: one constant, five", () => {
    expect(PHONE_TOP_ROWS).toBe(5);
    expect(PHONE_TOP_ROWS).toBeLessThan(TOP_N);
  });
  it("keeps every row, in one window the phone's CSS cuts at PHONE_TOP_ROWS and scrolls, with the note under the window, not in it", () => {
    expect(html.match(/class="pane-row top-row"/g)).toHaveLength(TOP_N);
    const window = /<div class="top-scroll">([\s\S]*?)<\/div>/.exec(html)?.[1] ?? "";
    expect(window.match(/top-row-\d+"/g)).toHaveLength(TOP_N);
    expect(window).not.toContain("pane-hint");
    expect(html).toMatch(/<\/div><p class="pane-hint" id="top-where">/);
  });
});

describe("the All proposals list's slot in Top proposals (x12-alllist: the menu rebuild left it hidden)", () => {
  it("is shown when Top proposals takes it, though the menu parks it hidden", () => {
    const placed: unknown[] = [];
    const host = { appendChild: (e: unknown) => { placed.push(e); return e; } };
    const slot = { hidden: true };
    seatTheListSlot(host, slot);
    expect(placed).toEqual([slot]);
    expect(slot.hidden).toBe(false);
  });
});
