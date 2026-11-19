import { describe, expect, it } from "vitest";
import { suggestionHtml, suggestionWords } from "./63-suggest-instead";

describe("the suggestion's words", () => {
  it("says what is nearby, how far and how many are for it", () => {
    expect(suggestionWords({ targetName: "Bench", distanceM: 3.2, targetVotes: 4 })).toBe("Someone proposed a Bench 3 m away, with 4 votes for it.");
    expect(suggestionWords({ targetName: "Bench", distanceM: 0.4, targetVotes: 1 })).toBe("Someone proposed a Bench right there, with 1 vote for it.");
    expect(suggestionWords({ targetName: "Tree", distanceM: 12, targetVotes: 2 })).toMatch(/an? Tree/);
  });
  it("uses an before a vowel", () => {
    expect(suggestionWords({ targetName: "Art installation", distanceM: 5, targetVotes: 2 })).toMatch(/proposed an Art installation/);
  });
});

describe("the suggestion's DOM", () => {
  const html = suggestionHtml({ targetName: "Bench <b>", distanceM: 3, targetVotes: 2 });
  it("has the two answers, the primary one named as Eric worded it", () => {
    expect(html).toMatch(/id="suggest-take"[^>]*>Vote for this instead</);
    expect(html).toMatch(/id="suggest-keep"[^>]*>Keep mine</);
  });
  it("escapes the name and is a status for a screen reader", () => {
    expect(html).toContain("Bench &lt;b&gt;");
    expect(html).toMatch(/role="status"|aria-live/);
  });
  it("is plain: no card, badge or shadow class", () => {
    expect(html).not.toMatch(/class="[^"]*\b(card|badge|plate)\b/);
  });
});
