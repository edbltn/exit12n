// Keep the stylesheets to the tokens (Eric, 2026-11-21: "clean the styling / make things consistent"). The look is a
// handful of named values, all in one block at the top of 90-style-the-page.css: four type sizes and two weights of
// one typeface, black, white and greys with one accent, one border, one radius, one plate, the bar's square for every
// button, one icon box and stroke. This file says what a stylesheet may write outside that block, and lists what does
// not keep to it, so the next change cannot drift: its test reads the three stylesheets and expects the list empty.
// Pure: CSS text in, faults out. It is not part of the page.
import postcss, { type AtRule, type Declaration, type Rule } from "postcss";

/** The four type sizes, by name: the vote's count; a view's title; rows, sentences, buttons and fields; labels and units. */
export const TYPE_TOKENS = ["--type-display", "--type-title", "--type-body", "--type-quiet"] as const;
/** The two weights. */
export const WEIGHT_TOKENS = ["--weight-body", "--weight-strong"] as const;
/** The inks and the surfaces: black, white and greys, and the one accent. */
export const INK_TOKENS = ["--paper", "--ink", "--ink-strong", "--ink-quiet", "--accent"] as const;
/** The one radius, on every control. A plate has square corners (0); a map mark may be round (50%, `ROUND_MARKS`). */
export const RADIUS_TOKEN = "--pane-radius";
/** The one size of every button: the bar's square (71 sets it from the screen's width; a worded button is that high). */
export const BUTTON_TOKEN = "--bar-square";

/** Where the tokens are set: the root, a finger's and a narrow screen's values of the same names, and the older, denser
 *  values Riverside's own chrome keeps. Only these rules may write a colour or a size as a number. */
export const TOKEN_RULES = [":root", "body:not([data-one-bar])"] as const;

/** Marks on the map that are round because of what they are (a grip to drag, a node of a path, the ring where I stand,
 *  a slider's thumb): the one radius is for controls, and these are not boxes. */
