import { describe, expect, it } from "vitest";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";
import { byVotes, landedOfMine, proposalRowHtml, proposalsHeadHtml } from "./00-show-the-proposals";
import { paneFaults } from "@show-the-ground/78-build-a-pane";

const sub = (id: string, typeId: string, votes: Submission["votes"]): Submission => ({
  id, kind: "point", typeId, widthM: 2, shape: "circle", color: "#000000", rotationDeg: 0,
  coords: [[0, 0, 0]], authorId: "a", votes, createdAt: 1, note: null,
});

describe("the View window's Proposals list", () => {
  it("orders by net votes, most first, ties newest first", () => {
    const at = (id: string, net: number, createdAt: number) => ({ ...sub(id, "add-tree", [{ voterId: "a", dir: 1 as const }, ...(net === 0 ? [{ voterId: "b", dir: -1 as const }] : net === 2 ? [{ voterId: "b", dir: 1 as const }] : [])]), createdAt });
    expect(byVotes([at("low", 0, 5), at("old", 1, 1), at("top", 2, 2), at("new", 1, 9)]).map((s) => s.id)).toEqual(["top", "new", "old", "low"]);
  });
  it("draws a row as a button that opens it and an eye that hides it; a hidden row stays, greyed, its eye pressed", () => {
    const shown = proposalRowHtml({ id: "x1", name: "Bench <b>", author: "you", net: 2, color: "#123456", hidden: false, on: false });
    expect(shown).toMatch(/^<div class="row proposal" id="proposal-row-x1" data-id="x1">/);
    expect(shown).toContain("Bench &lt;b&gt;");
    expect(shown).toContain('<span class="n net">+2</span>');
    expect(shown).toMatch(/class="icon eye" aria-pressed="false" aria-label="Hide Bench &lt;b&gt; for you"/);
    const hidden = proposalRowHtml({ id: "x1", name: "Bench", author: "Ana", net: 0, color: "#123456", hidden: true, on: true });
    expect(hidden).toMatch(/class="row proposal hidden on"/);
    expect(hidden).toMatch(/aria-pressed="true" aria-label="Show Bench for you"/);
    expect(hidden).toContain('<span class="n net">0</span>');
    expect(hidden).toContain('id="proposal-open-x1"');
    expect(hidden).toContain('id="proposal-eye-x1"');
  });
  it("offers Show all only while something is hidden", () => {
    expect(proposalsHeadHtml(3, 0)).not.toContain("show-all-proposals");
    expect(proposalsHeadHtml(3, 1)).toContain('<span class="muted">3 on the map · 1 hidden</span><button type="button" class="textbtn" id="show-all-proposals">Show all</button>');
  });
});

describe("a placement of mine landing while Mine is off", () => {
  const mineSub = (id: string, typeId = "add-bench", votes: Submission["votes"] = [{ voterId: "me-v", dir: 1 }]) => ({ ...sub(id, typeId, votes), authorId: "me" });
  it("is the first drawing of mine, with a +, not seen before and not a removal", () => {
    const seen = new Set(["old"]);
    expect(landedOfMine(seen, [mineSub("old"), sub("theirs", "add-tree", [{ voterId: "a", dir: 1 }])], "me")).toBeNull();
    expect(landedOfMine(seen, [mineSub("old"), mineSub("new")], "me")?.id).toBe("new");
    expect(landedOfMine(seen, [mineSub("gone", "add-bench", [])], "me")).toBeNull();
    expect(landedOfMine(seen, [mineSub("rm", "remove-tree")], "me")).toBeNull();
  });
});


describe("the list of every proposal, out of the menu and into Top proposals (Eric, 2026-11-21)", () => {
  const rows = [
    { id: "a", name: "Bench <b>", author: "Maya", net: 3, color: "#0a0", hidden: false, on: true },
    { id: "b", name: "Tree", author: "you", net: -1, color: "#a00", hidden: true, on: false },
  ];
  it("is one section of proposal rows, each with by whom, its count and the eye that hides it for me", async () => {
    const { proposalsPaneHtml } = await import("./00-show-the-proposals");
    const html = proposalsPaneHtml(rows);
    expect(paneFaults(html)).toEqual([]);
    expect(html).toMatch(/^<section class="pane-section" id="all-proposals"><h3 class="pane-label">All proposals · 2<\/h3>/);
    expect(html).toMatch(/<button type="button" class="pane-row proposal-open" data-kind="proposal" id="proposal-open-a" data-id="a" title="Select it and fly there" aria-current="true">/);
    expect(html).toContain("Bench &lt;b&gt;");
    expect(html).toMatch(/<span class="by">Maya<\/span>/);
    expect(html).toMatch(/<span class="count">\+3<\/span>/);
    expect(html).toMatch(/<button type="button" class="icon-btn eye" id="proposal-eye-a" data-id="a" aria-pressed="false" aria-label="Hide Bench &lt;b&gt; for you"/);
    expect(html).toMatch(/class="pane-row proposal-open hidden-for-me"[^>]*id="proposal-open-b"/);
    expect(html).toMatch(/id="proposal-eye-b" data-id="b" aria-pressed="true" aria-label="Show Tree for you"/);
  });
  it("offers the hidden ones back in one row, only while any is hidden; with nothing to list it is not drawn", async () => {
    const { proposalsPaneHtml } = await import("./00-show-the-proposals");
    expect(proposalsPaneHtml(rows)).toMatch(/<button type="button" class="pane-row" data-kind="do" id="show-all-proposals">.*Show the 1 hidden/);
    expect(proposalsPaneHtml(rows.slice(0, 1))).not.toContain("show-all-proposals");
    expect(proposalsPaneHtml([])).toBe("");
  });
});
