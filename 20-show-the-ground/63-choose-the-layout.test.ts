// Which layout a screen gets (Eric, 2026-11-21: "make sure that resizing to ipad would look good for everything"):
// one function for a width, a height and a pointer, the script's one test for "on a phone", and the stylesheets held
// to the same numbers. The look is CSS, so this reads the rules that mirror it.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BAR_CAP, BAR_CAP_TOUCH, DESK_FROM, PHONE, PHONE_TIERS, TOUCH_BAR_FROM, TOUCH_TARGET, barCapFor, deskWindowPx, keepOnScreen, layoutFor, layoutSettled, publishTheLayout } from "./63-choose-the-layout";
import { barSizesAt } from "./71-keep-one-bar";

const sheets = ["./90-style-the-page.css", "./79-style-the-panes.css", "../65-speak-to-the-map/45-style-the-microphone.css"];
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

describe("phone or desk, for a width, a height and a pointer", () => {
  it("gives the phone's sheet under 700 px and the desk's window from 700 px, whatever the pointer", () => {
    expect(DESK_FROM).toBe(700);
    for (const pointer of ["coarse", "fine"] as const) {
      expect(layoutFor(699, 1000, pointer).layout).toBe("phone");
      expect(layoutFor(700, 1000, pointer).layout).toBe("desk");
      expect(layoutFor(390, 844, pointer).layout).toBe("phone");
      expect(layoutFor(1280, 800, pointer).layout).toBe("desk");
    }
  });
  it("gives every iPad the desk's window, upright and turned, and every split-screen width the phone's sheet", () => {
    for (const [w, h] of [[744, 1133], [820, 1180], [834, 1194], [1024, 1366], [1133, 744], [1180, 820], [1194, 834], [1366, 1024]] as const) expect(layoutFor(w, h, "coarse").layout, `${w} x ${h}`).toBe("desk");
    for (const w of [320, 507, 639, 678, 694]) expect(layoutFor(w, 1024, "coarse").layout, `${w}`).toBe("phone");
  });
  it("sizes the controls for a finger whenever the pointer is coarse, at any width", () => {
    expect(layoutFor(820, 1180, "coarse").controls).toBe("touch");
    expect(layoutFor(390, 844, "coarse").controls).toBe("touch");
    expect(layoutFor(820, 1180, "fine").controls).toBe("mouse");
    expect(layoutFor(390, 844, "fine").controls).toBe("mouse");
  });
  it("does not let the height change the choice: a short wide screen keeps the window at the side, which leaves it more map than a sheet would", () => {
    expect(layoutFor(844, 390, "coarse").layout).toBe("desk");
    expect(layoutFor(1133, 744, "coarse")).toEqual(layoutFor(1133, 2000, "coarse"));
    expect(layoutFor(500, 300, "fine").layout).toBe("phone");
  });
  it("is the script's one media query for a phone", () => {
    expect(PHONE).toBe(`(max-width: ${DESK_FROM - 1}px)`);
  });
});

