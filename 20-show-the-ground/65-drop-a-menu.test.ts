import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { pressClosesTheDropdown } from "./65-drop-a-menu";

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
    expect(add).not.toMatch(/keepOnScreen/);
    expect(eye).not.toMatch(/pointerdown/);
  });
});
