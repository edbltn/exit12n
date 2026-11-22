import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { addShowsItsWord, BAR_CAP, barSizesAt, CITY_EDIT, LOGO_GLYPHS, LOGO_ASPECT, ON_SCREEN, ROW_ONE, ROW_TWO, type MenuRow } from "./71-keep-one-bar";
import { MENU_SECTIONS } from "./68-order-the-menu";

describe("what stands in the bar's two rows (Eric, 2026-11-21: a second row; the person rightmost of the first)", () => {
  it("has the menu, Back, Forward, Undo, Redo and the person in row 1 and grab, pointer, microphone, eye and Add in row 2", () => {
    expect([...ROW_ONE]).toEqual(["menu", "back", "forward", "undo", "redo", "account"]);
    expect([...ROW_TWO]).toEqual(["grab", "pointer", "mic", "eye", "add"]);
    expect([...ON_SCREEN]).toEqual(["back", "forward", "undo", "redo", "account"]);
  });
  it("has Add (Eric, 11/21: 'bring the plus down one row, expand to a rectangle with Add') start in the fifth column and end flush with the person", () => {
    const css = readFileSync(join(__dirname, "90-style-the-page.css"), "utf8");
    expect(css).toMatch(/grid-template-columns: var\(--bar-logo-w\) repeat\(6, var\(--bar-square\)\)/);
    expect(css).toMatch(/one-bar #tool-add \{ grid-area: 2 \/ 6 \/ span 1 \/ span 2;/);
    expect(css).toMatch(/one-bar #bar-account-button \{ grid-area: 1 \/ 7; \}/);
  });
});

describe("the two-row bar (Eric, 2026-11-21: enlarge City Edit, shrink the buttons to squares)", () => {
  it("caps the bar at 390 px", () => {
    expect(BAR_CAP).toBe(390);
  });
  it("states the square, the gap and the logo's box at every required width", () => {
    const at = (w: number) => { const s = barSizesAt(w); return { ...s, logoWidth: Math.round(s.logoWidth * 10) / 10, logoHeight: Math.round(s.logoHeight * 10) / 10 }; };
    // six columns of squares beside the mark; the inside is min(390, width - 2 margins) - 16
    expect(at(320)).toEqual({ square: 32, gap: 4, logoWidth: 80, logoHeight: 44.4 });
    expect(at(360)).toEqual({ square: 32, gap: 4, logoWidth: 120, logoHeight: 66.7 });
    expect(at(390)).toEqual({ square: 34, gap: 4, logoWidth: 129.6, logoHeight: 72 });
    expect(at(768)).toEqual({ square: 35, gap: 4, logoWidth: 133.2, logoHeight: 74 });
    expect(at(1280)).toEqual({ square: 35, gap: 4, logoWidth: 133.2, logoHeight: 74 });
  });
  it("never has a square under 32 px, never spends more than the bar holds, keeps the logo at its aspect ratio inside both rows' height", () => {
    for (let w = 280; w <= 1600; w += 1) {
      const { square, gap, logoWidth, logoHeight } = barSizesAt(w);
      const inside = Math.min(BAR_CAP, w - 2 * (w <= 375 ? 4 : 8)) - 16;
      expect(square).toBeGreaterThanOrEqual(32);
      expect(Number.isInteger(square)).toBe(true);
      expect(logoWidth + 6 * square + 6 * gap).toBeLessThanOrEqual(inside + 1e-9);
      expect(logoHeight).toBeLessThanOrEqual(2 * square + gap + 1e-9);
      expect(logoWidth / logoHeight).toBeLessThanOrEqual(LOGO_ASPECT + 1e-9);
    }
  });
  it("grows the squares past 32 px only while the logo still spans both rows at its own aspect ratio", () => {
    // a bar cap wide enough for 40 px squares: 1.8 * (2 * 40 + 4) + 6 * 40 + 6 * 4 = 415.2 inside
    const { square, logoWidth, logoHeight } = barSizesAt(1280, 440);
    expect(square).toBeGreaterThan(32);
    expect(logoHeight).toBeCloseTo(2 * square + 4, 6);
    expect(logoWidth / logoHeight).toBeCloseTo(LOGO_ASPECT, 6);
  });
});

describe("Add's rectangle: the + and the word, centred together (Eric, 11/21: 'so that it aligns with the top row buttons')", () => {
  it("spans two squares and the gap, and shows its word wherever the rectangle holds it", () => {
    for (let w = 280; w <= 1600; w += 1) {
      const { square, gap } = barSizesAt(w);
      expect(addShowsItsWord(2 * square + gap)).toBe(true); // 68 px at the smallest: icon 18 + 6 + "Add" + 2 x 8
    }
    expect(addShowsItsWord(40)).toBe(false);
  });
  it("is the same width as row 1: the two rows end flush, so Add ends where the person ends", () => {
    for (const w of [320, 360, 390, 768, 1280]) {
      const { square, gap } = barSizesAt(w);
      const rowOne = 5 * square + 5 * gap + square, rowTwo = 4 * square + 4 * gap + (2 * square + gap);
      expect(rowTwo).toBe(rowOne);
    }
  });
  it("lets the word go before it is clipped: no ellipsis, the + alone", () => {
    const css = readFileSync(join(__dirname, "90-style-the-page.css"), "utf8");
    expect(css).toMatch(/data-add-word="false"\] #tool-add \.word \{ display: none; \}/);
    expect(css).not.toMatch(/#tool-add[^{]*\{[^}]*text-overflow: ellipsis/);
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

describe("Add's + and word are centred together (Eric, 11/21; it was the + alone, centred, in a square)", () => {
  it("centres its contents, hides the empty armed slot and the caret, and yields its word when a type is armed", () => {
    const css = readFileSync(join(__dirname, "90-style-the-page.css"), "utf8");
    expect(css).toMatch(/one-bar #tool-add :is\(\.caret, \.armed:empty\)[^{]*\{ display: none; \}/);
    expect(css).toMatch(/#tool-add:has\(\.armed:not\(:empty\)\) \.word/);
  });
});

describe("the CITY EDIT logo's letters sit in the middle of their boxes (Eric, 2026-11-22: stuck to the top on his iPad)", () => {
  // the letters were text with dominant-baseline="central", which WebKit (every iPad browser) ignores: the baseline sat at the
  // box's middle and the letter hung above it. They are drawn shapes now: no font, no baseline.
  const boxes = [...CITY_EDIT.matchAll(/<rect x="(\d+)" y="(\d+)" width="16" height="16"\/>/g)].map((m) => ({ x: +m[1]!, y: +m[2]! }));
  /** The bounding box of a path made of M, L, H, V, Q and Z with absolute numbers (a curve's ends: its bulge stays inside them). */
  const bounds = (d: string) => {
    const xs: number[] = [], ys: number[] = [];
    let x = 0, y = 0;
    for (const [, cmd, args] of d.matchAll(/([MLHVQZ])([^MLHVQZ]*)/g)) {
      const n = (args ?? "").trim().split(/[\s,]+/).filter(Boolean).map(Number);
      if (cmd === "H") x = n[0]!; else if (cmd === "V") y = n[0]!;
      else if (cmd === "Q") { x = n[2]!; y = n[3]!; } else if (cmd !== "Z") { x = n[0]!; y = n[1]!; }
      if (cmd !== "Z") { xs.push(x); ys.push(y); }
    }
    return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  };
  it("draws the eight letters, each a shape with no font and no baseline", () => {
    expect(Object.keys(LOGO_GLYPHS).sort()).toEqual(["C", "D", "E", "I", "T", "Y"]);
    expect(CITY_EDIT).not.toMatch(/<text|dominant-baseline|font-family|text-anchor/);
    expect(boxes).toHaveLength(8);
    expect(CITY_EDIT.match(/data-letter="/g)).toHaveLength(8);
  });
  it("centres every glyph in its 16-unit box, across and down", () => {
    for (const [letter, d] of Object.entries(LOGO_GLYPHS)) {
      const b = bounds(d);
      expect({ letter, across: (b.x0 + b.x1) / 2, down: (b.y0 + b.y1) / 2 }).toEqual({ letter, across: 8, down: 8 });
      expect(b.y1 - b.y0).toBeGreaterThan(6);   // a letter, not a speck
      expect(b.y1 - b.y0).toBeLessThanOrEqual(10);
    }
  });
  it("puts each letter in its own box: C I T Y over E D I T, the box's middle the glyph's middle", () => {
    const placed = [...CITY_EDIT.matchAll(/<path data-letter="(\w)" transform="translate\(([\d.]+) ([\d.]+)\)"/g)].map((m) => ({ letter: m[1], x: +m[2]!, y: +m[3]! }));
    expect(placed.map((p) => p.letter).join("")).toBe("CITYEDIT");
    for (const [i, p] of placed.entries()) expect({ x: p.x, y: p.y }).toEqual({ x: boxes.find((b) => b.y === (i < 4 ? 1 : 23) && b.x === 1 + 18 * (i % 4))!.x, y: i < 4 ? 1 : 23 });
  });
  it("leaves the boxes and the mark's shape as they were, so nothing around it moves", () => {
    expect(CITY_EDIT).toContain('viewBox="0 0 72 40"');
    expect(boxes.map((b) => `${b.x},${b.y}`).sort()).toEqual(["1,1", "1,23", "19,1", "19,23", "37,1", "37,23", "55,1", "55,23"]);
  });
});
