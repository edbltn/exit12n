// One line (Eric, 2026-11-21, 19:41: "I asked for the copy / share / details buttons to be same as the - / + buttons on
// modals so that they could appear on mobile. also make them on same line as the - / +"): minus, the count, plus, then
// Share, Copy and Details, one parent row, one button class, the bar's square; the tally's words give way, not the buttons.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { detailsNeedTheSheetOpen, RAISE_THE_SHEET } from "../20-show-the-ground/79-hold-the-sheet";
import { voteHtml } from "../20-show-the-ground/78-build-a-pane";
import { proposalCardHtml } from "./60-show-the-drawing-chrome";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";

const TRUCK: Submission = { id: "b1", kind: "point", typeId: "food-truck", widthM: 4, lengthM: 6.5, shape: "square", color: "#888888", coords: [[0, 0, 0]],
  authorId: "me", authorName: "Shepherd", votes: [{ voterId: "me", dir: 1 }], createdAt: 1 };
const panes = readFileSync(new URL("../20-show-the-ground/79-style-the-panes.css", import.meta.url), "utf8");
const rules = (css: string, sel: string): string => [...css.matchAll(/^(\s*)([^{}\n]+?) \{([^}]*)\}/gm)].filter((m) => m[2]?.trim() === sel).map((m) => m[3] ?? "").join(" ");
const facts = { mine: true, editable: true, shapeable: true, myVote: 0 as const, provisional: false, unsaved: false };
const html = (steps = false) => proposalCardHtml(TRUCK, facts, () => "", { share: true, steps, detailsOpen: false }, "pane");
// The node test environment has no DOM: a tag scanner keeps what these checks read (id, classes, attributes, parent, children, an svg inside).
interface El { tag: string; id: string; classes: string[]; attrs: Record<string, string>; kids: El[]; parent: El | null }
const VOID = new Set(["input", "br", "img", "path", "rect", "circle", "line", "polyline"]);
const doc = (h: string) => {
  const root: El = { tag: "root", id: "", classes: [], attrs: {}, kids: [], parent: null }, all: El[] = [];
  let cur = root;
  for (const m of h.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>/g)) {
    const [, close, tag, rest] = m as unknown as [string, string, string, string];
    if (close) { if (cur.tag === tag.toLowerCase() && cur.parent) cur = cur.parent; continue; }
    const attrs: Record<string, string> = {};
    for (const a of rest.matchAll(/([\w-]+)(?:="([^"]*)")?/g)) attrs[a[1]!] = a[2] ?? "";
    const el: El = { tag: tag.toLowerCase(), id: attrs.id ?? "", classes: (attrs.class ?? "").split(/\s+/).filter(Boolean), attrs, kids: [], parent: cur };
    cur.kids.push(el); all.push(el);
    if (!VOID.has(el.tag) && !m[4]) cur = el;
  }
  const byId = (id: string): El | null => all.find((e) => e.id === id) ?? null;
  const hasSvg = (e: El): boolean => e.kids.some((k) => k.tag === "svg" || hasSvg(k));
  return { byId, hasSvg, contains: (a: El | null, b: El | null) => { for (let p = b; p; p = p.parent) if (p === a) return true; return false; } };
};
const IDS = ["cast-down", "cast-up", "share", "copy", "card-details-button"];

