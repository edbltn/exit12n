import { describe, expect, it } from "vitest";
import { YOURS_HIDDEN_CLASS, viewSwitchesHtml, viewWindowHtml, yoursHiddenHtml, yoursHiddenWords } from "./70-lay-out-the-chrome";

describe("the rail's 'Yours, hidden' line", () => {
  it("counts my hidden drawings and names the first two", () => {
    expect(yoursHiddenWords([])).toBe("");
    expect(yoursHiddenWords(["Bench"])).toBe("Yours, hidden: 1 (Bench)");
    expect(yoursHiddenWords(["Bench", "Tree"])).toBe("Yours, hidden: 2 (Bench, Tree)");
    expect(yoursHiddenWords(["Bench", "Tree", "Planter", "Lamp"])).toBe("Yours, hidden: 4 (Bench, Tree and 2 more)");
  });
});

describe("the rail's Yours-hidden line on the card's system", () => {
  it("is body text and a 32 px Show again button, not a caption and a link", () => {
    expect(YOURS_HIDDEN_CLASS).toBe("plate yours-hidden");
    expect(yoursHiddenHtml()).toBe(`<span id="yours-hidden-words"></span><button type="button" class="textbtn" id="yours-hidden-show">Show again</button>`);
  });
});

describe("the View window", () => {
  it("has its head, then Proposals, What's there and Colours, in that order, the layers and the key at their old ids", () => {
    const html = viewWindowHtml([{ layer: "trees", label: "Trees", count: "trees", on: false }, { layer: "buildings", label: "Buildings", count: "buildings", on: true }]);
    const at = (s: string) => html.indexOf(s);
    expect(at('id="layers-title">View<')).toBeGreaterThan(-1);
    expect(at('id="view-proposals"')).toBeLessThan(at('id="view-there"'));
    expect(at('id="view-there"')).toBeLessThan(at('id="view-colours"'));
    expect(html).toContain('<div role="group" id="layers-list"');
    expect(html).toContain('<div id="layers-key"></div>');
    expect(html).toMatch(/data-layer="trees" >/);
    expect(html).toMatch(/data-layer="buildings" checked>/);
  });
  it("draws the switches as two pressed or unpressed buttons", () => {
    const html = viewSwitchesHtml({ mine: false, others: true }, "view");
    expect(html).toMatch(/id="view-mine" data-switch="mine" aria-pressed="false"[^>]*>Mine</);
    expect(html).toMatch(/id="view-others" data-switch="others" aria-pressed="true"[^>]*>Others'</);
  });
});
