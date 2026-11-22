// The proposal view's buttons (Eric, 2026-11-21): every one the bar's square; Share, Copy and Details are clear
// icons (a chain, two sheets, a > that turns down); Details opens inside a sheet that keeps its height and scrolls.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { PANE_ICONS } from "../20-show-the-ground/78-build-a-pane";
import { holdSheetHeight } from "../20-show-the-ground/79-hold-the-sheet";
import { proposalCardHtml } from "./60-show-the-drawing-chrome";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";

const BENCH: Submission = { id: "b1", kind: "point", typeId: "food-truck", widthM: 4, lengthM: 6.5, shape: "square", color: "#888888", coords: [[0, 0, 0]],
  authorId: "me", authorName: "Shepherd", votes: [{ voterId: "me", dir: 1 }], createdAt: 1 };

const panes = readFileSync(new URL("../20-show-the-ground/79-style-the-panes.css", import.meta.url), "utf8");
const page = readFileSync(new URL("../20-show-the-ground/90-style-the-page.css", import.meta.url), "utf8");
const rules = (css: string, sel: string): string => [...css.matchAll(/^(\s*)([^{}\n]+?) \{([^}]*)\}/gm)].filter((m) => m[2]?.trim() === sel).map((m) => m[3] ?? "").join(" ");
const fakeSheet = () => { const props = new Map<string, string>(); return { offsetHeight: 310, dataset: {} as Record<string, string | undefined>, style: { setProperty: (k: string, v: string) => void props.set(k, v), removeProperty: (k: string) => void props.delete(k), getPropertyValue: (k: string) => props.get(k) ?? "" } }; };
const facts = { mine: true, editable: true, shapeable: true, myVote: 0 as const, provisional: false, unsaved: false };
const html = (open: boolean) => proposalCardHtml(BENCH, facts, () => "", { share: true, steps: false, detailsOpen: open }, "pane");
const tag = (h: string, id: string) => new RegExp(`<button[^>]*id="${id}"[^>]*>[\\s\\S]*?</button>`).exec(h)?.[0] ?? "";

describe("Share, Copy and Details are icon buttons", () => {
  it("carry no word, but a title and an aria-label with it", () => {
    for (const [id, word] of [["share", "Share"], ["copy", "Copy"], ["card-details-button", "Details"]] as const) {
      const b = tag(html(false), id);
      expect(b, id).toContain("<svg");
      expect(b.replace(/<svg[\s\S]*?<\/svg>/, "").replace(/<[^>]+>/g, ""), id).toBe("");
      expect(b, id).toMatch(new RegExp(`title="[^"]*${word}`, "i"));
      expect(b, id).toMatch(new RegExp(`aria-label="[^"]*${word}`, "i"));
    }
  });
  it("draw on the bar's grid: 18 px box, 1.5 stroke, currentColor", () => {
    for (const k of ["link", "copy", "chevron"] as const) expect(PANE_ICONS[k], k).toMatch(/width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.5"/);
  });
  it("Details is a toggle: aria-expanded follows, and its chevron turns down when open", () => {
    expect(tag(html(false), "card-details-button")).toContain('aria-expanded="false"');
    expect(tag(html(true), "card-details-button")).toContain('aria-expanded="true"');
    expect(rules(panes, '#card-details-button[aria-expanded="true"] svg')).toContain("rotate(90deg)");
  });
});

describe("every button of the view is the bar's square", () => {
  it("a button that holds an icon alone is --bar-square each way, with no second number: the vote's two and the icon row", () => {
    const r = rules(panes, ".btn:has(> svg:only-child)");
    expect(r).toContain("width: var(--bar-square");
    expect(r).toContain("height: var(--bar-square");
    expect(r).not.toMatch(/\b\d+px/);
    expect(rules(panes, ".btn")).toMatch(/min-height: var\(--bar-square\)/);
  });
  it("a worded button in a row of buttons keeps its words' width (\"Sign in with Google\" was cut to the square)", () => {
    // no rule of the window squares every .btn of .pane-actions any more: only the icon-alone rule sets a width
    for (const sel of ["#rail[data-panel] :is(.pane-vote, .pane-actions) .btn", ".pane-actions .btn", ".btn"]) expect(rules(panes, sel), sel).not.toMatch(/(^|[;\s])width:\s*var\(--bar-square\)/);
    expect(rules(panes, ".btn")).not.toMatch(/text-overflow:\s*ellipsis/);
  });
  it("the rail takes the bar's square from the bar", () => {
    expect(readFileSync(new URL("../20-show-the-ground/81-keep-the-strip.ts", import.meta.url), "utf8")).toMatch(/getElementById\("rail"\)[^;]*--bar-square/);
  });
});

describe("Details opens inside the sheet and scrolls", () => {
  it("the details come after the vote and the buttons, and are the one scroller", () => {
    const h = html(true);
    expect(h.indexOf('id="cast"')).toBeLessThan(h.indexOf('id="card-details"'));
    expect(h.indexOf('id="card-details-button"')).toBeLessThan(h.indexOf('id="card-details"'));
    const r = rules(panes, '#rail[data-panel] #draw-card > .pane-part.card-details');
    expect(r).toContain("overflow-y: auto");
    expect(r).toContain("overscroll-behavior: contain");
    expect(r).toContain("-webkit-overflow-scrolling: touch");
    expect(r).toContain("min-height: 0");
  });
  it("a phone's sheet holds the height it had closed", () => {
    expect(rules(panes, 'body[data-one-bar] #rail[data-panel][data-view="proposal"][data-hold]')).toMatch(/height: var\(--sheet-hold\)/);
    expect(rules(panes, 'body[data-one-bar] #rail[data-panel][data-view="proposal"][data-hold]')).toMatch(/max-height: var\(--sheet-hold\)/);
  });
  it("holdSheetHeight pins the closed height on a phone (390 x 844) and lets go on closing", () => {
    const el = fakeSheet();
    holdSheetHeight(el, true, true);
    expect(el.dataset.hold).toBe("");
    expect(el.style.getPropertyValue("--sheet-hold")).toBe("310px");
    holdSheetHeight(el, false, true);
    expect(el.dataset.hold).toBeUndefined();
    expect(el.style.getPropertyValue("--sheet-hold")).toBe("");
  });
  it("a closed sheet too low to show any details is lifted to the floor, never lowered", () => {
    const el = fakeSheet();
    holdSheetHeight(el, true, true, 380);
    expect(el.style.getPropertyValue("--sheet-hold")).toBe("380px");
    holdSheetHeight(el, true, true, 200);
    expect(el.style.getPropertyValue("--sheet-hold")).toBe("310px");
  });
  it("on a desk it does not pin: the window grows to its max and scrolls", () => {
    const el = fakeSheet();
    holdSheetHeight(el, true, false);
    expect(el.dataset.hold).toBeUndefined();
  });
});