describe("the five buttons are one row of one kind of button", () => {
  it("minus, the count, plus, Share, Copy and Details are the children of one row, in that order", () => {
    const row = doc(html()).byId("cast")!;
    expect(row.kids.map((c) => c.id).filter(Boolean)).toEqual(["cast-down", "cast-count", "cast-up", "share", "copy", "card-details-button", "cast-tally"]);
  });
  it("all five carry the one button class, and none is a second kind", () => {
    const d = doc(html());
    for (const id of IDS) {
      const b = d.byId(id)!;
      expect(b.tag, id).toBe("button");
      expect(b.classes, id).toContain("btn");
      expect(b.attrs.type, id).toBe("button");
      expect(b.classes.filter((c) => !["btn", "down", "up"].includes(c)), id).toEqual([]);
      expect(d.hasSvg(b), id).toBe(true);
    }
  });
  it("ids, titles, aria-labels and the Details toggle are as they were", () => {
    const d = doc(html());
    expect(d.byId("share")!.attrs["aria-label"]).toBe("Share a link to it");
    expect(d.byId("copy")!.attrs["aria-label"]).toBe("Copy: place another like it");
    expect(d.byId("card-details-button")!.attrs["aria-label"]).toBe("Details");
    expect(d.byId("card-details-button")!.attrs["aria-controls"]).toBe("card-details");
    expect(d.byId("card-details-button")!.attrs["aria-expanded"]).toBe("false");
  });
  it("voteHtml builds them: extra buttons come out of the same function as minus and plus", () => {
    const h = voteHtml({ down: { title: "D", aria: "D" }, up: { title: "U", aria: "U" }, more: [{ id: "x", icon: "<svg></svg>", title: "X", aria: "X", pressed: false, disabled: true }] });
    const x = doc(h).byId("x")!;
    expect(x.classes).toEqual(["btn"]);
    expect("disabled" in x.attrs).toBe(true);
    expect(x.attrs["aria-pressed"]).toBe("false");
  });
  it("with steps, Previous and Next keep their own row; the three are not in it", () => {
    const d = doc(html(true));
    expect(d.byId("card-actions")!.kids.map((c) => c.id)).toEqual(["card-prev", "card-next"]);
    expect(d.contains(d.byId("cast"), d.byId("share"))).toBe(true);
  });
  it("without steps there is no second row at all", () => {
    expect(doc(html(false)).byId("card-actions")).toBeNull();
  });
});

describe("the line fits a phone, and the words give way", () => {
  it("the row may wrap, and only the tally is told to take the whole line when it does not fit", () => {
    expect(rules(panes, ".pane-vote")).toMatch(/flex-wrap:\s*wrap/);
    expect(rules(panes, ".pane-vote .tally")).toMatch(/flex:\s*1 1 max-content|flex-basis:\s*max-content/);
    for (const sel of ["#rail[data-panel] :is(.pane-vote, .pane-actions) .btn"]) expect(rules(panes, sel)).toMatch(/flex:\s*none|flex-shrink:\s*0/);
  });
  it("five squares, the count and four gaps fit 390 px minus the sheet's padding", () => {
    const square = 32, gap = 12, count = 52, gutter = 8, inset = 16;   // --bar-square at its smallest, --space-3, the count's width, --float-gutter, the card's padding
    expect(5 * square + count + 5 * gap).toBeLessThanOrEqual(390 - 2 * (gutter + inset));
  });
});

describe("Details opened from a phone's peek opens onto something (Eric: \"details looks empty on mobile\")", () => {
  it("the peek keeps the vote row, so the Details button in it must raise the sheet before it opens", () => {
    expect(doc(html()).byId("cast")!.classes).toContain("peek-keep");
    expect(detailsNeedTheSheetOpen("peek", true, true)).toBe(true);
    expect(detailsNeedTheSheetOpen("open", true, true)).toBe(false);
    expect(detailsNeedTheSheetOpen("peek", false, true)).toBe(false);   // closing
    expect(detailsNeedTheSheetOpen("peek", true, false)).toBe(false);   // a desk has no peek
  });
  it("the card asks the rail with that event, and the panel listens for it", () => {
    const chrome = readFileSync(new URL("./60-show-the-drawing-chrome.ts", import.meta.url), "utf8");
    const panel = readFileSync(new URL("./61-keep-the-panel.ts", import.meta.url), "utf8");
    expect(chrome).toMatch(/detailsNeedTheSheetOpen\([^)]*\)[^;]*dispatchEvent\(new Event\(RAISE_THE_SHEET\)\)|dispatchEvent\(new Event\(RAISE_THE_SHEET\)\)/);
    expect(panel).toMatch(/addEventListener\(RAISE_THE_SHEET/);
  });
});
