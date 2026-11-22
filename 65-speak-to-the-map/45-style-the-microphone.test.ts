import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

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
      expect(d["text-shadow"]).toBe("none");
      expect(d["background"]).toBe("var(--paper)");
    });
  }
  it("no rule of the voice chrome casts a shadow from its letters", () => {
    expect(rules.filter((r) => /text-shadow:\s*(?!\s|none)/.test(r.body))).toEqual([]);
  });
  it("the subtitles are not set larger than the panes' small size by any later rule", () => {
    for (const r of rules.filter((r) => r.selectors.includes(".voice-subtitles"))) expect(r.body).not.toMatch(/font-size:\s*\d+px/);
  });
});
