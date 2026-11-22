// A phone's pane type is one step down (Eric, 2026-11-21: "make the fonts smaller"). The scale is CSS tokens, so this
// reads the rules that hold them.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./90-style-the-page.css", import.meta.url), "utf8");
const panes = readFileSync(new URL("./79-style-the-panes.css", import.meta.url), "utf8");
const paneRule = (sel: string): string => {
  const bodies = [...panes.matchAll(/^(\s*)([^{}\n]+?) \{([^}]*)\}/gm)].filter((m) => m[2]?.trim() === sel).map((m) => m[3] ?? "");
  expect(bodies.length, sel).toBeGreaterThan(0);
  return bodies.join(" ");
};

describe("a phone's type is one step down", () => {
  const phone = /@media \(pointer: coarse\) \{ \.pane, #rail\[data-panel\], #notice-strip, #eye-plate \{([^}]*)\} \}/.exec(panes)?.[1] ?? "";
  it("body 16 to 15 (the desk's token), quiet 14 to 12, the title 18 to 16", () => {
    expect(phone).toContain("--type-body: var(--font-body)");
    expect(phone).toContain("--type-quiet: 12px");
    expect(phone).toContain("--type-title: var(--font-secondary)");
  });
  it("keeps every tap target at 44 px or more", () => {
    expect(css).toMatch(/@media \(pointer: coarse\) \{ body \{ --control-height: 52px; --control-compact: 48px;/);
    expect(paneRule(".pane-row[data-kind]")).toContain("min-height: var(--pane-row)");
  });
});
