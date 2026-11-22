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
    expect(r).toMatch(/max-height: calc\(100% - var\(--windows-top, 64px\) - 2 \* var\(--float-gutter\) - var\(--scale-strip\)\)/);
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

// A phone's panes never scroll sideways (Eric, 2026-11-21: "on the panes I can currently scroll horizontally on some.
// shouldn't be possible on mobile. make the fonts smaller, and just do truncation with '...'"). One rule in the pane
// system: the sheet never scrolls sideways, a row's text takes what its fixed parts leave and is cut with an ellipsis
// on one line, and a phone's type scale is one step down.
const panes = readFileSync(new URL("./79-style-the-panes.css", import.meta.url), "utf8");
const paneRule = (sel: string): string => {
  const bodies = [...panes.matchAll(/^(\s*)([^{}\n]+?) \{([^}]*)\}/gm)].filter((m) => m[2]?.trim() === sel).map((m) => m[3] ?? "");
  expect(bodies.length, sel).toBeGreaterThan(0);
  return bodies.join(" ");
};
const CUT = /white-space: nowrap/;

describe("the panes never scroll sideways", () => {
  it("the sheet's body, the window and the rail hold overflow-x hidden", () => {
    expect(paneRule(".panel-body")).toContain("overflow-x: hidden");
    expect(paneRule(".pane")).toContain("overflow: hidden");
    expect(paneRule("#rail[data-panel]")).toContain("overflow-x: hidden");
  });
  it("a row takes no more than the sheet, and its words take what the fixed parts leave", () => {
    expect(paneRule(".pane-row[data-kind]")).toContain("max-width: calc(100% + 2 * var(--pane-inset))");
    expect(paneRule(".pane-row[data-kind] .main")).toContain("min-width: 0");
  });
  it("a label, a value, and a trailing value are cut with an ellipsis on one line", () => {
    for (const sel of [".pane-row[data-kind] .label", ".pane-row[data-kind] .trail .value", ".pane-row[data-kind=\"value\"] .val:not(:has(input, textarea, button, .btn, .segs, .pane-choice, .pane-stepper, .description))"]) {
      const r = paneRule(sel);
      expect(r, sel).toMatch(CUT);
      expect(r, sel).toContain("overflow: hidden");
      expect(r, sel).toContain("text-overflow: ellipsis");
    }
  });
  it("a count, a mark and a control at a row's end never wrap or shrink", () => {
    expect(paneRule(".pane-row[data-kind] .trail")).toMatch(CUT);
    expect(paneRule(".pane-row[data-kind] .trail")).toContain("flex: none");
    expect(paneRule(".pane-row[data-kind=\"proposal\"] .count")).toContain("flex: none");
    expect(paneRule(".pane-row[data-kind=\"proposal\"] .mark")).toContain("flex: none");
  });
  it("a quiet line and a sentence wrap, and a long unbroken string in them breaks anywhere", () => {
    expect(paneRule(".pane-hint")).toContain("overflow-wrap: anywhere");
    expect(paneRule(".pane-lead")).toContain("overflow-wrap: anywhere");
    expect(paneRule(".pane-row[data-kind] .sub")).toContain("overflow-wrap: anywhere");
  });
  it("a button is never wider than its row and never cut: its words wrap first (Eric, 11/21: buttons wide enough for their words)", () => {
    const r = paneRule(".btn");
    expect(r).toContain("max-width: 100%");
    expect(r).not.toMatch(/text-overflow:\s*ellipsis|white-space:\s*nowrap|overflow:\s*hidden/);
  });
});

// The phone's sheet starts with its header, and sections stand one step closer (Eric, 2026-11-21: "remove the top – white
// bar at top of the pane for the mobile panes. It's gobbling up unnecessary space. also reduce the spacing between sections").
describe("the sheet's top and the gap between sections", () => {
  it("has no grab bar and no strip for one: the header is the first thing in the sheet", () => {
    for (const sel of [".panel-grabber", ".panel-handle", ".pane-grab"]) {
      expect(css.includes(sel), sel).toBe(false);
      expect(panes.includes(sel), sel).toBe(false);
    }
  });
  it("puts 16 px (--space-4, one step under 24) between two sections, still more than 0 between two rows", () => {
    expect(css).toMatch(/--pane-gap: var\(--space-4\)/);   // the panes' measures are tokens of the page's one block
    expect(css).toMatch(/--space-4: 16px/);
    expect(css + panes).not.toMatch(/--pane-gap: var\(--space-6\)/);
  });
});