export const ROUND_MARKS = [/\.handle\b/, /\.waypoint-node\b/, /\.node-dot\b/, /\.you-are-here\b/, /::-(webkit-slider|moz-range)-thumb/, /#select-box\b/] as const;
/** Marks on the map whose glyph is drawn at its own size (a grip is not text): the kite's diamond and a grip's arrow. */
export const MARK_GLYPHS = [/\.kite-glyph\b/, /\.handle\b/] as const;
/** What is drawn over the map itself and has to read on any ground: the scale's halo and the kite's outline, both from
 *  a token. Everything else has no shadow. */
export const MAP_HALOS = [/^\.scale$/, /\.kite-glyph\b/, /\.kite-stem\b/, /\.first-hint\b/,
  /\.voice-subtitles\b/] as const;   // Eric, 2026-11-22: "no black background; letters directly on the map with a light drop shadow"

const COLOUR_PROPS = /^(color|background|background-color|background-image|border|border-(top|right|bottom|left)|border-(top|right|bottom|left)?-?color|outline|outline-color|fill|stroke|accent-color|caret-color|text-decoration|text-decoration-color|box-shadow|text-shadow|filter|-webkit-text-fill-color)$/;
const COLOUR_LITERAL = /#[0-9a-fA-F]{3,8}\b|\b(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix|color)\(/;
const COLOUR_NAMES = /(^|[\s,(])(white|black|red|green|blue|yellow|orange|purple|pink|cyan|magenta|gray|grey|silver|gold|brown)(?=$|[\s,)])/i;
const TYPE_VALUE = new RegExp(`^var\\((${TYPE_TOKENS.join("|")})\\)$`);
const WEIGHT_VALUE = new RegExp(`^var\\((${WEIGHT_TOKENS.join("|")})\\)$`);
const FONT_VALUE = new RegExp(`^var\\((${WEIGHT_TOKENS.join("|")})\\) var\\((${TYPE_TOKENS.join("|")})\\)(/[\\d.]+)? var\\(--font-main\\)$`);
/** What is typed on a finger's device is never under 16 px, or Safari zooms into the field. */
const TYPED_ON_A_FINGER = "max(16px, 1em)";

export interface TokenFault { file: string; line: number; selector: string; prop: string; value: string; why: string }

const selectorOf = (d: Declaration): string => {
  const parent = d.parent as Rule | AtRule | undefined;
  return parent && parent.type === "rule" ? (parent as Rule).selector.replace(/\s+/g, " ") : parent && parent.type === "atrule" ? `@${(parent as AtRule).name} ${(parent as AtRule).params}` : "";
};
const isTokenRule = (selector: string): boolean => selector.split(",").map((s) => s.trim()).every((s) => (TOKEN_RULES as readonly string[]).includes(s));
const any = (list: readonly RegExp[], selector: string): boolean => list.some((re) => re.test(selector));

/** What in a stylesheet does not keep to the tokens. None: []. */
export function tokenFaults(css: string, file: string): TokenFault[] {
  const faults: TokenFault[] = [];
  const root = postcss.parse(css, { from: file });
  root.walkDecls((d) => {
    const selector = selectorOf(d), prop = d.prop.toLowerCase(), value = d.value.trim();
    const inKeyframes = (d.parent?.parent as AtRule | undefined)?.type === "atrule" && /keyframes$/.test((d.parent!.parent as AtRule).name);
    const fault = (why: string) => faults.push({ file, line: d.source?.start?.line ?? 0, selector, prop, value, why });
    if (isTokenRule(selector) && prop.startsWith("--")) return;   // the tokens themselves: the one place numbers and colours are written
    // a size, a weight or a colour is named in the token block and nowhere else
    if (/^--(type|weight|font)-/.test(prop)) fault("a type token is set in the token block (the top of 90-style-the-page.css), nowhere else");
    if (prop === "font-size") {
      if (!(TYPE_VALUE.test(value) || value === "inherit" || value === "0" || value === TYPED_ON_A_FINGER || any(MARK_GLYPHS, selector))) fault("a font size is one of the four type tokens");
    } else if (prop === "font") {
      if (!(value === "inherit" || FONT_VALUE.test(value))) fault("font is written as weight token, type token, line height, var(--font-main), or inherit");
    } else if (prop === "font-weight") {
      if (!(WEIGHT_VALUE.test(value) || value === "inherit")) fault("a weight is var(--weight-body) or var(--weight-strong)");
    } else if (prop === "font-family") {
      if (!(value === "var(--font-main)" || value === "inherit")) fault("one typeface: var(--font-main)");
    }
    if (COLOUR_PROPS.test(prop) || prop.startsWith("--")) {
      if (COLOUR_LITERAL.test(value)) fault("a colour is a token (black, white, greys, the one accent), never a number here");
      else if (COLOUR_PROPS.test(prop) && COLOUR_NAMES.test(value)) fault("a colour is a token, never a named colour");
    }
    if (/^border(-(top|bottom)-(left|right))?-radius$/.test(prop)) {
      for (const part of value.split(/\s+/)) {
        if (part === `var(${RADIUS_TOKEN})` || part === "0") continue;
        if (part === "50%" && any(ROUND_MARKS, selector)) continue;
        fault(`a corner is var(${RADIUS_TOKEN}), or 0 on a plate`);
        break;
      }
    }
    if (prop === "box-shadow" && value !== "none") fault("no shadows: a plate is its background, its blur and its line");
    if (prop === "text-shadow" && value !== "none" && !any(MAP_HALOS, selector)) fault("no shadows on text (but the marks on the map that must read on any ground)");
    if (prop === "filter" && /drop-shadow/.test(value) && !any(MAP_HALOS, selector)) fault("no shadows (but the scale's halo over the map)");
    if (prop === "opacity" && !inKeyframes && !/^(0|1|var\(--dim\))$/.test(value)) fault("a quieter text is an ink (--ink, --ink-quiet); what cannot be pressed is var(--dim)");
  });
  return faults;
}

/** A fault as one line: where, what, why. */
export const faultLine = (f: TokenFault): string => `${f.file}:${f.line} ${f.selector} { ${f.prop}: ${f.value} } ${f.why}`;

/** The values of the tokens a rule sets, by name (the last one wins, as in the cascade). */
export function tokensOf(css: string, selector: string, media: string | null = null): Record<string, string> {
  const out: Record<string, string> = {};
  postcss.parse(css).walkRules((r) => {
    const at = r.parent?.type === "atrule" ? `${(r.parent as AtRule).name} ${(r.parent as AtRule).params}` : null;
    if (r.selector.replace(/\s+/g, " ") !== selector || at !== (media ? `media ${media}` : null)) return;
    r.walkDecls((d) => { if (d.prop.startsWith("--")) out[d.prop] = d.value.trim(); });
  });
  return out;
}