describe("the bar and the window on a finger's screen", () => {
  it("keeps the phone-wide bar under a mouse and widens it under a finger so every square is a full touch target", () => {
    for (const w of [390, 700, 820, 1440]) expect(barCapFor("fine", w)).toBe(BAR_CAP);
    for (const w of [511, 694, 744, 820, 1366]) { expect(barCapFor("coarse", w), `${w}`).toBe(BAR_CAP_TOUCH); expect(barSizesAt(w, barCapFor("coarse", w)).square, `${w}`).toBe(TOUCH_TARGET); }
    expect(barSizesAt(820, barCapFor("fine", 820)).square).toBe(barSizesAt(1280, BAR_CAP).square);
  });
  it("is the narrowest cap that gives a 44 px square (one px less gives 43)", () => {
    expect(barSizesAt(1000, BAR_CAP_TOUCH).square).toBe(TOUCH_TARGET);
    expect(barSizesAt(1000, BAR_CAP_TOUCH - 1).square).toBe(TOUCH_TARGET - 1);
  });
  it("leaves a phone's bar as it was: a phone has no room for the wider one, and no size between the two is ever used", () => {
    for (const w of [320, 360, 390, 430, TOUCH_BAR_FROM - 1]) { expect(barCapFor("coarse", w), `${w}`).toBe(BAR_CAP); expect(barSizesAt(w, barCapFor("coarse", w))).toEqual(barSizesAt(w, BAR_CAP)); }
    expect(barCapFor("coarse", TOUCH_BAR_FROM)).toBe(BAR_CAP_TOUCH);
    expect(barSizesAt(TOUCH_BAR_FROM, BAR_CAP_TOUCH).square).toBe(TOUCH_TARGET);
  });
  it("makes the desk's window as wide as the bar over it", () => {
    expect(deskWindowPx("fine")).toBe(BAR_CAP);
    expect(deskWindowPx("coarse")).toBe(BAR_CAP_TOUCH);
  });
  it("leaves the narrowest iPad a strip of map beside the window that a finger can pan", () => {
    const gutters = 2 * 10;
    // 229 px since 11/24 evening (the mark's tiles span the rows, so the touch bar is 495, not 487, to keep 44 px squares)
    expect(744 - deskWindowPx("coarse") - gutters).toBeGreaterThanOrEqual(225);
    expect(DESK_FROM - deskWindowPx("fine") - gutters).toBeGreaterThanOrEqual(280);
  });
});

describe("a layout on its way", () => {
  it("is not settled between the stylesheet's switch and the script's: a scroll seen then is the browser clamping it, not the visitor's", () => {
    expect(layoutSettled("desk", false)).toBe(true);
    expect(layoutSettled("phone", true)).toBe(true);
    expect(layoutSettled("desk", true)).toBe(false);    // the window narrowed: the media query matches, the page is not told yet
    expect(layoutSettled("phone", false)).toBe(false);
    expect(layoutSettled(undefined, true)).toBe(false); // before the first reading
  });
});

describe("what the page is told", () => {
  it("writes the layout, the controls and the numbers on the page's root, for the stylesheets and the checks", () => {
    const set: Record<string, string> = {}, data: Record<string, string> = {};
    const root = { style: { setProperty: (k: string, v: string) => { set[k] = v; } }, dataset: data };
    publishTheLayout(root, { layout: "desk", controls: "touch" }, 820);
    expect(data).toEqual({ layout: "desk", controls: "touch" });
    expect(set).toEqual({ "--desk-from": "700", "--bar-cap": `${BAR_CAP_TOUCH}px` });
    publishTheLayout(root, { layout: "phone", controls: "mouse" }, 390);
    expect(data).toEqual({ layout: "phone", controls: "mouse" });
    expect(set["--bar-cap"]).toBe(`${BAR_CAP}px`);
    publishTheLayout(root, { layout: "phone", controls: "touch" }, 390);   // a phone: touch, and no room for the wider bar
    expect(set["--bar-cap"]).toBe(`${BAR_CAP}px`);
  });
});