// On a phone the sheet floats (safe-bottom + gutter off the bottom) and --panel-inset-bottom is its height, so what stands
// on its top edge sits at inset + safe + gutter: touching (Eric, 2026-11-21: "on mobile, add a tiny gap between the top of
// the bottom pane modal and the home and location icons"). One control gap (--space-2, 8 px) goes into that one calc, and
// only while a sheet is up (--panel-up is 1 then, 0 with none): with no sheet the buttons sit at the foot, not lifted over an
// empty strip. The ruler rides with the buttons: Eric, 2026-11-21: "also move the ruler so it is flush with the bottom of those
// two buttons" (6c7d479), which the ruler's own strip (e0e5ad8) had undone; one variable, --map-stand, is the floor of all three.
describe("what stands on the sheet's top edge on a phone", () => {
  const stand = "calc(var(--panel-inset-bottom, 0px) + var(--safe-bottom) + var(--float-gutter) + var(--panel-up, 0) * var(--space-2))";
  it("defines one floor, the sheet's height plus the foot plus the control gap only while a sheet is up (Eric: the gap above the sheet)", () => {
    expect(rule("body[data-one-bar]")).toContain(`--map-stand: ${stand}`);
  });
  it("stands the map's buttons and the line on that floor (Eric: the gap above the sheet)", () => {
    expect(rule("body[data-one-bar] #map-cluster")).toContain("bottom: var(--map-stand)");
    expect(rule("body[data-one-bar] #map-line")).toContain("bottom: var(--map-stand)");
  });
  it("stands the ruler on the same floor, so its bottom is the buttons' bottom (Eric: flush with the bottom of those two buttons)", () => {
    const r = rule("body[data-one-bar] .scale");
    expect(r).toContain("bottom: var(--map-stand)");
    expect(r).toContain("left: calc(var(--safe-left) + var(--float-gutter))");
  });
  it("keeps the sheet on the foot, with no reserved strip under it, since nothing of the ruler's is under it now (the ruler is never covered)", () => {
    const phone = /body\[data-one-bar\] #rail\[data-panel\] \{ left: calc\(var\(--safe-left\)[^}]*\}/.exec(css)?.[0] ?? ""; // the phone's rule, not the desk's window
    expect(phone).toContain("bottom: calc(var(--safe-bottom) + var(--float-gutter))");
    expect(phone).not.toContain("--scale-strip");
  });
  it("lifts nothing over the sheet by the sheet's height any more: not the ruler, not the tip (the strip is gone from the phone)", () => {
    expect(rule("body[data-one-bar] .scale")).not.toContain("--sheet-height");
    expect(rule(".camera-tip")).not.toContain("--scale-strip");
    expect(css).not.toMatch(/#map-cluster \{[^}]*--scale-strip/);
  });
});

// x12-scale's request (e0e5ad8, Eric 11/21: the ruler is back with its own place bottom left, and the window never covers it):
// on a desk the window is above the ruler's strip, so the ruler stands in the corner under it, level with the cluster.
describe("the desk keeps the ruler's own place (x12-scale's request)", () => {
  it("stops the window above the ruler's strip, so the window never covers the ruler", () => {
    expect(rule("body[data-one-bar] #rail[data-panel]")).toMatch(/max-height: calc\(100% - var\(--windows-top, 64px\) - 2 \* var\(--float-gutter\) - var\(--scale-strip\)\)/);
  });
  it("leaves the ruler and the cluster on the same foot (the gutter), so their bottoms are equal", () => {
    expect(rule(".scale")).toContain("bottom: var(--float-gutter)");
    expect(rule("body[data-one-bar] #map-cluster")).toContain("bottom: var(--float-gutter)");
  });
});

// Outside the panes' rows, which cut a long name with "..." as Eric asked, a line of words wraps before it is ever cut (Eric,
// 2026-11-21: notices "should wrap", "I see ... a truncated message"): the names in Add's list (a family's name was cut at
// 1280 px: "Sitting and gathe…") and the words of the voice line under the bar.
describe("words outside the panes' rows wrap, never cut", () => {
  const page = readFileSync(new URL("./90-style-the-page.css", import.meta.url), "utf8");
  const voice = readFileSync(new URL("../65-speak-to-the-map/45-style-the-microphone.css", import.meta.url), "utf8");
  const ruleIn = (css: string, sel: string): string => [...css.matchAll(/^(\s*)([^{}\n]+?) \{([^}]*)\}/gm)].filter((m) => m[2]?.trim() === sel).map((m) => m[3] ?? "").join(" ");
  it("a name in Add's list", () => {
    const r = ruleIn(page, "#preset-list .row .name");
    expect(r).not.toMatch(/text-overflow:\s*ellipsis|white-space:\s*nowrap/);
    expect(r).toContain("white-space: normal");
    expect(r).toContain("overflow-wrap: anywhere");
  });
  it("the voice line's words", () => {
    const r = ruleIn(voice, ".voice-words");
    expect(r).not.toMatch(/text-overflow:\s*ellipsis|white-space:\s*nowrap/);
    expect(r).toContain("white-space: normal");
  });
});

