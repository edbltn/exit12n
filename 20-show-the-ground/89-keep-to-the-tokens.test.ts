// The three stylesheets keep to the tokens (Eric, 2026-11-21: "clean the styling / make things consistent"): a font
// size, a weight, a colour, a corner or a shadow that is not one of the named values fails here, with its line.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BUTTON_TOKEN, faultLine, INK_TOKENS, RADIUS_TOKEN, tokenFaults, tokensOf, TYPE_TOKENS, WEIGHT_TOKENS } from "./89-keep-to-the-tokens";

const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), "utf8");
const SHEETS = {
  "20-show-the-ground/90-style-the-page.css": read("./90-style-the-page.css"),
  "20-show-the-ground/79-style-the-panes.css": read("./79-style-the-panes.css"),
  "65-speak-to-the-map/45-style-the-microphone.css": read("../65-speak-to-the-map/45-style-the-microphone.css"),
};
const page = SHEETS["20-show-the-ground/90-style-the-page.css"];

describe("the checker", () => {
  const faultsOf = (css: string) => tokenFaults(css, "a.css").map((f) => `${f.prop}: ${f.value}`);
  it("passes what is written in tokens", () => {
    expect(faultsOf(`.a { font-size: var(--type-body); font-weight: var(--weight-strong); color: var(--ink); border: 1px solid var(--plate-line); border-radius: var(--pane-radius); box-shadow: none; }`)).toEqual([]);
    expect(faultsOf(`.a { font: var(--weight-body) var(--type-body)/1.4 var(--font-main); } .b { font: inherit; font-size: 0; border-radius: var(--pane-radius) 0 0 var(--pane-radius); }`)).toEqual([]);
    expect(faultsOf(`@media (pointer: coarse) { input { font-size: max(16px, 1em) !important; } }`)).toEqual([]);
  });
  it("fails a size, a weight, a typeface, a colour, a corner and a shadow of its own", () => {
    expect(faultsOf(`.a { font-size: 13px; }`)).toEqual(["font-size: 13px"]);
    expect(faultsOf(`.a { font-weight: 700; }`)).toEqual(["font-weight: 700"]);
    expect(faultsOf(`.a { font: 12px/1.4 system-ui, sans-serif; }`)).toEqual(["font: 12px/1.4 system-ui, sans-serif"]);
    expect(faultsOf(`.a { color: #111; }`)).toEqual(["color: #111"]);
    expect(faultsOf(`.a { background: rgba(255, 255, 255, .9); }`)).toEqual(["background: rgba(255, 255, 255, .9)"]);
    expect(faultsOf(`.a { border: 1px solid white; }`)).toEqual(["border: 1px solid white"]);
    expect(faultsOf(`.a { border-radius: 2px; }`)).toEqual(["border-radius: 2px"]);
    expect(faultsOf(`.a { border-radius: 50%; }`)).toEqual(["border-radius: 50%"]);
    expect(faultsOf(`.a { box-shadow: 0 1px 2px var(--ink); }`)).toEqual(["box-shadow: 0 1px 2px var(--ink)"]);
    expect(faultsOf(`.a { text-shadow: 0 0 3px var(--paper); }`)).toEqual(["text-shadow: 0 0 3px var(--paper)"]);
    // Eric, 11/22: the voice subtitles are the one named exception: letters on the map with a light shadow, no box
    expect(faultsOf(`.voice-subtitles { text-shadow: 0 1px 2px var(--subtitle-shadow), 0 0 6px var(--subtitle-shadow); }`)).toEqual([]);
    expect(faultsOf(`.a { opacity: .55; }`)).toEqual(["opacity: .55"]);
    expect(faultsOf(`.a { --type-body: 14px; }`)).toEqual(["--type-body: 14px"]);
  });
  it("lets the token block, and only it, write numbers and colours; a map mark may be round", () => {
    expect(faultsOf(`:root { --type-body: 15px; --ink: #d4d4d4; --plate-line: color-mix(in srgb, var(--ink) 26%, transparent); }`)).toEqual([]);
    expect(faultsOf(`.pane { --ink-quiet: color-mix(in srgb, var(--ink) 80%, transparent); }`)).toEqual(["--ink-quiet: color-mix(in srgb, var(--ink) 80%, transparent)"]);
    expect(faultsOf(`.handle { border-radius: 50%; } @keyframes a { from { opacity: .6; } }`)).toEqual([]);
  });
});

