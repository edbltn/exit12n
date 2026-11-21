// The strip under the bar (Eric, 2026-11-21: "the info panes ... should appear directly below the menu always, and pop
// the pane down. also so should tool tips suggesting actions"): the order of its notices (the newest first), when the
// strip is there, and where the window starts under it. The look is CSS, so this reads the rules that hold it.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { STRIP_GAP, newestFirst, stampRows, stripShows, windowsTopOf, type Stamp } from "./81-keep-the-strip";

const css = readFileSync(new URL("./90-style-the-page.css", import.meta.url), "utf8");
const rule = (sel: string): string => {
  const bodies = [...css.matchAll(/^(\s*)([^{}\n]+?) \{([^}]*)\}/gm)].filter((m) => m[2]?.trim() === sel).map((m) => m[3] ?? "");
  expect(bodies.length, sel).toBeGreaterThan(0);
  return bodies.join(" ");
};

describe("the notices, newest first", () => {
  const none = new Map<string, Stamp>();
  it("stamps a row when it comes up, and orders the rows newest first", () => {
    let s = stampRows(none, [{ key: "status", shown: true, text: "Connecting" }, { key: "draw", shown: false, text: "" }], 100);
    s = stampRows(s, [{ key: "status", shown: true, text: "Connecting" }, { key: "draw", shown: true, text: "1 drawing not saved yet" }], 200);
    expect(newestFirst(s)).toEqual(["draw", "status"]);
  });
  it("puts a row that says something new above the rest, and leaves one that says the same where it is", () => {
    let s = stampRows(none, [{ key: "a", shown: true, text: "one" }], 100);
    s = stampRows(s, [{ key: "a", shown: true, text: "one" }, { key: "b", shown: true, text: "two" }], 200);
    s = stampRows(s, [{ key: "a", shown: true, text: "one" }, { key: "b", shown: true, text: "two" }], 300);   // nothing changed
    expect(newestFirst(s)).toEqual(["b", "a"]);
    s = stampRows(s, [{ key: "a", shown: true, text: "one, again" }, { key: "b", shown: true, text: "two" }], 400);
    expect(newestFirst(s)).toEqual(["a", "b"]);
  });
  it("lets a row go when its condition ends, and puts it on top when it comes back", () => {
    let s = stampRows(none, [{ key: "a", shown: true, text: "x" }, { key: "b", shown: true, text: "y" }], 100);
    s = stampRows(s, [{ key: "a", shown: false, text: "" }, { key: "b", shown: true, text: "y" }], 200);
    expect(newestFirst(s)).toEqual(["b"]);
    s = stampRows(s, [{ key: "a", shown: true, text: "x" }, { key: "b", shown: true, text: "y" }], 300);
    expect(newestFirst(s)).toEqual(["a", "b"]);
  });
  it("breaks a tie by the row that was adopted last, first", () => {
    const s = stampRows(none, [{ key: "a", shown: true, text: "x" }, { key: "b", shown: true, text: "y" }], 100);
    expect(newestFirst(s)).toEqual(["b", "a"]);
  });
});

describe("when the strip is there", () => {
  it("is there while a notice or a suggestion is, and gone when neither is", () => {
    expect(stripShows({ notices: 0, suggestion: false })).toBe(false);
    expect(stripShows({ notices: 1, suggestion: false })).toBe(true);
    expect(stripShows({ notices: 0, suggestion: true })).toBe(true);
    expect(stripShows({ notices: 2, suggestion: true })).toBe(true);
  });
});

describe("where the window starts", () => {
  it("is under the bar when the strip is empty, and under the strip when it is there, a gap below either", () => {
    expect(windowsTopOf(60, null)).toBe(60 + STRIP_GAP);
    expect(windowsTopOf(60, 0)).toBe(60 + STRIP_GAP);            // an empty strip has no height: it is not there
    expect(windowsTopOf(60, 60)).toBe(60 + STRIP_GAP);           // (hidden: it has a box of no height at the bar's foot)
    expect(windowsTopOf(60, 104)).toBe(104 + STRIP_GAP);
    expect(windowsTopOf(60, 148)).toBe(148 + STRIP_GAP);         // the window follows the strip as it grows
    expect(windowsTopOf(60, 104)).toBeGreaterThan(windowsTopOf(60, null));
  });
  it("never puts the window above the bar's own foot", () => {
    expect(windowsTopOf(78, 40)).toBe(78 + STRIP_GAP);
  });
});

