import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { placeAtAPoint, pressClosesTheDropdown } from "./65-drop-a-menu";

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

describe("a dropdown opened at a point on the map (a tap's Add)", () => {
  const view = { width: 1280, height: 800, top: 70, gutter: 10 };
  it("hangs just below and right of the point when it fits there", () => {
    expect(placeAtAPoint({ x: 400, y: 300 }, { width: 300, height: 320 }, view)).toEqual({ left: 408, top: 308 });
  });
  it("stands above the point when there is no room below, and left of it when there is none to the right", () => {
    expect(placeAtAPoint({ x: 1200, y: 700 }, { width: 300, height: 320 }, view)).toEqual({ left: 892, top: 372 });
  });
  it("is kept on the screen and under the bar, whatever the point", () => {
    // too tall for either side: as low as it fits (its foot a gutter above the screen's), never over the bar
    expect(placeAtAPoint({ x: 640, y: 90 }, { width: 300, height: 700 }, view).top).toBe(90);
    expect(placeAtAPoint({ x: 640, y: 90 }, { width: 300, height: 760 }, view).top).toBe(70);
    // too wide for either side: from the gutter
    expect(placeAtAPoint({ x: 640, y: 300 }, { width: 1270, height: 300 }, view).left).toBe(10);
  });
});
