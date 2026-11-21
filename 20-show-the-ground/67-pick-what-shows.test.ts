import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EYE_BUTTON, eyePlateHtml, keepTheDrop, pressClosesTheEye } from "./67-pick-what-shows";

const layers = [{ layer: "trees", label: "Trees", count: "trees", on: true }, { layer: "buildings", label: "Buildings", count: "buildings", on: false }];

describe("the eye's plate (Eric, 2026-11-21: an eye that drops Trees, Buildings, Others' proposals, Mine)", () => {
  it("is a pane with the pane's one header and its X, then the layers' switches, then the slot of the two views' switches", () => {
    const html = eyePlateHtml(layers);
    expect(html).toMatch(/^<header class="pane-head"[^>]*><div class="pane-titles"><h2 class="pane-title" id="eye-title">What shows<\/h2><\/div>/);
    expect(html).toContain('id="eye-close"');
    expect(html.indexOf('id="layers-list"')).toBeGreaterThan(html.indexOf('id="eye-close"'));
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
  it("closes on a press anywhere but the plate and its eye", () => {
    const at = (inside: boolean) => ({ closest: (sel: string) => (inside && sel === "#eye-plate, #eye-button" ? {} : null) });
    expect(pressClosesTheEye(at(false))).toBe(true);
    expect(pressClosesTheEye(at(true))).toBe(false);
  });
});

describe("the drop (it is a plate: it closes by the eye, the X, Escape and a press outside)", () => {
  const drop = () => { const seen: boolean[] = []; return { seen, d: keepTheDrop((open) => seen.push(open)) }; };
  it("opens and closes on the eye, and says each change once", () => {
    const { seen, d } = drop();
    expect(d.isOpen()).toBe(false);
    d.toggle(); d.toggle(); d.toggle();
    expect(seen).toEqual([true, false, true]);
    expect(d.isOpen()).toBe(true);
  });
  it("closes on the X and on Escape, and says nothing for a close of what is closed", () => {
    const { seen, d } = drop();
    d.close();
    expect(seen).toEqual([]);
    d.toggle(); d.close();
    d.toggle(); d.key("Escape");
    expect(seen).toEqual([true, false, true, false]);
  });
  it("keeps to other keys, and to a press on the plate or the eye, and closes on a press outside", () => {
    const { seen, d } = drop();
    d.toggle();
    d.key("Enter"); d.press(true);
    expect(d.isOpen()).toBe(true);
    d.press(false);
    expect(d.isOpen()).toBe(false);
    expect(seen).toEqual([true, false]);
  });
});

describe("the eye's plate is the app's plate (Eric, 2026-11-21: 'not styled like the others: opaque gray')", () => {
  it("takes the bar's and the panel's background and blur, not the pane's opaque paper", () => {
    const css = readFileSync(join(__dirname, "90-style-the-page.css"), "utf8");
    const rule = css.match(/body\[data-one-bar\] #eye-plate \{[^}]*\}/)![0];
    expect(rule).toContain("background: var(--plate-bg)");
    expect(rule).toContain("backdrop-filter: var(--plate-blur)");
    expect(rule).toContain("border: 1px solid var(--plate-line)");
  });
});