describe("the stylesheets mirror the function", () => {
  const widths = sheets.flatMap((p) => [...read(p).matchAll(/\((max|min)-width:\s*(\d+)px\)/g)].map((m) => ({ sheet: p, kind: m[1]!, px: Number(m[2]) })));
  it("switch between the phone's rules and the desk's at the function's width and nowhere else", () => {
    expect(widths.length).toBeGreaterThan(20);
    for (const w of widths) {
      if (w.kind === "min") expect(w.px, `${w.sheet}: (min-width: ${w.px}px)`).toBe(DESK_FROM);
      else expect([DESK_FROM - 1, ...PHONE_TIERS], `${w.sheet}: (max-width: ${w.px}px)`).toContain(w.px);
    }
  });
  it("keep the narrower tiers inside the phone's layout", () => {
    for (const t of PHONE_TIERS) expect(t).toBeLessThan(DESK_FROM);
  });
  it("test the pointer, never the width, for what a finger needs: a slider is 44 px to the touch in both layouts", () => {
    const panes = read("./79-style-the-panes.css");
    const coarse = [...panes.matchAll(/@media \(pointer: coarse\) \{\n([\s\S]*?)\n\}/g)].map((m) => m[1]).join("\n");
    const slider = /\.pane-row\[data-kind="value"\] input\[type="range"\], input\[type="range"\]\.slider \{([^}]*)\}/.exec(coarse)?.[1] ?? "";
    expect(slider).toContain(`height: ${TOUCH_TARGET}px`);
    // and its knob takes the whole 44 px under the finger while it is drawn at its own size
    expect(coarse).toMatch(/::-webkit-slider-thumb \{[^}]*width: 44px; height: 44px/);
    expect(coarse).toMatch(/::-moz-range-thumb \{[^}]*width: 44px; height: 44px/);
  });
  it("give the desk's window the bar's width, so the two stay one column", () => {
    const page = read("./90-style-the-page.css");
    // the one place the stylesheet names the bar's width: the default the function's number mirrors
    expect(page.match(new RegExp(`\\b${BAR_CAP}px`, "g"))).toEqual([`${BAR_CAP}px`]);
    expect(page).toContain(`:root { --bar-cap: ${BAR_CAP}px; }`);
    expect(page).toMatch(/body\[data-one-bar\] #rail\[data-panel\] \{[^}]*width: var\(--bar-cap\)/);
  });
});

describe("the script asks the one function", () => {
  it("has no width test of its own left", () => {
    const files = ["./70-lay-out-the-chrome.ts", "./71-keep-one-bar.ts", "./72-show-the-scale.ts", "./75-explain-the-camera.ts", "../30-draw-proposals/00-draw-proposals.ts", "../30-draw-proposals/60-show-the-drawing-chrome.ts",
      "../30-draw-proposals/61-keep-the-panel.ts", "../30-draw-proposals/86-visit-the-proposals.ts", "../65-speak-to-the-map/40-show-the-microphone.ts"];
    for (const f of files) expect(read(f), f).not.toMatch(/\((max|min)-width:\s*\d+px\)/);
  });
});

