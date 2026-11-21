// A proposal's view has three type sizes and a figure (Eric, 2026-11-21: "the proposal modal has too many font sizes"):
// the title, the body (rows, sentences, buttons, fields), the quiet small text (labels, meta, units), and the vote's count
// as the system's one display figure. There is no DOM here, so this renders the view's markup, takes every class, id and
// tag in it, and lists each CSS rule whose last compound those would match: every font-size they resolve to must be one of
// the system's tokens (or the phone's 16 px for what is typed, which keeps iOS from zooming), never a pixel size of its own.
import { readFileSync } from "node:fs";
import postcss from "postcss";
import { describe, expect, it } from "vitest";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";
import { proposalCardHtml } from "./60-show-the-drawing-chrome";

const read = (rel: string): string => readFileSync(new URL(`../20-show-the-ground/${rel}`, import.meta.url), "utf8");
const css = read("90-style-the-page.css") + "\n" + read("79-style-the-panes.css");

const vote = (voterId: string, dir: 1 | -1, name?: string) => ({ voterId, dir, ...(name ? { name } : {}) });
const court: Submission = { id: "c1", kind: "point", typeId: "tennis-court", widthM: 11, lengthM: 24, shape: "square", color: "#447eaf", coords: [[0, 0, 0]],
  authorId: "me", authorName: "Shepherd", note: "Lit until ten.", votes: [vote("me", 1, "Shepherd"), vote("a", 1, "Ada"), vote("b", -1)], createdAt: 1 };
const lane: Submission = { ...court, id: "l1", kind: "line", typeId: "add-bike-lane", widthM: 2.3, shape: undefined, coords: [[0, 0, 0], [40, 0, 0]] };
const mine = { mine: true, editable: true, shapeable: true, myVote: 1 as const, provisional: false, unsaved: false };
const theirs = { ...mine, mine: false, editable: false, myVote: 0 as const };
const nav = { steps: true, share: true, detailsOpen: true };
const icon = () => "";
const markup = [proposalCardHtml(court, mine, icon, nav, "pane"), proposalCardHtml(court, theirs, icon, nav, "pane"), proposalCardHtml(lane, mine, icon, nav, "pane"),
  proposalCardHtml(court, { ...mine, typesShown: true } as never, icon, nav, "pane")].join("\n");

const legacy = [proposalCardHtml(court, mine, icon, nav, "card"), proposalCardHtml(lane, theirs, icon, nav, "card")].join("\n");
const present = { cls: new Set<string>(), id: new Set<string>(), tag: new Set<string>() };
for (const m of markup.matchAll(/<([a-z][a-z0-9]*)([^>]*)>/g)) {
  present.tag.add(m[1]!);
  for (const c of /class="([^"]*)"/.exec(m[2]!)?.[1]?.split(/\s+/) ?? []) if (c) present.cls.add(c);
  const i = /\bid="([^"]*)"/.exec(m[2]!)?.[1]; if (i) present.id.add(i);
}
const classesIn = (html: string): Set<string> => new Set([...html.matchAll(/class="([^"]*)"/g)].flatMap((m) => m[1]!.split(/\s+/)).filter(Boolean));
/** What only the plate of before (a card outside the panel, Riverside's) draws: its rules do not reach the pane's view. */
const legacyOnly = new Set([...classesIn(legacy)].filter((c) => !present.cls.has(c)));
/** The containers the markup is mounted in, which it does not draw itself. */
const MOUNT = { cls: new Set(["card", "pane", "panel-body"]), id: new Set(["rail", "draw-card", "panel-proposal"]) };
/** A rule that names a card-details tally: in the pane the tally is the vote's own, outside Details, so it never matches. */
const NEVER_MATCHES = new Set(["#draw-card .card-details .tally"]);
/** Whether a selector's last compound (the element it styles) could be one of the view's elements. */
function couldStyle(selector: string): boolean {
  const flat = selector.replace(/:(is|where|not|has)\([^)]*\)/g, "").replace(/\[[^\]]*\]/g, "").replace(/::?[a-z-]+(\([^)]*\))?/g, "");
  if (NEVER_MATCHES.has(selector.trim())) return false;
  const everyClass = [...flat.matchAll(/\.([\w-]+)/g)].map((m) => m[1]!), everyId = [...flat.matchAll(/#([\w-]+)/g)].map((m) => m[1]!);
  if (everyClass.some((c) => !present.cls.has(c) && !MOUNT.cls.has(c)) || everyId.some((i) => !present.id.has(i) && !MOUNT.id.has(i)) || everyClass.some((c) => legacyOnly.has(c))) return false;
  const last = flat.trim().split(/\s*[>+~ ]\s*/).pop() ?? "";
  const classes = [...last.matchAll(/\.([\w-]+)/g)].map((m) => m[1]!), ids = [...last.matchAll(/#([\w-]+)/g)].map((m) => m[1]!);
  const tag = /^[a-z][a-z0-9]*/.exec(last)?.[0];
  if (!classes.length && !ids.length && !tag) return false;
  return classes.every((c) => present.cls.has(c)) && ids.every((i) => present.id.has(i)) && (!tag || present.tag.has(tag)) && (classes.length + ids.length > 0 || tag === "button" || tag === "input" || tag === "textarea");
}

const ALLOWED_SIZES = [/^var\(--type-(display|title|body|quiet)\)$/, /^inherit$/, /^max\(16px, 1em\)( !important)?$/];
const ALLOWED_WEIGHTS = [/^var\(--weight-(body|strong)\)$/, /^(400|600|inherit)$/];
const found: { selector: string; prop: string; value: string }[] = [];
postcss.parse(css).walkRules((rule) => {
  const picks = rule.selectors.filter(couldStyle);
  if (!picks.length) return;
  rule.walkDecls(/^(font-size|font-weight|font)$/, (d) => {
    if (d.prop === "font" && /^inherit$/.test(d.value)) return;
    const prop = d.prop === "font" ? "font-size" : d.prop;
    const value = d.prop === "font" ? (/(var\(--type-\w+\)|\d+px)\/?/.exec(d.value)?.[1] ?? d.value) : d.value;
    for (const selector of picks) found.push({ selector, prop, value });
  });
});

describe("a proposal's view keeps to the system's type", () => {
  it("finds the view's own rules (the title, the count, the quiet lines) so the check below is not empty", () => {
    const sizes = new Set(found.filter((f) => f.prop === "font-size").map((f) => f.value));
    expect(sizes).toContain("var(--type-display)");
    expect(sizes).toContain("var(--type-quiet)");
  });
  it("gives every element only the title, body, quiet or display token, or the phone's typed 16 px", () => {
    const stray = found.filter((f) => f.prop === "font-size" && !ALLOWED_SIZES.some((re) => re.test(f.value)));
    expect(stray.map((f) => `${f.selector} { font-size: ${f.value} }`)).toEqual([]);
  });
  it("uses two weights, 400 and 600", () => {
    const stray = found.filter((f) => f.prop === "font-weight" && !ALLOWED_WEIGHTS.some((re) => re.test(f.value)));
    expect(stray.map((f) => `${f.selector} { font-weight: ${f.value} }`)).toEqual([]);
  });
});
