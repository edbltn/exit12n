import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { dropdownLeft, pressClosesTheDropdown } from "./65-drop-a-menu";

describe("where a dropdown hangs (under its button's left edge, kept on the screen)", () => {
  it("takes the button's left edge", () => {
    expect(dropdownLeft({ buttonLeft: 120, width: 300, screen: 1280, gutter: 8 })).toBe(120);
  });
  it("is pulled back when it would run off the right edge", () => {
    expect(dropdownLeft({ buttonLeft: 700, width: 300, screen: 900, gutter: 8 })).toBe(592);
  });
  it("never goes left of the gutter", () => {
    expect(dropdownLeft({ buttonLeft: -5, width: 300, screen: 1280, gutter: 8 })).toBe(8);
    expect(dropdownLeft({ buttonLeft: 10, width: 2000, screen: 900, gutter: 8 })).toBe(8);
  });
});

describe("what closes a dropdown", () => {
  const dropdown = { contains: (t: unknown) => t === "inside" };
  const button = { contains: (t: unknown) => t === "button" };
  const press = (target: unknown) => ({ target });
  it("is a press anywhere but the dropdown and its button", () => {
    expect(pressClosesTheDropdown(press({ closest: () => null }), dropdown, button)).toBe(true);
    expect(pressClosesTheDropdown(press("inside"), dropdown, button)).toBe(false);
    expect(pressClosesTheDropdown(press("button"), dropdown, button)).toBe(false);
  });
  it("leaves it as it was for a press on the camera's tip", () => {
    expect(pressClosesTheDropdown(press({ closest: (sel: string) => (sel === "#camera-tip" ? {} : null) }), dropdown, button)).toBe(false);
  });
});

describe("the Add menu and the What shows menu are one dropdown, built by one piece of code", () => {
  const read = (p: string) => readFileSync(join(__dirname, p), "utf8");
  it("both mount it, and neither keeps a press-outside or an anchoring of its own", () => {
    const add = read("../30-draw-proposals/60-show-the-drawing-chrome.ts");
    const eye = read("./67-pick-what-shows.ts");
    expect(add).toContain("mountDropdown(");
    expect(eye).toContain("mountDropdown(");
    expect(add).not.toMatch(/this\.presets\.style\.left/);
    expect(eye).not.toMatch(/pointerdown/);
  });
});
