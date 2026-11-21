import { describe, expect, it } from "vitest";
import { TOP_N, stepThrough, topListHtml, topProposals } from "./84-list-the-top-proposals";

type V = { voterId: string; dir: 1 | -1 };
const sub = (id: string, ups: number, downs: number, createdAt = 0) => ({
  id, createdAt, votes: [...Array.from({ length: ups }, (_, i): V => ({ voterId: `u${i}`, dir: 1 })), ...Array.from({ length: downs }, (_, i): V => ({ voterId: `d${i}`, dir: -1 }))],
});

describe("the top proposals", () => {
  it("ranks the most voted first by their count, ties by more votes, then the newest", () => {
    const list = topProposals([sub("a", 1, 0, 5), sub("b", 3, 1, 1), sub("c", 2, 0, 2), sub("d", 3, 1, 9), sub("e", 4, 2, 3)]);
    expect(list.map((s) => s.id)).toEqual(["e", "d", "b", "c", "a"]);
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
import { paneFaults, paneOutline } from "@show-the-ground/78-build-a-pane";

describe("the Top view", () => {
  const rows = [{ id: "a", name: "Bench", net: 5, inherited: 2, color: "#0a0" }, { id: "b", name: "Tree", net: 1, inherited: 0, color: "#0a0" }];
  const view = (o: Partial<Parameters<typeof topViewHtml>[0]> = {}) => topViewHtml({ rows, current: null, phase: 3, maxPhase: 5, phases: true, approximate: false, showAll: false, admin: false, ...o });
  it("says a count with its inherited votes: +5, 2 inherited", () => {
    expect(inheritedWords(5, 2)).toBe("+5, 2 inherited");
    expect(inheritedWords(5, 0)).toBe("+5");
    expect(inheritedWords(0, 1)).toBe("0, 1 inherited");
  });
  it("lists the rows, ranked, each opening its proposal", () => {
    const html = view({ current: "b" });
    expect(html).toMatch(/id="top-row-1"[^>]*data-id="a"/);
    expect(html).toMatch(/data-id="b"[^>]*aria-current="true"/);
    expect(html).toContain("+5, 2 inherited");
    expect(html).toMatch(/<button type="button" class="pane-row top-row" data-kind="proposal" id="top-row-1" data-id="a">/);
    expect(html).toMatch(/<span class="rank">1\.<\/span>/);
  });
  it("gives a visitor no control that moves between phases (R8): no stepper, no Show all, one quiet line saying where they are", () => {
    const html = view();
    expect(html).not.toMatch(/phase-prev|phase-next|top-show-all|pane-stepper/);
    expect(html).toMatch(/<p class="pane-hint" id="top-where">You are at phase 3\. Each thing you place shows you more of what others proposed\.<\/p>/);
    expect(html.match(/<p class="pane-hint"/g)).toHaveLength(1);
    expect(view({ phases: false })).not.toMatch(/top-where|phase/i);
  });
  it("lets the admin step the phases, in a section of its own at the view's foot: Phase 3 of 5, a button each way, each disabled at its end", () => {
    const html = view({ admin: true });
    expect(html).toMatch(/<h3 class="pane-label">Admin<\/h3>/);
    expect(html.indexOf("top-row-2")).toBeLessThan(html.indexOf("phase-prev"));
    expect(html).toContain("Phase 3 of 5");
    expect(html).toMatch(/id="phase-prev"(?![^>]*disabled)/);
    expect(html).toMatch(/id="phase-next"(?![^>]*disabled)/);
    expect(view({ admin: true, phase: 1 })).toMatch(/id="phase-prev"[^>]*disabled/);
    expect(view({ admin: true, phase: 5 })).toMatch(/id="phase-next"[^>]*disabled/);
  });
  it("has no stepper with phases off or one phase, and says when the result is approximate", () => {
    expect(view({ admin: true, phase: 1, maxPhase: 1 })).not.toMatch(/phase-prev/);
    expect(view({ admin: true, phases: false })).not.toMatch(/phase-prev/);
    expect(view({ approximate: true })).toMatch(/approximate/i);
    expect(view({ approximate: true }).match(/<p class="pane-hint"/g)).toHaveLength(1);
  });
  it("offers the admin Show every proposal, a switch, pressed when on", () => {
    expect(view({ admin: true, showAll: true })).toMatch(/<button type="button" class="pane-row" data-kind="switch" id="top-show-all" aria-pressed="true"/);
    expect(view({ admin: true })).toContain("Show every proposal");
  });
  it("says what to do when the list is empty: a newcomer at phase 0 sees only their own, so placing is the way in", () => {
    expect(view({ rows: [], phase: 0 })).toMatch(/<p class="pane-hint" id="top-empty">Nothing here yet\. Place something to see what others proposed\.<\/p>/);
    expect(view({ rows: [], phases: false })).toMatch(/Nothing proposed yet\. Add the first\./);
  });
  it("is built only from the system's sections and rows (Eric, 2026-11-21)", () => {
    for (const html of [view(), view({ admin: true, approximate: true }), view({ rows: [], phase: 0 }), view({ rows: [], phases: false, admin: true })]) expect(paneFaults(html)).toEqual([]);
    // a visitor: the ranked list and its one line; the admin: then the Admin section, the stepper and the switch
    expect(paneOutline(view()).map((x) => x.parts?.map((y) => y.cls))).toEqual([["pane-row", "pane-row", "pane-hint"]]);
    expect(paneOutline(view({ admin: true })).map((x) => x.parts?.map((y) => y.cls))).toEqual([["pane-row", "pane-row"], ["pane-label", "pane-row", "pane-row"]]);
  });
});
