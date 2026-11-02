import { describe, expect, it } from "vitest";
import { YOURS_HIDDEN_CLASS, yoursHiddenHtml, yoursHiddenWords } from "./70-lay-out-the-chrome";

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
