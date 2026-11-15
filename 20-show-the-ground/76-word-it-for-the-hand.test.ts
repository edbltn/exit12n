import { describe, expect, it } from "vitest";
import { clickOrTap, forTheHand, onATouchScreen } from "./76-word-it-for-the-hand";

describe("words for the hand that is using the page", () => {
  it("a coarse pointer is a touch screen; no matchMedia (a test, a server) is not", () => {
    expect(onATouchScreen(() => ({ matches: true }))).toBe(true);
    expect(onATouchScreen(() => ({ matches: false }))).toBe(false);
    expect(onATouchScreen(undefined)).toBe(false);
    expect(onATouchScreen(() => { throw new Error("no"); })).toBe(false);
  });
  it("tap on a touch screen, click on a desk, capitalised or not", () => {
    expect(clickOrTap(true)).toBe("tap");
    expect(clickOrTap(false)).toBe("click");
    expect(clickOrTap(true, true)).toBe("Tap");
    expect(clickOrTap(false, true)).toBe("Click");
  });
  it("a line with two wordings gives the touch one to fingers and the other to a mouse", () => {
    expect(forTheHand({ touch: "Tap a family", mouse: "Hover a family" }, true)).toBe("Tap a family");
    expect(forTheHand({ touch: "Tap a family", mouse: "Hover a family" }, false)).toBe("Hover a family");
  });
});
