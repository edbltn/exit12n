import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { BAR_CAP, barSizesAt, LOGO_ASPECT, ON_SCREEN, ROW_ONE, ROW_TWO, type MenuRow } from "./71-keep-one-bar";
import { MENU_SECTIONS } from "./68-order-the-menu";

describe("what stands in the bar's two rows (Eric, 2026-11-21: a second row; the person rightmost of the first)", () => {
  it("has the menu, Back, Forward, Undo, Redo, Add and the person in row 1 and grab, pointer, microphone and eye in row 2", () => {
    expect([...ROW_ONE]).toEqual(["menu", "back", "forward", "undo", "redo", "add", "account"]);
    expect([...ROW_TWO]).toEqual(["grab", "pointer", "mic", "eye"]);
    expect([...ON_SCREEN]).toEqual(["back", "forward", "undo", "redo", "add", "account"]);
  });
});

describe("the two-row bar (Eric, 2026-11-21: enlarge City Edit, shrink the buttons to squares)", () => {
  it("caps the bar at 390 px", () => {
    expect(BAR_CAP).toBe(390);
  });
  it("states the square, the gap and the logo's box at every required width", () => {
    const at = (w: number) => { const s = barSizesAt(w); return { ...s, logoHeight: Math.round(s.logoHeight * 10) / 10 }; };
    expect(at(320)).toEqual({ square: 32, gap: 4, logoWidth: 44, logoHeight: 24.4 });
    expect(at(360)).toEqual({ square: 32, gap: 4, logoWidth: 84, logoHeight: 46.7 });
    expect(at(390)).toEqual({ square: 32, gap: 4, logoWidth: 106, logoHeight: 58.9 });
    expect(at(768)).toEqual({ square: 32, gap: 4, logoWidth: 122, logoHeight: 67.8 });
    expect(at(1280)).toEqual({ square: 32, gap: 4, logoWidth: 122, logoHeight: 67.8 });
  });
  it("never has a square under 32 px, never spends more than the bar holds, keeps the logo at its aspect ratio inside both rows' height", () => {
    for (let w = 280; w <= 1600; w += 1) {
      const { square, gap, logoWidth, logoHeight } = barSizesAt(w);
      const inside = Math.min(BAR_CAP, w - 2 * (w <= 375 ? 4 : 8)) - 16;
      expect(square).toBeGreaterThanOrEqual(32);
      expect(Number.isInteger(square)).toBe(true);
      expect(logoWidth + 7 * square + 7 * gap).toBeLessThanOrEqual(inside + 1e-9);
      expect(logoHeight).toBeLessThanOrEqual(2 * square + gap + 1e-9);
      expect(logoWidth / logoHeight).toBeLessThanOrEqual(LOGO_ASPECT + 1e-9);
    }
  });
  it("grows the squares past 32 px only while the logo still spans both rows at its own aspect ratio", () => {
    // a bar cap wide enough for 36 px squares: 1.8 * (2 * 36 + 4) + 7 * 36 + 7 * 4 = 416.8 inside
    const { square, logoWidth, logoHeight } = barSizesAt(1280, 440);
    expect(square).toBeGreaterThan(32);
    expect(logoHeight).toBeCloseTo(2 * square + 4, 6);
    expect(logoWidth / logoHeight).toBeCloseTo(LOGO_ASPECT, 6);
  });
});

describe("the menu's rows", () => {
  it("are the rows of 68's named sections: the bar stands each in its section (the order and the sections are tested there)", () => {
    const every: MenuRow[] = MENU_SECTIONS.flatMap((x) => [...x.rows]);
    expect(every).toContain("account");
    expect(every).toContain("export");
    // what has another home is not a menu row: Undo and Redo are in the bar itself
    expect(ON_SCREEN).toContain("undo");
    expect(every as string[]).not.toContain("history");
  });
});

describe("the one bar's Add is the + alone, centred (Eric, 2026-11-21: 'Make the \"+\" for add centered on its button')", () => {
  it("hides the empty armed slot, so its flex gap no longer pushes the + left of centre", () => {
    const css = readFileSync(join(__dirname, "90-style-the-page.css"), "utf8");
    expect(css).toMatch(/body\[data-one-bar\] \.one-bar :is\(#tool-add\) :is\(\.word, \.caret, \.armed:empty\)[^{]*\{ display: none; \}/);
  });
});