describe("the strip's look (the bar's plate, as wide as the bar, a line for each notice)", () => {
  it("is the bar's plate: its background, blur and border, and as wide as the bar", () => {
    const r = rule("body[data-one-bar] #notice-strip");
    expect(r).toContain("background: var(--plate-bg)");
    expect(r).toContain("backdrop-filter: var(--plate-blur)");
    expect(r).toContain("border: 1px solid var(--plate-line)");
    expect(r).toContain("width: min(var(--bar-cap), calc(100vw - var(--safe-left, 0px) - var(--safe-right, 0px) - 2 * var(--float-gutter)))");
  });
  it("is hidden when it holds nothing", () => {
    expect(rule("body[data-one-bar] #notice-strip[hidden]")).toContain("display: none");
  });
  it("wraps each notice to as many lines as it needs, never cut with an ellipsis", () => {
    const r = rule("body[data-one-bar] #notice-strip .status");
    expect(r).toContain("white-space: normal");
    expect(r).toContain("max-width: none");
    expect(css).not.toMatch(/#notice-strip[^{]*\{[^}]*(text-overflow: ellipsis|white-space: nowrap)/);
  });
  it("has no shadow or gradient, and its notices have no plate of their own inside it", () => {
    expect(rule("body[data-one-bar] #notice-strip")).not.toMatch(/shadow|gradient/);
    const row = rule("body[data-one-bar] #notice-strip .status");
    expect(row).toContain("background: none");
    expect(row).toContain("border: 0");
    expect(row).toContain("box-shadow: none");
  });
  it("stacks the chrome under the bar, so the strip is under it at any width", () => {
    const r = rule("body[data-one-bar] #chrome");
    expect(r).toContain("flex-direction: column");
    expect(r).toContain("flex-wrap: nowrap");
  });
  it("stands the suggestion's slot in the strip, not in the window", () => {
    expect(css).not.toMatch(/#rail\[data-panel\] > #suggest-slot/);
    expect(rule("body[data-one-bar] #notice-strip > #suggest-slot")).toContain("position: static");
  });
  it("draws the suggestion with the pane system's controls and type, and no sizes or colours of its own", () => {
    expect(css).not.toContain("strip-btn");
    const strip = [...css.matchAll(/^body\[data-one-bar\] \.strip-[^{]*\{([^}]*)\}/gm)].map((m) => m[1]).join(" ");
    expect(strip).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|border:|background:|color:/i);   // the controls and the inks are the pane system's
    const panes = readFileSync(new URL("./79-style-the-panes.css", import.meta.url), "utf8");
    expect(panes).toMatch(/^\.pane, #rail\[data-panel\], #notice-strip \{/m);   // the strip reads the panes' type tokens
  });
  it("gives the suggestion's words their own full line, wrapping, never cut with an ellipsis (a 30-character name stays whole at 388 px)", () => {
    const r = rule("body[data-one-bar] .strip-words");
    expect(r).toContain("flex: 1 1 100%");
    expect(r).toContain("white-space: normal");
    expect(r).not.toMatch(/ellipsis|nowrap|overflow:\s*hidden/);
    expect(rule("body[data-one-bar] .strip-head")).toContain("flex: 1 1 100%");   // the label (and the X) take their own row
    expect(rule("body[data-one-bar] .strip-actions")).toContain("margin-left: auto");   // the vote row under the words, at the right
  });
  it("sizes every button of the suggestion by the bar's own square, not a second number", () => {
    const r = rule("body[data-one-bar] #suggestions :is(.btn, .icon-btn)");
    expect(r).toContain("height: var(--bar-square)");
    expect(r).toMatch(/min-width: var\(--bar-square\)/);
    expect(css).toMatch(/\.one-bar :is\(#layers-button[^)]*\) \{[^}]*width: var\(--bar-square\)[^}]*height: var\(--bar-square\)/);   // the bar's buttons use the same variable
    expect(rule("body[data-one-bar] .strip-head")).toContain("display: flex");
  });
});