/** While the views are brought to the tokens one by one, each stylesheet may hold no more faults than it has left:
 *  the number only goes down, and the last view takes it to none (then this is `toEqual([])`). */
const STILL = { "20-show-the-ground/90-style-the-page.css": 0, "20-show-the-ground/79-style-the-panes.css": 0, "65-speak-to-the-map/45-style-the-microphone.css": 0 } as Record<string, number>;
const MIGRATING = Object.values(STILL).some((n) => n > 0);

describe("the stylesheets keep to the tokens", () => {
  for (const [file, css] of Object.entries(SHEETS)) {
    it(file, () => {
      const faults = tokenFaults(css, file).map(faultLine);
      if (STILL[file]) expect(faults.length, `${file} has more faults than it had:\n${faults.join("\n")}`).toBeLessThanOrEqual(STILL[file]!);
      else expect(faults).toEqual([]);
    });
  }
});

describe("the tokens, in one block at the top of the page's stylesheet", () => {
  const root = tokensOf(page, ":root");
  it("four type sizes of one typeface, and two weights", () => {
    expect(TYPE_TOKENS.map((t) => root[t])).toEqual(["22px", "18px", "15px", "11px"]);
    expect(WEIGHT_TOKENS.map((t) => root[t])).toEqual(["400", "600"]);
    expect(root["--font-main"]).toContain("Red Hat Mono");
  });
  it.skipIf(MIGRATING)("and no other size or weight by any name", () => {
    expect(Object.keys(root).filter((k) => /^--(type|font|weight)-/.test(k)).sort()).toEqual(["--font-main", ...TYPE_TOKENS, ...WEIGHT_TOKENS].sort());
  });
  it("a finger's type is one step down, in the same four names (Eric, 11/21: make the fonts smaller)", () => {
    const finger = tokensOf(page, ":root", "(pointer: coarse)");
    expect(finger["--type-title"]).toBe("16px");
    expect(finger["--type-quiet"]).toBe("12px");
    expect(finger["--type-body"]).toBeUndefined();
    expect(finger["--type-display"]).toBeUndefined();
  });
  it("black, white and greys, and one accent", () => {
    for (const t of INK_TOKENS) expect(root[t], t).toBeTruthy();
    expect(root["--accent"]).toBe("#E0A23A");
    expect([root["--vote-for"], root["--vote-against"]]).toEqual(["var(--accent)", "var(--ink-strong)"]);   // + is the primary action, − is plain
  });
  it.skipIf(MIGRATING)("and no second accent: the vote's cyan and red, and the alert's own amber, are gone from the root", () => {
    for (const gone of ["--color-start", "--color-end", "--color-start-wash", "--color-end-wash", "--notice-alert"]) expect(root[gone], gone).toBeUndefined();
  });
  it.skipIf(MIGRATING)("one border colour and a plate with no shadow: the second hairline, the sheen and the shadow are gone", () => {
    for (const gone of ["--hairline", "--plate-shadow", "--plate-sheen", "--bar-radius", "--hover-bg-strong", "--selection"]) expect(root[gone], gone).toBeUndefined();
  });
  it("one radius, one border colour, one plate, the bar's square, one icon box and stroke", () => {
    expect(root[RADIUS_TOKEN]).toBe("0"); // Eric, 11/22: "buttons must be square, not rounded"
    expect(root["--plate-line"]).toBeTruthy();
    expect(root["--plate-bg"]).toBeTruthy();
    expect(root[BUTTON_TOKEN]).toBe("32px");
    expect(root["--bar-icon"]).toBe("18px");
    expect(root["--icon-stroke"]).toBe("1.5px");
  });
  it("is the only place a type token is set (the panes and the microphone read them)", () => {
    for (const [file, css] of Object.entries(SHEETS)) {
      if (file.endsWith("90-style-the-page.css")) continue;
      expect(css, file).not.toMatch(/--type-(display|title|body|quiet)\s*:/);
    }
  });
});
