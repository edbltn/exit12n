import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { NOTE_SHOWN_CHARS, noteShown, proposalCardHtml } from "./60-show-the-drawing-chrome";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";

// Eric, 11/21: a proposal's note wraps onto as many lines as it needs and is cut only past about 500 characters.
const base: Submission = { id: "n1", kind: "point", typeId: "food-truck", widthM: 7, shape: "square", color: "#888888", coords: [[0, 0, 0]], authorId: "them", authorName: "Maya", votes: [{ voterId: "them", dir: 1 }], createdAt: 1 };
const facts = { mine: false, editable: false, shapeable: false, myVote: 0 as const, provisional: false, unsaved: false };
const words = (n: number) => { let s = ""; for (let i = 0; s.length < n; i++) s += `word${i} `; return s.slice(0, n).trimEnd(); };
const shown = (note: string) => /<div class="description"([^>]*)>([^<]*)<\/div>/.exec(proposalCardHtml({ ...base, note }, facts));

describe("a proposal's note in the proposal view", () => {
  it("the limit is one named constant, about 500", () => { expect(NOTE_SHOWN_CHARS).toBe(500); });
  it("a 40 and a 499 character note show whole, with no title", () => {
    for (const n of [40, 499]) { const note = words(n); expect(note.length).toBeLessThanOrEqual(n); expect(noteShown(note)).toBe(note); expect(shown(note)?.[1]).toBe(""); expect(shown(note)?.[2]).toBe(note); }
  });
  it("a 501 and a 900 character note are cut at a word boundary with an ellipsis, the whole note in the title", () => {
    for (const n of [501, 900]) {
      const note = words(n).padEnd(n, "x"), cut = noteShown(note);
      expect(cut.endsWith("…")).toBe(true);
      expect(cut.length).toBeLessThanOrEqual(NOTE_SHOWN_CHARS + 1);
      expect(note.startsWith(cut.slice(0, -1))).toBe(true);
      expect(/\s$/.test(cut.slice(0, -1))).toBe(false);
      expect(shown(note)?.[1]).toContain(`title="${note}"`);
    }
  });
  it("an 80-letter word is whole; a 900-letter word is cut hard at the limit", () => {
    const w = "a".repeat(80);
    expect(noteShown(w)).toBe(w);
    expect(noteShown("b".repeat(900))).toBe("b".repeat(NOTE_SHOWN_CHARS) + "…");
  });
  it("the css lets it wrap and break a long word, and keeps the one-line cut off it", () => {
    const css = readFileSync(new URL("../20-show-the-ground/79-style-the-panes.css", import.meta.url), "utf8");
    const rule = [...css.matchAll(/^\.pane-row\[data-kind="value"\] \.description \{([^}]*)\}/gm)].map((m) => m[1]).join(" ");
    expect(rule).toContain("overflow-wrap: anywhere");
    expect(rule).not.toMatch(/white-space: nowrap|text-overflow|line-clamp/);
  });
});
