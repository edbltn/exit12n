import { describe, expect, it } from "vitest";
import { MENU_SECTIONS, afterWhich, menuFrameHtml, menuRowOf, placeOf } from "./68-order-the-menu";
import { paneFaults, paneOutline } from "./78-build-a-pane";

describe("the menu's sections (Eric, 2026-11-21: clearer hierarchy and sections)", () => {
  it("are named, in the order a newcomer scans: who I am, make, see, the map's layers, the colour key, help and about", () => {
    expect(MENU_SECTIONS.map((s) => s.label)).toEqual(["You", "Make", "See", "On the map", "Colours", "Help and about"]);
  });
  it("hold only menu rows, each row in one section", () => {
    const all = MENU_SECTIONS.flatMap((s) => [...s.rows]);
    expect(new Set(all).size).toBe(all.length);
    expect(MENU_SECTIONS.find((s) => s.key === "you")!.rows).toEqual(["account"]);
    expect(MENU_SECTIONS.find((s) => s.key === "make")!.rows).toEqual(["add", "select", "several"]);
    expect(MENU_SECTIONS.find((s) => s.key === "see")!.rows).toEqual(["top", "hotspots"]);
    expect(MENU_SECTIONS.find((s) => s.key === "map")!.rows).toEqual(["mine", "others", "trees", "buildings", "bridges", "existing", "layer"]);
    // the one switch for the trees and the buildings together keeps its place and its id (every control keeps its id)
    expect(menuRowOf({ id: "trees-buildings" })).toBe("existing");
    expect(afterWhich("existing", ["mine", "others", "trees"])).toBe("trees");   // the two together, after each alone
    expect(MENU_SECTIONS.find((s) => s.key === "help")!.rows).toEqual(["help", "about", "export"]);
  });
  it("no longer hold what has another home: Undo and Redo (the bar), my votes, Log out and Admin (the account view), the list of every proposal (Top proposals)", () => {
    const all = MENU_SECTIONS.flatMap((s) => [...s.rows]) as string[];
    for (const gone of ["history", "undo", "redo", "votes", "log-out", "admin", "proposals", "name"]) expect(all).not.toContain(gone);
  });
});

describe("where a row stands", () => {
  it("says a row's section and its place in it", () => {
    expect(placeOf("account")).toEqual({ section: "you", at: 0 });
    expect(placeOf("several")).toEqual({ section: "make", at: 2 });
    expect(placeOf("export")).toEqual({ section: "help", at: 2 });
    expect(placeOf("nothing-known")).toBeNull();
  });
  it("knows the rows other steps make by their ids, and a row placed by name", () => {
    expect(menuRowOf({ id: "name-chip" })).toBe("account");
    expect(menuRowOf({ id: "tool-select-slot" })).toBe("select");
    expect(menuRowOf({ id: "dock-select-several" })).toBe("several");
    expect(menuRowOf({ id: "top-button" })).toBe("top");
    expect(menuRowOf({ id: "more-hotspots" })).toBe("hotspots");
    expect(menuRowOf({ id: "help-button" })).toBe("help");
    expect(menuRowOf({ id: "about-button" })).toBe("about");
    expect(menuRowOf({ id: "more-export" })).toBe("export");
    expect(menuRowOf({ id: "view-panel-mine" })).toBe("mine");
    expect(menuRowOf({ id: "anything", row: "add" })).toBe("add");
    expect(menuRowOf({ id: "more-mine" })).toBeNull(); // my votes are the account view's now
    expect(menuRowOf({ id: "who-knows" })).toBeNull();
  });
  it("says which row already there a new one goes after, whatever order the steps arrive in", () => {
    expect(afterWhich("hotspots", ["top"])).toBe("top");
    expect(afterWhich("top", ["hotspots"])).toBeNull(); // first in its section
    expect(afterWhich("several", ["add"])).toBe("add");
    expect(afterWhich("several", ["add", "select"])).toBe("select");
    expect(afterWhich("export", [])).toBeNull();
    // several layers stand in the order they came, after the three the map always has
    expect(afterWhich("layer", ["mine", "others", "trees", "buildings", "bridges", "existing", "layer"])).toBe("layer");
  });
});

describe("the menu's frame", () => {
  const html = menuFrameHtml();
  it("is the six sections, each with its label and nothing else yet", () => {
    expect(paneFaults(html)).toEqual([]);
    const outline = paneOutline(html);
    expect(outline.map((p) => p.cls)).toEqual(["pane-section", "pane-section", "pane-section", "pane-section", "pane-section", "pane-section"]);
    expect(outline.map((p) => p.id)).toEqual(["menu-you", "menu-make", "menu-see", "menu-map", "menu-colours", "menu-help"]);
    expect(html).toMatch(/^<section class="pane-section" id="menu-you" data-section="you"><h3 class="pane-label">You<\/h3><\/section>/);
  });
  it("lets a section start with what the caller stands in it", () => {
    expect(menuFrameHtml({ colours: `<div class="pane-part" id="layers-key"></div>` })).toMatch(/<h3 class="pane-label">Colours<\/h3><div class="pane-part" id="layers-key"><\/div><\/section>/);
  });
});
