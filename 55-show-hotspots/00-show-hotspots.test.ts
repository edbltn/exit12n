import { describe, expect, it } from "vitest";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";
import { clusterTalliesHtml, hotspotFootHtml, hotspotHeadHtml, withFamilies } from "./00-show-hotspots";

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
