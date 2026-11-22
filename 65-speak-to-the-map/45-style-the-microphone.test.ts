import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Eric, 11/22: "no black background; letters float directly on the map with a light drop shadow for legibility; no box".
// The subtitles (the said line and the answer) and the stage's note keep the panes' small italic size, with no background
// at all and two soft dark layers under the light letters, so they read over lawn and concrete as over trees and asphalt.
// Eric, 11/21: "in voice input mode, make the font smaller and italicized, and not have drop shadow like that". The
// words heard and the notes under them take the panes' small size, italic, with no shadow, and stay readable over the
// map on the page's own plain background, as the voice line's is.
const css = readFileSync(new URL("./45-style-the-microphone.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selectors: m[1]!.split(",").map((s) => s.trim()), body: m[2]! }));
const declarations = (selector: string): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const r of rules.filter((r) => r.selectors.includes(selector))) for (const d of r.body.split(";")) { const i = d.indexOf(":"); if (i > 0) out[d.slice(0, i).trim()] = d.slice(i + 1).trim(); }
  return out;
};

describe("the words of voice mode", () => {
  for (const selector of [".voice-subtitles", ".voice-stage .voice-note"]) {
    it(`${selector}: the panes' small size, italic, no shadow, on the page's plain background`, () => {
      const d = declarations(selector);
      expect(d["font-size"]).toBe("var(--type-body)");   // the page's one body size (15): a token, as every size is
      expect(d["font-style"]).toBe("italic");
      expect(d["background"]).toBe("none");
      expect(d["backdrop-filter"]).toBe("none");
      expect(d["box-shadow"] ?? "none").toBe("none");
      expect(d["border"] ?? "0").toMatch(/^(0|none)$/);
      const layers = d["text-shadow"]!.split(/,(?![^(]*\))/).map((l) => l.trim());   // two soft layers, dark under light text
      expect(layers).toHaveLength(2);
      for (const l of layers) expect(l).toMatch(/^0 (0|\d+px) \d+px var\(--subtitle-shadow\)$/);
    });
  }
  it("the shadow is one named colour, dark, and only the subtitles and their note cast one", () => {
    expect(declarations(":root")["--subtitle-shadow"]).toMatch(/color-mix\(in srgb, var\(--map-ink\) \d+%, transparent\)/);
    expect(rules.filter((r) => /text-shadow:\s*(?!\s|none)/.test(r.body)).flatMap((r) => r.selectors).sort()).toEqual([".voice-stage .voice-note", ".voice-subtitles"]);
  });
  it("the subtitles are not set larger than the panes' small size by any later rule", () => {
    for (const r of rules.filter((r) => r.selectors.includes(".voice-subtitles"))) expect(r.body).not.toMatch(/font-size:\s*\d+px/);
  });
});
