import { describe, expect, it } from "vitest";
import { firstVisit, initials } from "./80-ask-your-name";

describe("firstVisit", () => {
  it("never asks: nothing stands between a first visit and its first vote; the anonymous default name stands", () => {
    expect(firstVisit({ urlName: null, kept: null, signedIn: false })).toBe("anonymous");
    expect(firstVisit({ urlName: null, kept: "Maya", signedIn: false })).toBe("keep");
    expect(firstVisit({ urlName: null, kept: null, signedIn: true })).toBe("keep");
  });
  it("takes ?name= silently, unless it is blank", () => {
    expect(firstVisit({ urlName: "Check", kept: "Maya", signedIn: false })).toBe("url");
    expect(firstVisit({ urlName: " ​", kept: null, signedIn: false })).toBe("anonymous");
  });
});

describe("initials", () => {
  it("shortens a name for the chip on a phone", () => {
    expect(initials("Amber Capybara")).toBe("AC");
    expect(initials("maya")).toBe("M");
    expect(initials("")).toBe("?");
  });
});
