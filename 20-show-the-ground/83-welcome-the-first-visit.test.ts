import { describe, expect, it } from "vitest";
import { areaOf } from "./12-know-the-area";
import { WELCOME_WORDS, keepWelcomeDismissed, welcomeDismissed, welcomeHtml, welcomeKey, welcomeOpensOnLoad, welcomesThisSite } from "./83-welcome-the-first-visit";

/** A storage that remembers in a Map, or throws on every call (a private window). */
function memory(): Storage {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k), clear: () => m.clear(), key: () => null, length: 0 } as Storage;
}
const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); }, removeItem: () => { throw new Error("blocked"); } } as unknown as Storage;

describe("which sites welcome", () => {
  it("welcomes Exit 12N (no area file) and no other site unless its file says so", () => {
    expect(welcomesThisSite(null)).toBe(true);
    const riverside = areaOf("riverside-85-120");
    expect(riverside).not.toBeNull();
    expect(welcomesThisSite(riverside)).toBe(false);
    expect(welcomesThisSite({ ...riverside!, welcome: true })).toBe(true);
  });
});

describe("remembering 'Don't show this again'", () => {
  it("keeps one key per site", () => {
    expect(welcomeKey("")).toBe("exit12n.welcome.exit12n");
    expect(welcomeKey("riverside-85-120")).toBe("exit12n.welcome.riverside-85-120");
  });
  it("shows to a first visit, and never again once the box was ticked at dismissal", () => {
    const s = memory();
    expect(welcomeDismissed(s, "")).toBe(false);
    keepWelcomeDismissed(s, "", true);
    expect(welcomeDismissed(s, "")).toBe(true);
    expect(welcomeOpensOnLoad({ welcomes: true, dismissed: welcomeDismissed(s, ""), suppressed: false })).toBe(false);
  });
  it("shows again on the next visit when the box was not ticked", () => {
    const s = memory();
    keepWelcomeDismissed(s, "", false);
    expect(welcomeDismissed(s, "")).toBe(false);
    expect(welcomeOpensOnLoad({ welcomes: true, dismissed: false, suppressed: false })).toBe(true);
  });
  it("one site's answer is not another's", () => {
    const s = memory();
    keepWelcomeDismissed(s, "", true);
    expect(welcomeDismissed(s, "riverside-85-120")).toBe(false);
  });
  it("survives storage that throws (shows every time, never crashes)", () => {
    expect(welcomeDismissed(broken, "")).toBe(false);
    expect(() => keepWelcomeDismissed(broken, "", true)).not.toThrow();
    expect(welcomeDismissed(null, "")).toBe(false);
  });
  it("stays away where the site does not welcome or the checks ask for no plates", () => {
    expect(welcomeOpensOnLoad({ welcomes: false, dismissed: false, suppressed: false })).toBe(false);
    expect(welcomeOpensOnLoad({ welcomes: true, dismissed: false, suppressed: true })).toBe(false);
  });
  it("does not take the place of an offer a reload brought back (Eric, 11/21: \"I also lost the modal\"; 12/26: one at a time)", () => {
    expect(welcomeOpensOnLoad({ welcomes: true, dismissed: false, suppressed: false, busy: true })).toBe(false);
    expect(welcomeOpensOnLoad({ welcomes: true, dismissed: false, suppressed: false, busy: false })).toBe(true);
  });
});

describe("the plate's words", () => {
  it("says Eric's words and offers the box, unticked", () => {
    expect(WELCOME_WORDS).toBe("Welcome! Tap anywhere on the map to add a proposal.");
    const html = welcomeHtml();
    expect(html).toContain(WELCOME_WORDS);
    expect(html).toContain("Don't show this again");
    expect(html).toContain('id="welcome-close"');
    expect(html).toMatch(/<input type="checkbox" id="welcome-forever">/);
  });
});
