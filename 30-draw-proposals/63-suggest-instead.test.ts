import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { suggestionHtml, suggestionWords } from "./63-suggest-instead";

const css = readFileSync(new URL("../20-show-the-ground/90-style-the-page.css", import.meta.url), "utf8");

describe("the suggestion's words", () => {
  it("says what is nearby, how far and how many are for it", () => {
    expect(suggestionWords({ targetName: "Bench", distanceM: 3.2, targetVotes: 4 })).toBe("Someone proposed a bench 3 m away, with 4 votes for it.");
    expect(suggestionWords({ targetName: "Bench", distanceM: 0.4, targetVotes: 1 })).toBe("Someone proposed a bench right there, with 1 vote for it.");
    expect(suggestionWords({ targetName: "Tree", distanceM: 12, targetVotes: 2 })).toMatch(/a tree/);
  });
  it("uses an before a vowel", () => {
    expect(suggestionWords({ targetName: "Art installation", distanceM: 5, targetVotes: 2 })).toMatch(/proposed an art installation/);
  });
});

describe("the suggestion names the thing, not the menu entry", () => {
  const said = (targetName: string) => suggestionWords({ targetName, distanceM: 0.2, targetVotes: 4 });
  it("drops the Add of an Add type", () => {
    expect(said("Add bench")).toBe("Someone proposed a bench right there, with 4 votes for it.");
    expect(said("Add a path")).toBe("Someone proposed a path right there, with 4 votes for it.");
    expect(said("Add stairs")).toBe("Someone proposed stairs right there, with 4 votes for it.");
    expect(said("Add art installation")).toMatch(/^Someone proposed an art installation /);
  });
  it("turns Remove and Move into what was proposed", () => {
    expect(said("Remove tree")).toBe("Someone proposed removing a tree right there, with 4 votes for it.");
    expect(said("Move court")).toBe("Someone proposed moving a court right there, with 4 votes for it.");
  });
  it("keeps a name a person typed as they typed it, apart from a capital first letter", () => {
    expect(said("Reading garden")).toMatch(/proposed a reading garden /);
    expect(said("BBQ pit")).toMatch(/proposed a BBQ pit /);
  });
});

describe("the suggestion's DOM", () => {
  const html = suggestionHtml({ targetName: "Bench <b>", distanceM: 3, targetVotes: 2 });
  it("has the two answers, the primary one named as Eric worded it", () => {
    expect(html).toMatch(/id="suggest-take"[^>]*>Vote for this instead</);
    expect(html).toMatch(/id="suggest-keep"[^>]*>Keep mine</);
  });
  it("escapes the name and is a status for a screen reader", () => {
    expect(html).toContain("bench &lt;b&gt;");
    expect(html).toMatch(/role="status"|aria-live/);
  });
  it("gives the primary answer the page's one accent, not its own colour", () => {
    expect(css).toMatch(/#suggest-slot #suggest-take\s*\{[^}]*var\(--color-start\)/);
    expect(css).not.toMatch(/#suggest-slot \.primary[^{]*\{[^}]*var\(--accent\)/);
  });
  it("is plain: no card, badge or shadow class", () => {
    expect(html).not.toMatch(/class="[^"]*\b(card|badge|plate)\b/);
  });
});
