// A phone's type is one step down (Eric, 2026-11-21: "make the fonts smaller"). The scale is CSS tokens, set in the one
// block at the top of the page's stylesheet, so this reads the rules that hold them.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { tokensOf } from "./89-keep-to-the-tokens";

const css = readFileSync(new URL("./90-style-the-page.css", import.meta.url), "utf8");
const panes = readFileSync(new URL("./79-style-the-panes.css", import.meta.url), "utf8");
const paneRule = (sel: string): string => {
  const bodies = [...panes.matchAll(/^(\s*)([^{}\n]+?) \{([^}]*)\}/gm)].filter((m) => m[2]?.trim() === sel).map((m) => m[3] ?? "");
  expect(bodies.length, sel).toBeGreaterThan(0);
  return bodies.join(" ");
};

describe("a phone's type is one step down", () => {
  const desk = tokensOf(css, ":root"), finger = tokensOf(css, ":root", "(pointer: coarse)");
  it("body stays 15 (the desk's own), quiet 14 to 12, the title 18 to 16; the vote's count stays 22", () => {
    expect([desk["--type-display"], desk["--type-title"], desk["--type-body"], desk["--type-quiet"]]).toEqual(["22px", "18px", "15px", "11px"]);
    expect(finger["--type-title"]).toBe("16px");
    expect(finger["--type-quiet"]).toBe("12px");
    expect(finger["--type-body"]).toBeUndefined();
    expect(finger["--type-display"]).toBeUndefined();
  });
  it("is one scale for the whole page: the panes set no size of their own", () => {
    expect(panes).not.toMatch(/--type-(display|title|body|quiet)\s*:/);
  });
  it("keeps every tap target at 44 px or more", () => {
    expect(finger["--control-height"]).toBe("52px");
    expect(finger["--control-compact"]).toBe("48px");
    expect(desk["--pane-row"]).toBe("var(--control-compact)");
    expect(paneRule(".pane-row[data-kind]")).toContain("min-height: var(--pane-row)");
  });
});
