import { describe, expect, it } from "vitest";
import { firstVisit, initials } from "./80-ask-your-name";

const fresh = { urlName: null, kept: null, signedIn: false, asked: false };

describe("firstVisit", () => {
  it("asks a first visit who it is, once (Eric, 2026-11-16: it should have asked)", () => {
    expect(firstVisit(fresh)).toBe("ask");
    expect(firstVisit({ ...fresh, asked: true })).toBe("anonymous"); // Skip is remembered
  });
  it("asks a phone that only ever went by the anonymous default it was given, never by a name it chose", () => {
    expect(firstVisit({ ...fresh, kept: "Amber Capybara" })).toBe("ask");
    expect(firstVisit({ ...fresh, kept: "Amber Capybara", asked: true })).toBe("keep");
  });
  it("does not ask a returning visitor who chose a name or signed in", () => {
    expect(firstVisit({ ...fresh, kept: "Maya" })).toBe("keep");
    expect(firstVisit({ ...fresh, signedIn: true })).toBe("keep");
    expect(firstVisit({ ...fresh, kept: "Amber Capybara", signedIn: true })).toBe("keep");
  });
  it("takes ?name= silently, unless it is blank", () => {
    expect(firstVisit({ ...fresh, urlName: "Check", kept: "Maya" })).toBe("url");
    expect(firstVisit({ ...fresh, urlName: "Check" })).toBe("url");
    expect(firstVisit({ ...fresh, urlName: " \u200b" })).toBe("ask");
  });
});

describe("initials", () => {
  it("shortens a name for the chip on a phone", () => {
    expect(initials("Amber Capybara")).toBe("AC");
    expect(initials("maya")).toBe("M");
    expect(initials("")).toBe("?");
  });
});
