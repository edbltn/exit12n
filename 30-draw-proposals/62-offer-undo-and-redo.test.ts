import { describe, expect, it } from "vitest";
import { undoButtonsHtml, undoTitle, undoneWords, refusedWords } from "./62-offer-undo-and-redo";
import { HttpError } from "@vote-on-proposals/40-store-through-the-api";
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
    expect(GONE).toBe("Nothing to undo: that proposal is gone");
    expect(undoneWords("redo", { did: "empty" })).toBe("Nothing to redo");
  });
  it("say in words what an API refusal of an Undo or a Redo means, not the request and its status (Eric, 11/21)", () => {
    const refused = (status: number) => new HttpError("PUT /submissions/abc/placement", status, '{"detail":"not your placement"}');
    expect(refusedWords("redo", refused(404))).toBe("Nothing to redo: that proposal is gone");
    expect(refusedWords("undo", refused(404))).toBe(GONE);
    expect(refusedWords("redo", refused(409))).toMatch(/redo.*no longer possible/i);
    expect(refusedWords("redo", refused(403))).toMatch(/redo.*no longer possible/i);
    expect(refusedWords("undo", refused(500))).toBe("The undo did not go through. Please try again.");
    for (const s of [404, 409, 403, 500]) expect(refusedWords("redo", refused(s))).not.toMatch(/PUT|placement|\{|\d{3}/);
  });
  it("are two toolbar icon buttons with the ids the checks and the styles use, their names and their keys (topbar-bits, 2026-11-04)", () => {
    const html = undoButtonsHtml();
    expect(html).toContain(`id="undo-action"`);
    expect(html).toContain(`id="redo-action"`);
    expect(html.match(/class="tool icon"/g)).toHaveLength(2);
    // each is an icon of the bar's own set (the panes' 18 px box and stroke), not a letter that looks like one (Eric, 11/21: consistent)
    expect(html).toMatch(/aria-label="Undo"><span class="glyph" aria-hidden="true"><svg [^>]*viewBox="0 0 18 18"[^>]*>.*?<\/svg><\/span><\/button>/);
    expect(html).toMatch(/aria-label="Redo"><span class="glyph" aria-hidden="true"><svg [^>]*viewBox="0 0 18 18"[^>]*>.*?<\/svg><\/span><\/button>/);
    expect(html).not.toMatch(/[↶↷]/);
    expect(html.match(/<svg/g)).toHaveLength(2);
    expect(html).toContain(`aria-keyshortcuts="Control+Z Meta+Z"`);
  });
});
