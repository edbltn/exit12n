import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { addShowsItsWord, BAR_CAP, barSizesAt, CITY_EDIT, LOGO_ASPECT, ON_SCREEN, ROW_ONE, ROW_TWO, SITE_LOGO_SHA256, type MenuRow } from "./71-keep-one-bar";
import { createHash } from "node:crypto";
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
    // (the site's mark since 11/24, 460 by 232: a little wider than the 72 by 40 drawn before, so a square is a px or two less)
    expect(at(320)).toEqual({ square: 32, gap: 4, logoWidth: 80, logoHeight: 40.3 });
    expect(at(360)).toEqual({ square: 32, gap: 4, logoWidth: 120, logoHeight: 60.5 });
    expect(at(390)).toEqual({ square: 32, gap: 4, logoWidth: 134.8, logoHeight: 68 });
    expect(at(768)).toEqual({ square: 34, gap: 4, logoWidth: 142.8, logoHeight: 72 });
    expect(at(1280)).toEqual({ square: 34, gap: 4, logoWidth: 142.8, logoHeight: 72 });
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
    // a bar cap wide enough for squares past 32: 460/232 * (2 * 39 + 4) + 6 * 39 + 6 * 4 = 420.6 inside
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

describe("the CITY EDIT logo is sphericalharmonics.org's own, its letters in the middle of their tiles (Eric, 2026-11-24)", () => {
  // Eric, 11/24: "use the correct CITY EDIT logo, the one shown on sphericalharmonics.org. Take the exact asset from the main site
  // rather than redrawing it, and keep its letters centred in their boxes" (11/22: stuck to the top on his iPad, when they were text)
  const file = readFileSync(fileURLToPath(new URL("./city-edit-2line.svg", import.meta.url)), "utf8");
  it("is the site's file, byte for byte (actogon/sphericalharmonics assets/logos/city-edit-2line.svg)", () => {
    expect(createHash("sha256").update(file).digest("hex")).toBe(SITE_LOGO_SHA256);
    expect(CITY_EDIT).toBe(file);
    expect(CITY_EDIT).not.toMatch(/<text|dominant-baseline|font-family|<image/); // shapes: no font, no baseline, no picture
  });
  it("keeps the mark's own shape: the bar's box is its 460 by 232", () => {
    expect(CITY_EDIT).toContain('viewBox="-9 -9 460 232"');
    expect(LOGO_ASPECT).toBe(460 / 232);
  });
  /** A path's box from its points (M, L, H, V, Q ends and Z, absolute): a glyph's outline has a point at each extreme. */
  const bounds = (d: string) => {
    const xs: number[] = [], ys: number[] = [];
    let x = 0, y = 0;
    for (const [, cmd, args] of d.matchAll(/([MLHVQZ])([^MLHVQZ]*)/g)) {
      const n = (args ?? "").trim().split(/[\s,]+/).filter(Boolean).map(Number);
      // H and V move one way; Q's ends are every second pair; M and L are pairs; Z adds nothing
      const pts: [number, number][] = cmd === "H" ? n.map((v) => [v, y]) : cmd === "V" ? n.map((v) => [x, v])
        : cmd === "Q" ? Array.from({ length: n.length / 4 }, (_, i) => [n[4 * i + 2]!, n[4 * i + 3]!])
        : cmd === "Z" ? [] : Array.from({ length: n.length / 2 }, (_, i) => [n[2 * i]!, n[2 * i + 1]!]);
      for (const [px, py] of pts) { x = px; y = py; xs.push(x); ys.push(y); }
    }
    return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
  };
  it("has eight tiles, C I T Y over E D I T, each letter's middle within a hundredth of the tile of the tile's middle", () => {
    const tiles = [...CITY_EDIT.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)].map((m) => ({ cx: +m[1]! + +m[3]! / 2, cy: +m[2]! + +m[4]! / 2, w: +m[3]! }));
    const letters = [...CITY_EDIT.matchAll(/<path d="([^"]+)"/g)].map((m) => bounds(m[1]!));
    expect(tiles).toHaveLength(8);
    expect(letters).toHaveLength(8);
    for (const [i, t] of tiles.entries()) {
      const b = letters[i]!;
      expect(Math.abs((b.x0 + b.x1) / 2 - t.cx), `letter ${i} across`).toBeLessThan(t.w / 100);
      expect(Math.abs((b.y0 + b.y1) / 2 - t.cy), `letter ${i} down`).toBeLessThan(t.w / 100);
      expect(b.y1 - b.y0, `letter ${i} height`).toBeGreaterThan(t.w * 0.4);
    }
  });
});
