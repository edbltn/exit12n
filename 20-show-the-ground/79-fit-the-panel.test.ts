// The panel window is as tall as its content up to a cap, and as see-through as the bar (Eric, 2026-11-21: "The side panels
// don't need to be the full height. only long enough to accomoddate what's on them. make them the same transparency as
// other elements in the app"). The cap and the plate are CSS, so this reads the rules that hold them.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("./90-style-the-page.css", import.meta.url), "utf8");
// every rule body whose selector is exactly `sel` (the same selector stands in a desk and a phone block), joined
const rule = (sel: string): string => {
  const bodies = [...css.matchAll(/^(\s*)([^{}\n]+?) \{([^}]*)\}/gm)].filter((m) => m[2]?.trim() === sel).map((m) => m[3] ?? "");
  expect(bodies.length, sel).toBeGreaterThan(0);
  return bodies.join(" ");
};

describe("the panel window", () => {
  it("takes the plate's background and blur, the bar's", () => {
    const r = rule("body[data-one-bar] #rail[data-panel]");
    expect(r).toContain("background: var(--plate-bg)");
    expect(r).toContain("backdrop-filter: var(--plate-blur)");
  });
  it("is as tall as its content on a desk, capped under the bar, and no view stretches it", () => {
    const r = rule("body[data-one-bar] #rail[data-panel]");
    expect(r).toMatch(/height: auto/);
    expect(r).toMatch(/bottom: auto/);
    expect(r).toMatch(/max-height: calc\(100% - var\(--windows-top, 64px\) - 2 \* var\(--float-gutter\)\)/);
  });
  it("is as tall as its content on a phone, capped at the sheet's 60 vh", () => {
    const r = rule("body[data-one-bar] #rail[data-panel][data-detent]");
    expect(r).toMatch(/height: auto/);
    expect(r).toMatch(/max-height: 60vh/);
  });
  it("keeps the header put and scrolls the body", () => {
    expect(rule(".panel-body")).toContain("overflow-y: auto");
    expect(rule(".panel-head")).toContain("flex: none");
  });
});

// The phone's sheet starts with its header, and sections stand one step closer (Eric, 2026-11-21: "remove the top – white
// bar at top of the pane for the mobile panes. It's gobbling up unnecessary space. also reduce the spacing between sections").
const panes = readFileSync(new URL("./79-style-the-panes.css", import.meta.url), "utf8");
describe("the sheet's top and the gap between sections", () => {
  it("has no grab bar and no strip for one: the header is the first thing in the sheet", () => {
    for (const sel of [".panel-grabber", ".panel-handle", ".pane-grab"]) {
      expect(css.includes(sel), sel).toBe(false);
      expect(panes.includes(sel), sel).toBe(false);
    }
  });
  it("puts 16 px (--space-4, one step under 24) between two sections, still more than 0 between two rows", () => {
    expect(panes).toMatch(/--pane-gap: var\(--space-4\)/);
    expect(css).toMatch(/--space-4: 16px/);
    expect(panes).not.toMatch(/--pane-gap: var\(--space-6\)/);
  });
});
