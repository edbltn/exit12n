import { describe, expect, it } from "vitest";
import { undoButtonsHtml, undoTitle, undoneWords } from "./62-offer-undo-and-redo";
import { GONE } from "./45-remember-the-actions";

describe("the Undo and Redo buttons", () => {
  it("say in their titles what they will undo or redo, or that there is nothing to", () => {
    expect(undoTitle("Undo", "vote for Bench")).toBe("Undo: vote for Bench");
    expect(undoTitle("Redo", "move Bench")).toBe("Redo: move Bench");
    expect(undoTitle("Undo", null)).toBe("Nothing to undo");
    expect(undoTitle("Redo", null)).toBe("Nothing to redo");
  });
  it("say in the status line what was undone, or that its drawing is gone", () => {
    expect(undoneWords("undo", { did: "done", label: "place Bench" })).toBe("Undone: place Bench");
    expect(undoneWords("redo", { did: "done", label: "place Bench" })).toBe("Redone: place Bench");
    expect(undoneWords("undo", { did: "gone", label: "move Bench" })).toBe(GONE);
    expect(GONE).toBe("Nothing to undo: that drawing is gone");
    expect(undoneWords("redo", { did: "empty" })).toBe("Nothing to redo");
  });
  it("are two buttons with the ids the checks and the styles use, and their keys", () => {
    const html = undoButtonsHtml();
    expect(html).toContain(`id="undo-action"`);
    expect(html).toContain(`id="redo-action"`);
    expect(html).toMatch(/↶<\/span> Undo/);
    expect(html).toMatch(/↷<\/span> Redo/);
    expect(html).toContain(`aria-keyshortcuts="Control+Z Meta+Z"`);
  });
});
