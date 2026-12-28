import { buildingsStartOn } from "./69-default-buildings";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { TIP_HOLD_MS, heldForATip, keyboardInset, sameWordsAt, tipPlace, tipsFor, WindowStates, EYE, EYE_SHUT, YOURS_HIDDEN_CLASS, bothLayersNext, keptLayer, switchEyeHtml, viewSwitchesHtml, viewWindowHtml, yoursHiddenHtml, yoursHiddenWords } from "./70-lay-out-the-chrome";

describe("the rail's 'Yours, hidden' line", () => {
  it("counts my hidden drawings and names the first two", () => {
    expect(yoursHiddenWords([])).toBe("");
    expect(yoursHiddenWords(["Bench"])).toBe("Yours, hidden: 1 (Bench)");
    expect(yoursHiddenWords(["Bench", "Tree"])).toBe("Yours, hidden: 2 (Bench, Tree)");
    expect(yoursHiddenWords(["Bench", "Tree", "Planter", "Lamp"])).toBe("Yours, hidden: 4 (Bench, Tree and 2 more)");
  });
});

describe("the rail's Yours-hidden line on the card's system", () => {
  it("is body text and a 32 px Show again button, not a caption and a link", () => {
    expect(YOURS_HIDDEN_CLASS).toBe("plate yours-hidden");
    expect(yoursHiddenHtml()).toBe(`<span id="yours-hidden-words"></span><button type="button" class="textbtn" id="yours-hidden-show">Show again</button>`);
  });
});

