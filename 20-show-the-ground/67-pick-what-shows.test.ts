import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EYE_BUTTON, EYE_PLATE_CLASS, eyePlateHtml } from "./67-pick-what-shows";

const layers = [{ layer: "trees", label: "Trees", count: "trees", on: true }, { layer: "buildings", label: "Buildings", count: "buildings", on: false }];

describe("the eye's menu (Eric, 2026-11-22: style What shows like a dropdown, like the Add dropdown)", () => {
  it("opens with the Add menu's own title line, not a window header with an X, then the layers' switches, then the slot of the two views' switches", () => {
    const html = eyePlateHtml(layers);
    expect(html).toMatch(/^<div class="eyebrow" id="eye-title">What shows<\/div>/);
    expect(html).not.toContain("eye-close");
    expect(html).not.toContain("pane-head");
    expect(html.indexOf('id="layers-list"')).toBeGreaterThan(html.indexOf('id="eye-title"'));
    expect(html.indexOf('id="view-switches"')).toBeGreaterThan(html.indexOf('id="layers-list"'));
  });
  it("lists the trees and the buildings, each a switch over its box, and no bridges (the buildings carry them)", () => {
    const html = eyePlateHtml(layers);
    expect([...html.matchAll(/data-layer="([a-z]+)"/g)].map((m) => m[1])).toEqual(["trees", "buildings"]);
    expect(html).toMatch(/<label class="pane-row" data-kind="switch"><input type="checkbox" data-layer="trees" checked><span class="main"><span class="label" title="Trees">Trees<\/span><\/span><span class="trail"><span class="value"><span data-count="trees">…<\/span><\/span><span class="sw"><\/span><\/span><\/label>/);
    expect(html).toMatch(/<input type="checkbox" data-layer="buildings">/);
    expect(html).not.toMatch(/bridges/i);
  });
  it("opens from an eye, an icon alone with a name", () => {
    expect(EYE_BUTTON).toContain('id="eye-button"');
    expect(EYE_BUTTON).toContain('aria-label="What shows"');
    expect(EYE_BUTTON).toContain('aria-expanded="false"');
    expect(EYE_BUTTON).toContain('aria-controls="eye-plate"');
    expect(EYE_BUTTON.replace(/<svg[\s\S]*?<\/svg>/g, "")).not.toMatch(/>[A-Za-z]/);
  });
});

describe("the eye's menu is the Add menu's kind of plate", () => {
  it("carries the Add menu's classes (plate, popover), so its look is the same rules", () => {
    expect(EYE_PLATE_CLASS.split(" ")).toEqual(expect.arrayContaining(["plate", "popover"]));
  });
  it("has no look of its own for the plate: no background, blur or border of #eye-plate (they come from .plate)", () => {
    const css = readFileSync(join(__dirname, "90-style-the-page.css"), "utf8");
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, "").split("}").filter((r) => /#eye-plate\b[^{]*\{/.test(r));
    expect(rules.length).toBeGreaterThan(0);
    for (const r of rules) { expect(r).not.toMatch(/background:/); expect(r).not.toMatch(/backdrop-filter/); expect(r).not.toMatch(/border:/); }
  });
  it("is one of the sheets under 900 px, as the Add menu is", () => {
    const css = readFileSync(join(__dirname, "90-style-the-page.css"), "utf8");
    expect(css).toMatch(/#presets\.popover, #eye-plate\.popover/);
  });
});
