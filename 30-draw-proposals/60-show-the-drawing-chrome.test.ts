import { describe, expect, it } from "vitest";
import { noticeText, shortcutsApplyTo, withdrawWords } from "./60-show-the-drawing-chrome";

describe("the keyboard shortcuts apply only with the focus on the page or the canvas", () => {
  it("lets Backspace, Delete, R and Escape through on the body and the canvas, never in a text field", () => {
    expect(shortcutsApplyTo(null)).toBe(true);
    expect(shortcutsApplyTo({ tagName: "BODY" })).toBe(true);
    expect(shortcutsApplyTo({ tagName: "CANVAS" })).toBe(true);
    expect(shortcutsApplyTo({ tagName: "TEXTAREA" })).toBe(false);
    expect(shortcutsApplyTo({ tagName: "INPUT" })).toBe(false);
    expect(shortcutsApplyTo({ tagName: "BUTTON" })).toBe(false);
    expect(shortcutsApplyTo({ tagName: "DIV", isContentEditable: true })).toBe(false);
  });
});

describe("what the notice says", () => {
  const mine = { votes: [{ voterId: "me", dir: 1 as const }] }, none = { votes: [] }, theirs = { votes: [{ voterId: "them", dir: 1 as const }] };
  it("says Hidden when no + is left, else that only my + went", () => {
    expect(withdrawWords(none)).toBe("Hidden");
    expect(withdrawWords(theirs)).toBe("Your + is taken back");
    expect(withdrawWords(mine)).toBe("Your + is taken back");
  });
  it("counts the drawings not saved yet, offline or not, and says nothing when all is saved", () => {
    expect(noticeText("memory", 0)).toMatch(/^Offline: /);
    expect(noticeText("memory", 1)).toBe("Offline: 1 drawing not saved yet");
    expect(noticeText("memory", 3)).toBe("Offline: 3 drawings not saved yet");
    expect(noticeText("api", 2)).toBe("2 drawings not saved yet · trying again");
    expect(noticeText("api", 0)).toBe("");
  });
});