describe("the View window", () => {
  it("has its head, then Proposals, What's there and Colours, in that order, the layers and the key at their old ids", () => {
    const html = viewWindowHtml([{ layer: "trees", label: "Trees", count: "trees", on: false }, { layer: "buildings", label: "Buildings", count: "buildings", on: true }]);
    const at = (s: string) => html.indexOf(s);
    expect(at('id="layers-title">More<')).toBeGreaterThan(-1);
    expect(at('id="view-proposals"')).toBeLessThan(at('id="view-there"'));
    expect(at('id="view-there"')).toBeLessThan(at('id="view-colours"'));
    expect(html).toContain('<div role="group" id="layers-list"');
    expect(html).toContain('<div id="layers-key"></div>');
    expect(html).toMatch(/data-layer="trees" >/);
    expect(html).toMatch(/data-layer="buildings" checked>/);
  });
  it("offers one Buildings switch at the bottom, on at a first visit and respecting saved choices", () => {
    const html = (saved: string | null) => viewWindowHtml(["trees", "buildings", "bridges"].map((layer) => ({ layer, label: layer[0]!.toUpperCase() + layer.slice(1), count: layer, on: layer !== "buildings" || buildingsStartOn(saved) })), true, true);
    for (const saved of [null, "0", "1"]) expect(html(saved).match(/data-layer="buildings"/g)).toHaveLength(1);
    expect(html(null)).toMatch(/data-layer="buildings" checked>/);
    expect(html("1")).toMatch(/data-layer="buildings" checked>/);
    expect(html("0")).toMatch(/data-layer="buildings" >/);
  });
  it("puts three distinct layer switches at the bottom of the Exit 12N menu", () => {
    const layers = ["trees", "buildings", "bridges"].map((layer) => ({ layer, label: layer[0]!.toUpperCase() + layer.slice(1), count: layer, on: true }));
    const html = viewWindowHtml(layers, true, true);
    expect(html.indexOf('id="layers-list"')).toBeGreaterThan(html.indexOf('id="view-colours"'));
    for (const { layer, label } of layers) {
      expect(html.match(new RegExp(`data-layer="${layer}"`, "g"))).toHaveLength(1);
      expect(html).toContain(label);
    }
  });
  it("draws the switches as two pressed or unpressed buttons", () => {
    const html = viewSwitchesHtml({ mine: false, others: true }, "view");
    expect(html).toMatch(/id="view-mine" data-switch="mine" aria-pressed="false"[^>]*>.*Mine<\/button>/);
    expect(html).toMatch(/id="view-others" data-switch="others" aria-pressed="true"[^>]*>.*Others'<\/button>/);
  });
  it("puts an eye before each switch's word: open while it is on, shut while it is off (topbar-bits, 2026-11-04)", () => {
    const html = viewSwitchesHtml({ mine: false, others: true }, "view");
    const [mine = "", others = ""] = html.split("</button>");
    expect(mine).toContain(switchEyeHtml(false));
    expect(mine.indexOf('class="eye shut"')).toBeLessThan(mine.indexOf("Mine"));
    expect(others).toContain(switchEyeHtml(true));
    expect(others.indexOf('class="eye"')).toBeLessThan(others.indexOf("Others'"));
    expect(switchEyeHtml(true)).toBe(`<span class="eye" aria-hidden="true">${EYE}</span>`);
    expect(switchEyeHtml(false)).toBe(`<span class="eye shut" aria-hidden="true">${EYE_SHUT}</span>`);
  });
  it("draws the eyes the Proposals rows use: an open eye, and a struck one", () => {
    expect(EYE).toMatch(/^<svg [^>]*aria-hidden="true">.*<circle /);
    expect(EYE_SHUT).toMatch(/<path d="M2 14 14 2"/);
    for (const g of [EYE, EYE_SHUT]) expect(g).toContain('stroke="currentColor"');
  });
});

describe("the windows (2026-11-04)", () => {
  const fresh = () => {
    const w = new WindowStates();
    w.add("list");
    w.add("drawing", { present: false, modal: true });
    return w;
  };
  it("opens a modal maximised over the others and brings them back when it closes", () => {
    const w = fresh();
    expect(w.shown("list")).toBe(true);
    expect(w.shown("drawing")).toBe(false);
    expect(w.setPresent("drawing", true, "a").sort()).toEqual(["list"]);
    expect(w.shown("drawing")).toBe(true);
    expect(w.shown("list")).toBe(false);
    expect(w.setPresent("drawing", false)).toEqual(["list"]);
    expect(w.shown("list")).toBe(true);
  });
  it("leaves the others minimised after the card when the person had minimised them", () => {
    const w = fresh();
    w.set("list", false, { byUser: true, single: false });
    expect(w.setPresent("drawing", true, "a")).toEqual([]);
    expect(w.setPresent("drawing", false)).toEqual([]);
    expect(w.shown("list")).toBe(false);
  });
  it("keeps the person's toggle during the card: maximised then, it stays; and a new selection minimises it again", () => {
    const w = fresh();
    w.setPresent("drawing", true, "a");
    w.set("list", true, { byUser: true, single: false });
    expect(w.shown("list") && w.shown("drawing")).toBe(true);
    expect(w.setPresent("drawing", true, "a")).toEqual([]); // a re-render of the same selection changes nothing
    expect(w.setPresent("drawing", true, "b")).toEqual(["list"]);
    w.set("drawing", false, { byUser: true, single: false });
    expect(w.setPresent("drawing", true, "c")).toEqual(["drawing"]); // a new selection opens its card again
    expect(w.setPresent("drawing", false)).toEqual(["list"]);
  });
  it("keeps one window maximised at a time on the bottom sheet", () => {
    const w = fresh();
    w.setPresent("drawing", true, "a");
    expect(w.set("list", true, { byUser: true, single: true }).sort()).toEqual(["drawing", "list"]);
    expect(w.shown("drawing")).toBe(false);
    expect(w.get("drawing")!.present).toBe(true);
  });
});

describe("the instant tip's place", () => {
  it("stands under the control, left-aligned, and above it near the bottom of the view", () => {
    expect(tipPlace({ left: 100, right: 140, top: 10, bottom: 54 }, 1280, 800, 120, 24)).toEqual({ left: 100, top: 60 });
    expect(tipPlace({ left: 100, right: 140, top: 760, bottom: 790 }, 1280, 800, 120, 24)).toEqual({ left: 100, top: 730 });
    expect(tipPlace({ left: 1230, right: 1270, top: 10, bottom: 54 }, 1280, 800, 120, 24).left).toBe(1152);
  });
});

describe("the trees and buildings switch on the map", () => {
  it("hides both while both show, and shows both otherwise", () => {
    expect(bothLayersNext({ trees: true, buildings: true })).toBe(false);
    expect(bothLayersNext({ trees: false, buildings: true })).toBe(true);
    expect(bothLayersNext({ trees: false, buildings: false })).toBe(true);
  });
  it("is kept per device: off only when this browser kept it off; a storage that throws keeps it on", () => {
    const store = (v: string | null) => ({ getItem: () => v }) as unknown as Storage;
    expect(keptLayer(store("0"), "buildings")).toBe(false);
    expect(keptLayer(store("1"), "trees")).toBe(true);
    expect(keptLayer(store(null), "trees")).toBe(true);
    expect(keptLayer({ getItem: () => { throw new Error("blocked"); } } as unknown as Storage, "trees")).toBe(true);
    expect(keptLayer(null, "trees")).toBe(true);
  });
});

describe("the instant tips (follow-up of 2026-11-10: none after a tap)", () => {
  it("show for a mouse on a device that can hover, never for a finger or a pen, nor where nothing hovers", () => {
    expect(tipsFor("mouse", true)).toBe(true);
    expect(tipsFor("touch", true)).toBe(false);
    expect(tipsFor("pen", true)).toBe(false);
    expect(tipsFor("mouse", false)).toBe(false); // a phone's compatibility mouse events after a tap
  });
  it("show for a finger that holds a control: half a second, without sliding off (an iPad has no hover, and the bar's buttons are icons)", () => {
    expect(TIP_HOLD_MS).toBe(500);
    expect(heldForATip("touch", 500, 0)).toBe(true);
    expect(heldForATip("pen", 650, 6)).toBe(true);
    expect(heldForATip("touch", 499, 0)).toBe(false);    // a tap presses the control
    expect(heldForATip("touch", 800, 14)).toBe(false);   // a finger that slid is a drag or a scroll
    expect(heldForATip("mouse", 800, 0)).toBe(false);    // a mouse has the hover
  });
});

describe("the on-screen keyboard's height (a sheet with a field in it stands on the keyboard)", () => {
  it("is what the visual viewport lost at the bottom of the layout viewport", () => {
    expect(keyboardInset(852, 516, 0)).toBe(336); // an iPhone's keyboard is up, the page not panned
    expect(keyboardInset(852, 516, 120)).toBe(216); // Safari has panned the page up 120 px to show the field: that much less to lift
    expect(keyboardInset(852, 516, 280)).toBe(56); // panned almost the keyboard's height: still a keyboard, 56 px of it under the sheet
    expect(keyboardInset(852, 516, 400)).toBe(0); // panned past it: nothing to lift, never below nothing
  });
  it("is nothing while the view is zoomed (a pinched desk window is not a keyboard)", () => {
    expect(keyboardInset(852, 426, 0, 2)).toBe(0);
  });
  it("is nothing without a keyboard: the viewport whole, or a toolbar's worth of difference", () => {
    expect(keyboardInset(852, 852, 0)).toBe(0);
    expect(keyboardInset(852, 790, 0)).toBe(0);
    expect(keyboardInset(852, 900, 0)).toBe(0);
  });
});

describe("a press outside the More window closes it (Morwenna, 2026-11-19: closing the tip closed the menu too)", () => {
  const at = (...inside: string[]) => ({ closest: (selector: string) => (selector.split(",").map((s) => s.trim()).some((s) => inside.includes(s)) ? {} : null) });
  it("closes it for a press on the map or the panel", async () => {
    const { pressClosesTheMenu } = await import("./70-lay-out-the-chrome");
    expect(pressClosesTheMenu(at())).toBe(true);
    expect(pressClosesTheMenu(at("#rail"))).toBe(true);
  });
  it("leaves it for a press in the window, on its button or on the Mine and Others' switches", async () => {
    const { pressClosesTheMenu } = await import("./70-lay-out-the-chrome");
    expect(pressClosesTheMenu(at("#layers"))).toBe(false);
    expect(pressClosesTheMenu(at("#layers-button"))).toBe(false);
    expect(pressClosesTheMenu(at(".view-switches"))).toBe(false);
  });
  it("leaves it as it was for a press on \"How to move the view\": its × closes the tip, not the menu", async () => {
    const { pressClosesTheMenu } = await import("./70-lay-out-the-chrome");
    expect(pressClosesTheMenu(at("#camera-tip"))).toBe(false);
  });
});

describe("the menu, as a view of the window in the panes' one system (Eric, 2026-11-21: clearer hierarchy and sections)", () => {
  it("is the four sections in their order, and nothing that is not a section", async () => {
    const { menuWindowHtml } = await import("./70-lay-out-the-chrome");
    const { paneFaults, paneOutline } = await import("./78-build-a-pane");
    const rows = /<div id="more-actions"[^>]*>([\s\S]*)<\/div><div id="view-proposals-list" hidden><\/div>$/.exec(menuWindowHtml())?.[1] ?? "";
    expect(paneFaults(rows)).toEqual([]);
    expect(paneOutline(rows).map((p) => p.id)).toEqual(["menu-you", "menu-propose", "menu-colours", "menu-help"]);
    expect(rows).not.toMatch(/<details|view-group|eyebrow|view-head/);
  });
  it("holds no layer and no switch of whose proposals show: they are the eye's (67)", async () => {
    const { menuWindowHtml } = await import("./70-lay-out-the-chrome");
    const html = menuWindowHtml();
    expect(html).not.toMatch(/data-layer|layers-list|view-switches|On the map|Bridges/);
  });
  it("keeps the colour key's place under Colours, and the proposals list's slot out of the menu (Top proposals takes it)", async () => {
    const { menuWindowHtml } = await import("./70-lay-out-the-chrome");
    const html = menuWindowHtml();
    expect(html).toMatch(/<section class="pane-section" id="menu-colours"[^>]*><h3 class="pane-label">Colours<\/h3><div class="pane-part" id="layers-key"><\/div><\/section>/);
    expect(html).toMatch(/<div id="view-proposals-list" hidden><\/div>$/);
  });
  it("draws the eye's two views' switches as switch rows, Others' proposals then Mine, with what each shows said under its name", async () => {
    const { viewSwitchRowsHtml } = await import("./70-lay-out-the-chrome");
    const html = viewSwitchRowsHtml({ mine: true, others: false }, "view-panel");
    expect(html).toMatch(/<button type="button" class="pane-row switch" data-kind="switch" id="view-panel-mine" aria-pressed="true" data-switch="mine"[^>]*><span class="main"><span class="label" title="Mine">Mine<\/span><span class="sub">My proposals and votes<\/span><\/span><span class="trail"><span class="sw">/);
    expect(html).toMatch(/id="view-panel-others" aria-pressed="false" data-switch="others"/);
    expect(html).toContain("Everyone else&#39;s");
    expect(html.indexOf("view-panel-others")).toBeLessThan(html.indexOf("view-panel-mine"));
    expect(html).toContain("Others&#39; proposals");
  });
});

describe("text selected in the card stays selected when the card is drawn again (Ira, 2026-12-27)", () => {
  it("keeps the place when the same words stand there", () => {
    expect(sameWordsAt("Pollinator meadowBy Maya", "Pollinator meadowBy Maya", 0, 17)).toEqual([0, 17]);
  });
  it("follows the words when something before them changed length", () => {
    expect(sameWordsAt("9 votesA meadow for bees", "10 votesA meadow for bees", 7, 24)).toEqual([8, 25]);
  });
  it("lets the selection go when the words are gone, or stand in more than one place", () => {
    expect(sameWordsAt("A meadow", "A bench", 0, 8)).toBeNull();
    expect(sameWordsAt("xx tree", "tree tree", 3, 7)).toBeNull();
  });
});

describe("a proposal's words can be selected, the map and the controls cannot", () => {
  const css = readFileSync(new URL("./90-style-the-page.css", import.meta.url), "utf8");
  it("names the card and the panel's title among what can be selected, and its buttons among what cannot", () => {
    const text = /([^{}]*)\{\s*-webkit-user-select: text; user-select: text; \}/.exec(css)![1]!;
    expect(text).toContain("#draw-card"); expect(text).toContain('#rail[data-view="proposal"] #panel-title');
    expect(css).toMatch(/#draw-card :is\(button[^)]*\)[^{]*\{\s*-webkit-user-select: none; user-select: none; \}/);
    expect(css).toMatch(/html, body \{[^}]*user-select: none; \}/);
  });
});
