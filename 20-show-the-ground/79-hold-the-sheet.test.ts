// The held sheet across a resize (Eric, 2026-11-21: "if I expand details it should extend below and be scrollable. not
// expand the size on mobile", and "make sure that resizing to ipad would look good for everything"): the height it
// holds follows the window, it is known again after the window came from a desk's layout, and it holds no other view.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { holdSheetHeight } from "./79-hold-the-sheet";

const panes = readFileSync(new URL("./79-style-the-panes.css", import.meta.url), "utf8");
const fakeSheet = (offsetHeight = 310) => { const props = new Map<string, string>(); return { offsetHeight, dataset: {} as Record<string, string | undefined>, style: { setProperty: (k: string, v: string) => void props.set(k, v), removeProperty: (k: string) => void props.delete(k), getPropertyValue: (k: string) => props.get(k) ?? "" } }; };

describe("the sheet's held height while the window changes", () => {
  it("holds the height the caller remembers, not the one the sheet has grown to", () => {
    const el = fakeSheet(506);   // Details is open and nothing held it: the sheet is at its 60% cap
    holdSheetHeight(el, true, true, 380, 150);
    expect(el.style.getPropertyValue("--sheet-hold")).toBe("380px");   // the floor: the closed sheet (150) is lower
    holdSheetHeight(el, true, true, 380, 420);
    expect(el.style.getPropertyValue("--sheet-hold")).toBe("420px");   // the closed sheet, where it is taller than the floor
  });
  it("holds the floor alone when the closed height was never seen (Details opened on a desk, the window then narrowed)", () => {
    const el = fakeSheet(506);
    holdSheetHeight(el, true, true, 315, 0);
    expect(el.style.getPropertyValue("--sheet-hold")).toBe("315px");
    expect(el.dataset.hold).toBe("");
  });
  it("follows the height of the window: called again with the new floor it holds the new one", () => {
    const el = fakeSheet(506);
    holdSheetHeight(el, true, true, 450, 150);   // 45% of 1000
    holdSheetHeight(el, true, true, 315, 150);   // 45% of 700
    expect(el.style.getPropertyValue("--sheet-hold")).toBe("315px");
  });
  it("lets go when the window becomes a desk's, and holds again when it comes back", () => {
    const el = fakeSheet(506);
    holdSheetHeight(el, true, true, 380, 150);
    holdSheetHeight(el, true, false, 380, 150);
    expect(el.dataset.hold).toBeUndefined();
    expect(el.style.getPropertyValue("--sheet-hold")).toBe("");
    holdSheetHeight(el, true, true, 380, 150);
    expect(el.style.getPropertyValue("--sheet-hold")).toBe("380px");
  });
  it("still takes the sheet's own height when no other is given (the press that opens Details)", () => {
    const el = fakeSheet(310);
    holdSheetHeight(el, true, true, 200);
    expect(el.style.getPropertyValue("--sheet-hold")).toBe("310px");
  });
});

describe("the rule that holds it", () => {
  it("holds the proposal's sheet only: the menu or Top proposals opened next keeps its own height", () => {
    const rules = [...panes.matchAll(/^\s*([^{}\n]+?) \{([^}]*)\}/gm)].filter((m) => /\[data-hold\]/.test(m[1] ?? ""));
    expect(rules.length).toBeGreaterThan(0);
    for (const r of rules) expect(r[1], r[1]).toMatch(/\[data-view="proposal"\]/);
  });
});
