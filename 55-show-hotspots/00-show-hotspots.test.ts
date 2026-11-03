import { describe, expect, it } from "vitest";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";
import { byVotes, clusterTalliesHtml, landedOfMine, hotspotFootHtml, hotspotHeadHtml, proposalRowHtml, proposalsHeadHtml, withFamilies } from "./00-show-hotspots";

const sub = (id: string, typeId: string, votes: Submission["votes"]): Submission => ({
  id, kind: "point", typeId, widthM: 2, shape: "circle", color: "#000000", rotationDeg: 0,
  coords: [[0, 0, 0]], authorId: "a", votes, createdAt: 1, note: null,
});

describe("withFamilies", () => {
  it("marks a removal as one, and only a removal", () => {
    const rows = withFamilies([
      sub("rm", "remove-tree", [{ voterId: "a", dir: 1 }]),
      sub("add", "add-tree", [{ voterId: "a", dir: 1 }]),
      sub("mv", "move-court", [{ voterId: "a", dir: 1 }]),
    ]);
    expect(rows.map((r) => [r.id, r.familyId, r.removal])).toEqual([
      ["rm", "changes", true],
      ["add", rows[1]!.familyId, undefined],
      ["mv", "changes", undefined],
    ]);
  });

  it("drops a removal made by a keep: its only vote is its author's −1, which the finder would drop too", () => {
    expect(withFamilies([sub("rm", "remove-tree", [{ voterId: "a", dir: -1 }])])).toEqual([]);
  });
});

describe("the hotspot card on the selection card's system", () => {
  it("has the card's head: a 28 px glyph, eyebrow over title, its tools as 28 px icon buttons; folded, no hairline under it", () => {
    const open = hotspotHeadHtml({ eyebrow: "Hotspots · 3 from 9 drawings", name: "Where the drawings agree", sort: "support", folded: false });
    expect(open).toMatch(/^<div class="head">/);
    expect(open).toMatch(/<div class="title"><div class="eyebrow">Hotspots · 3 from 9 drawings<\/div><div class="name">Where the drawings agree<\/div><\/div>/);
    expect(open.match(/<button type="button" class="icon"/g)?.length).toBe(3);
    expect(open).toMatch(/id="sort-support"[^>]*aria-pressed="true"/);
    const folded = hotspotHeadHtml({ eyebrow: "Hotspots · 3", name: "", sort: "support", folded: true });
    expect(folded).toMatch(/^<div class="head folded">/);
    expect(folded.match(/<button type="button" class="icon"/g)?.length).toBe(1);
    expect(folded).toMatch(/id="hotspots-fold"[^>]*aria-expanded="false"/);
  });
  it("puts Export on the grid: a label cell and two 32 px buttons", () => {
    const foot = hotspotFootHtml("/api");
    expect(foot).toMatch(/^<div class="field export"><span class="label">Export<\/span><div class="control">/);
    expect(foot).toMatch(/<a class="textbtn" href="\/api\/export\.geojson"/);
    expect(foot).toMatch(/<button type="button" class="textbtn" id="export-hotspots"[^>]*>hotspots\.json<\/button>/);
  });
  it("says a cluster's tallies in body text, without the − and + colours", () => {
    const html = clusterTalliesHtml({ people: 4, support: 3, oppose: 1, both: 0 }, true);
    expect(html).toBe(`<div class="tallies"><span class="net">4</span>&nbsp;people · 3&nbsp;for · 1&nbsp;against · contested</div>`);
    expect(html).not.toMatch(/--color-(start|end)|style=/);
  });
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
