import { describe, expect, it } from "vitest";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";
import { byVotes, clusterTalliesHtml, landedOfMine, hotspotFootHtml, hotspotHeadHtml, hotspotsPaneHtml, proposalRowHtml, proposalsHeadHtml, withFamilies } from "./00-show-hotspots";
import { paneFaults } from "@show-the-ground/78-build-a-pane";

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
  it("has the card's head: a 28 px glyph, eyebrow over title, its two sorts as 28 px icon buttons (the windows add the ▁; no fold)", () => {
    const open = hotspotHeadHtml({ eyebrow: "Hotspots · 3 from 9 drawings", name: "Where the drawings agree", sort: "support" });
    expect(open).toMatch(/^<div class="head">/);
    expect(open).toMatch(/<div class="title"><div class="eyebrow">Hotspots · 3 from 9 drawings<\/div><div class="name">Where the drawings agree<\/div><\/div>/);
    expect(open.match(/<button type="button" class="icon"/g)?.length).toBe(2);
    expect(open).toMatch(/id="sort-support"[^>]*aria-pressed="true"/);
    expect(open).not.toMatch(/hotspots-fold/);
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

describe("the Hotspots view in the panes' one system (Eric, 2026-11-21: every pane the same)", () => {
  const rows = [
    { id: "hs-1", rank: 1, label: "Rain garden", color: "#0aa", net: 4, extra: 0, people: 16, contested: false, on: true },
    { id: "hs-2", rank: 2, label: "Add <bus> lane", color: "#a00", net: 12, extra: 1, people: 1, contested: true, on: false },
  ];
  const view = (o: Partial<Parameters<typeof hotspotsPaneHtml>[0]> = {}) => hotspotsPaneHtml({ hotspots: 2, proposals: 13, sort: "support", rows, emptyWords: null, apiBase: "/api", describeFor: null, ...o });
  it("is built only from the system's parts, with no head of its own", () => {
    expect(paneFaults(view())).toEqual([]);
    expect(paneFaults(view({ rows: [], emptyWords: "Draw and vote; hotspots appear here." }))).toEqual([]);
    expect(view()).not.toMatch(/class="head"|glyphbox|class="eyebrow"/);
  });
  it("says in one quiet line what the list is, then how it is ranked, as a choice of two", () => {
    const html = view();
    expect(html).toMatch(/^<p class="pane-hint" id="hotspots-about">Where the proposals agree: 2 places from 13 proposals<\/p>/);
    expect(html).toMatch(/<span class="key">Rank by<\/span><span class="val"><span class="pane-choice" role="group" aria-label="Rank by"><button type="button" class="btn" id="sort-support" aria-pressed="true"[^>]*>Agreement<\/button><button type="button" class="btn" id="sort-divisive" aria-pressed="false"[^>]*>Contested<\/button><\/span>/);
    expect(view({ sort: "divisive" })).toMatch(/id="sort-divisive" aria-pressed="true"/);
  });
  it("lists each place as a proposal row: its rank, its family's swatch, what it is, its net, how many people, and whether it is contested, in words", () => {
    const html = view();
    expect(html).toMatch(/<button type="button" class="pane-row hotspot-row" data-kind="proposal" id="hotspot-row-hs-1" data-id="hs-1" aria-pressed="true" aria-current="true">/);
    expect(html).toMatch(/<span class="rank">1\.<\/span>/);
    expect(html).toContain("Add &lt;bus&gt; lane");
    expect(html).toMatch(/<span class="detail">\+12, 1 more<\/span>/);
    expect(html).toMatch(/<span class="count">16&nbsp;people<\/span>/);
    expect(html).toMatch(/<span class="count">1&nbsp;person<\/span><span class="mark" title="Many are against it, or torn">contested<\/span>/);
    expect(html).not.toContain("⚡");
  });
  it("keeps the slot the description is written into, under the place it is for", () => {
    const html = view({ describeFor: "hs-1" });
    expect(html).toMatch(/id="hotspot-row-hs-1"[\s\S]*?<\/button><div class="pane-part" id="describe-slot"><\/div><button[^>]*id="hotspot-row-hs-2"/);
  });
  it("offers the two downloads as rows under their own label", () => {
    const html = view();
    expect(html).toMatch(/<h3 class="pane-label">Download<\/h3><a class="pane-row" data-kind="do" id="export-geojson" href="\/api\/export\.geojson" download="exit12n-drawings\.geojson"/);
    expect(html).toMatch(/<button type="button" class="pane-row" data-kind="do" id="export-hotspots"/);
  });
  it("says what to do when there is none yet", () => {
    expect(view({ rows: [], hotspots: 0, emptyWords: "Draw and vote; hotspots appear here." })).toMatch(/<p class="pane-hint" id="hotspots-empty">Draw and vote; hotspots appear here\.<\/p>/);
  });
});

describe("the list of every proposal, out of the menu and into Top proposals (Eric, 2026-11-21)", () => {
  const rows = [
    { id: "a", name: "Bench <b>", author: "Maya", net: 3, color: "#0a0", hidden: false, on: true },
    { id: "b", name: "Tree", author: "you", net: -1, color: "#a00", hidden: true, on: false },
  ];
  it("is one section of proposal rows, each with by whom, its count and the eye that hides it for me", async () => {
    const { proposalsPaneHtml } = await import("./00-show-hotspots");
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
    const { proposalsPaneHtml } = await import("./00-show-hotspots");
    expect(proposalsPaneHtml(rows)).toMatch(/<button type="button" class="pane-row" data-kind="do" id="show-all-proposals">.*Show the 1 hidden/);
    expect(proposalsPaneHtml(rows.slice(0, 1))).not.toContain("show-all-proposals");
    expect(proposalsPaneHtml([])).toBe("");
  });
});