describe("what the middle sizes showed (the fault finder's list of 11/22), each held by a rule", () => {
  // (a media block's opening line is taken out, and a one-line block is opened, so every rule reads alike)
  const flat = (css: string) => css.replace(/^\s*@media[^{\n]*\{\s*$/gm, "").replace(/^\s*@media[^{\n]*\{ (.*) \}\s*$/gm, "$1");
  const page = flat(read("./90-style-the-page.css")), panes = flat(read("./79-style-the-panes.css"));
  const rule = (css: string, sel: string): string => [...css.matchAll(/^\s*([^{}\n]+?) \{([^}]*)\}/gm)].filter((m) => (m[1] ?? "").split(/,\s*(?![^(]*\))/).map((x) => x.trim()).includes(sel)).map((m) => m[2] ?? "").join(" ");
  it("keeps a list that hangs under a button on the screen: moved left as far as it must, never past the left margin", () => {
    expect(keepOnScreen(380, 622, 744, 10)).toBe(112);     // Add's list on an iPad mini: it ran 268 px off the right edge
    expect(keepOnScreen(310, 620, 1280, 10)).toBe(310);    // room enough: under its button
    expect(keepOnScreen(380, 800, 744, 10)).toBe(10);      // wider than the screen: from the left margin (its own max width cuts the rest)
  });
  it("gives Add's list no more width than the screen has", () => {
    expect(rule(page, ".presets")).toContain("max-width: calc(100vw - 2 * var(--float-gutter))");
    expect(rule(page, "#preset-list.columns")).toContain("width: min(620px, calc(100vw - 2 * var(--float-gutter) - 2 * var(--space-3)))");
  });
  it("gives a finger rows of 44 px in Add's list at any width, their names on a second line where they do not fit", () => {
    const coarse = [...read("./90-style-the-page.css").matchAll(/@media \(pointer: coarse\) \{ ([^\n]*) \}\n/g)].map((m) => m[1]).join("\n");
    expect(coarse).toMatch(/#preset-list \.row \{[^}]*min-height: 44px/);
    expect(coarse).toMatch(/#preset-list \.row \{[^}]*white-space: normal/);
  });
  it("draws the armed Add as its picture alone in the wider bar too (its name does not fit and was cut)", () => {
    expect(rule(page, "body[data-one-bar] .one-bar #tool-add .armed .hint")).toContain("display: none");
  });
  it("ends the first visit's tip left of the map's buttons on a desk", () => {
    expect(rule(page, "body[data-one-bar] .camera-tip")).toContain("max-width: calc(100vw - var(--bar-cap) - 4 * var(--float-gutter) - var(--bar-control))");
  });
  it("puts the map's buttons, its line and the ruler away while a phone's keyboard is up (the sheet stands on it)", () => {
    expect(rule(page, "html[data-keyboard] body[data-one-bar] :is(#map-cluster, #map-line, .scale)")).toContain("visibility: hidden");
  });
  it("stands voice mode's controls in the middle of the map beside the desk's window, not of the screen (under 1100 px that middle is the window)", () => {
    expect(rule(page, "body[data-one-bar] .voice-stage")).toContain("left: var(--panel-inset-left, 0px)");
    expect(rule(page, "body[data-one-bar] .voice-stage")).toContain("right: calc(2 * var(--float-gutter) + var(--bar-control))");   // and clear of the map's buttons
  });
  it("puts the ruler away with the map's buttons while Add's list is a phone's sheet (it was drawn across the sheet)", () => {
    expect(rule(page, "body[data-one-bar]:has(#presets:not([hidden])) .scale")).toContain("visibility: hidden");
  });
  it("lets Riverside's bar of before (no one bar) fit a desk from 700 px under a finger: its 210 px Add gives up room first", () => {
    // at 744 x 1133 with touch its parts came to 765 px in 724 (the hamburger ran off the screen); Add shrinks to 120 at the least
    expect(rule(page, "body:not([data-one-bar]) .toolbar #tools")).toContain("min-width: 0");
    expect(rule(page, "body:not([data-one-bar]) .toolbar .tool.add")).toContain("flex-shrink: 1");
    expect(rule(page, "body:not([data-one-bar]) .toolbar .tool.add")).toContain("min-width: 120px");
  });
  it("keeps Add's list above the screen's foot on a short desk (an iPad mini turned: it ran 36 px off)", () => {
    expect(rule(page, "body[data-one-bar] #presets")).toContain("max-height: calc(100vh - var(--windows-top, 78px) - var(--float-gutter) - var(--scale-strip))");
    expect(rule(page, "body[data-one-bar] #presets #preset-list")).toContain("min-height: 0");
  });
  it("ends Add's list left of the map's buttons on a narrow desk (from 700 to 900 px with a mouse it lay over them)", () => {
    expect(rule(page, "body[data-one-bar] #presets")).toContain("max-width: calc(100vw - 3 * var(--float-gutter) - var(--bar-control))");
    expect(rule(page, "body[data-one-bar] #presets :is(#preset-list.columns, #preset-list.found)")).toContain("width: min(620px, calc(100vw - 3 * var(--float-gutter) - var(--bar-control) - 2 * var(--space-3)))");
  });
  it("lets the first tip's phrases wrap in the narrow room beside an iPad mini's window, never past the screen's edge", () => {
    expect(rule(panes, "body[data-one-bar] .camera-tip .nowrap")).toContain("white-space: normal");
  });
  it("holds the views about the app to the 60% every other sheet has (the admin's Account took 70% of a phone)", () => {
    const r = [...panes.matchAll(/^\s*([^{}\n]+?) \{([^}]*)\}/gm)].filter((m) => /data-view="account"/.test(m[1] ?? "") && /data-detent/.test(m[1] ?? "")).map((m) => m[2]).join(" ");
    expect(r).toContain("max-height: 60vh");
    expect(r).not.toContain("70vh");
  });
});