// The one button's states, as the review of 11/22 found them broken by specificity: a pressed button keeps its fill under the
// pointer, a hidden X stays hidden, the location button is pressed like any other square, and a finger has 44 px to hit.
describe("the one button's states", () => {
  const page = readFileSync(new URL("./90-style-the-page.css", import.meta.url), "utf8");
  const all = page + "\n" + panes;
  const ON = ':not(.active, [aria-pressed="true"], [aria-expanded="true"])';
  it("hover never replaces a pressed or open button's fill (its icon is in the paper colour)", () => {
    for (const m of all.matchAll(/^([^{}\n]*:hover[^{}\n]*)\{[^}]*background: var\(--hover-bg\)/gm)) {
      const sel = m[1]!;
      if (/\.(btn|icon-btn)\b|\.one-bar\b[^{]*(\.tool|#layers-button)/.test(sel)) expect(sel, sel).toContain(ON);
    }
  });
  it("the voice line's X keeps the hidden its script gives it", () => {
    expect(panes).toMatch(/\.voice-cancel:not\(\[hidden\]\) \{ display: inline-grid;/);
  });
  it("the location button wears the accent only on Riverside's page", () => {
    expect(page).not.toMatch(/^#locate\[aria-pressed="true"\]/m);
    expect(page).toMatch(/^body:not\(\[data-one-bar\]\) #locate\[aria-pressed="true"\]/m);
  });
  it("a finger has 44 px to press on every button, whatever the bar's square", () => {
    expect(panes).toMatch(/@media \(pointer: coarse\) \{\n  body\[data-one-bar\] :is\(\.btn, \.icon-btn, \.map-button, \.textbtn\) \{ position: relative; --press-reach: [^;]+; \}\n  body\[data-one-bar\] :is\(\.btn, \.icon-btn, \.map-button, \.textbtn\)::before \{ content: ""; position: absolute; inset: /);
    expect(panes).toContain("--press-reach: min(0px, calc((var(--bar-square) - 44px) / 2))");
  });
  it("the press area never reaches past the screen's edge: sideways it stops at the float gutter (4 px on a 320 or 360 px phone), so the page does not scroll sideways", () => {
    // inset is "top/bottom left/right": up and down the full reach, sideways no more than the gutter an edge button stands in
    expect(panes).toContain('::before { content: ""; position: absolute; inset: var(--press-reach) max(calc(-1 * var(--float-gutter)), var(--press-reach)); }');
  });
  it("the pop-up's buttons read the bar's square from the root, with no number of their own", () => {
    expect(page).not.toMatch(/\.sure-backdrop \{[^}]*--bar-square:/);
  });
});
