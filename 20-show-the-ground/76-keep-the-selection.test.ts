import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { sameWordsAt } from "./70-lay-out-the-chrome";

describe("text selected in the card stays selected when the card is drawn again (Ira, 2026-12-27)", () => {
  it("keeps the place when the same words stand there", () => {
    expect(sameWordsAt("Pollinator meadowBy Maya", "Pollinator meadowBy Maya", 0, 17)).toEqual([0, 17]);
  });
  it("follows the words when something before them changed length", () => {
    expect(sameWordsAt("9 votesA meadow for bees", "10 votesA meadow for bees", 7, 24)).toEqual([8, 25]);
  });
  it("lets the selection go when the words are gone, or stand in more than one place", () => {
    expect(sameWordsAt("A meadow", "A bench", 0, 8)).toBeNull();
    expect(sameWordsAt("xx tree", "tree tree", 3, 7)).toBeNull();
  });
});

describe("a proposal's words can be selected, the map and the controls cannot", () => {
  const css = readFileSync(new URL("./90-style-the-page.css", import.meta.url), "utf8");
  it("names the card and the panel's title among what can be selected, and its buttons among what cannot", () => {
    const text = /([^{}]*)\{\s*-webkit-user-select: text; user-select: text; \}/.exec(css)![1]!;
    expect(text).toContain("#draw-card"); expect(text).toContain('#rail[data-view="proposal"] #panel-title');
    expect(css).toMatch(/#draw-card :is\(button[^)]*\)[^{]*\{\s*-webkit-user-select: none; user-select: none; \}/);
    expect(css).toMatch(/html, body \{[^}]*user-select: none; \}/);
  });
});
