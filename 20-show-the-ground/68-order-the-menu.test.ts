import { describe, expect, it } from "vitest";
import { MENU_SHEET_VH, MENU_SECTIONS, afterWhich, menuFrameHtml, menuRowOf, placeOf } from "./68-order-the-menu";
import { paneFaults, paneOutline } from "./78-build-a-pane";

describe("the menu's sections (Eric, 2026-11-21: clearer hierarchy and sections)", () => {
  it("are, in the order a newcomer scans: who I am, Add a proposal with Top proposals (no label), the colour key, help and about", () => {
    expect(MENU_SECTIONS.map((s) => s.label)).toEqual(["You", "", "Colours", "Help and about"]);
    expect(MENU_SECTIONS.filter((s) => !s.label).map((s) => s.key)).toEqual(["propose"]); // the pair stands under no label
  });
  it("hold only menu rows, each row in one section", () => {
    const all = MENU_SECTIONS.flatMap((s) => [...s.rows]);
    expect(new Set(all).size).toBe(all.length);
    expect(MENU_SECTIONS.find((s) => s.key === "you")!.rows).toEqual(["account"]);
    expect(MENU_SECTIONS.find((s) => s.key === "propose")!.rows).toEqual(["add", "top", "vote"]);   // Vote mode joined them (Eric, 2026-11-23)
    expect(MENU_SECTIONS.find((s) => s.key === "help")!.rows).toEqual(["help", "about", "export", "csv"]);
  });
  it("no longer hold what has another home: Undo and Redo, grab and the pointer, the eye's four switches and their section (the bar), my votes, Log out and Admin (the account view), the list of every proposal (Top proposals)", () => {
    const all = MENU_SECTIONS.flatMap((s) => [...s.rows]) as string[];
    for (const gone of ["history", "undo", "redo", "select", "several", "mine", "others", "existing", "trees", "buildings", "bridges", "layer", "votes", "log-out", "admin", "proposals", "name"]) expect(all).not.toContain(gone);
    expect(MENU_SECTIONS.map((s) => s.key)).not.toContain("map");
    for (const id of ["tool-select-slot", "dock-select-several", "view-panel-mine", "view-panel-others", "trees-buildings"]) expect(menuRowOf({ id })).toBeNull();
  });
});

describe("where a row stands", () => {
  it("says a row's section and its place in it", () => {
    expect(placeOf("account")).toEqual({ section: "you", at: 0 });
    expect(placeOf("add")).toEqual({ section: "propose", at: 0 });
    expect(placeOf("export")).toEqual({ section: "help", at: 2 });
    expect(placeOf("nothing-known")).toBeNull();
  });
  it("knows the rows other steps make by their ids, and a row placed by name", () => {
    expect(menuRowOf({ id: "name-chip" })).toBe("account");
    expect(menuRowOf({ id: "top-button" })).toBe("top");
    expect(menuRowOf({ id: "help-button" })).toBe("help");
    expect(menuRowOf({ id: "about-button" })).toBe("about");
    expect(menuRowOf({ id: "more-export" })).toBe("export");
    expect(menuRowOf({ id: "more-csv" })).toBe("csv");
    expect(menuRowOf({ id: "anything", row: "add" })).toBe("add");
    expect(menuRowOf({ id: "more-mine" })).toBeNull(); // my votes are the account view's now
    expect(menuRowOf({ id: "who-knows" })).toBeNull();
  });
  it("says which row already there a new one goes after, whatever order the steps arrive in", () => {
    expect(afterWhich("top", [])).toBeNull(); // first in its section
    expect(afterWhich("top", ["add"])).toBe("add");
    expect(afterWhich("add", ["top"])).toBeNull(); // Add stands before Top proposals whichever arrives first
    expect(afterWhich("help", ["about"])).toBeNull();
    expect(afterWhich("about", ["help"])).toBe("help");
    expect(afterWhich("export", [])).toBeNull();
  });
});

describe("the menu's frame", () => {
  const html = menuFrameHtml();
  it("is the four sections, each with its label (the pair none) and nothing else yet", () => {
    expect(paneFaults(html)).toEqual([]);
    const outline = paneOutline(html);
    expect(outline.map((p) => p.cls)).toEqual(["pane-section", "pane-section", "pane-section", "pane-section"]);
    expect(outline.map((p) => p.id)).toEqual(["menu-you", "menu-propose", "menu-colours", "menu-help"]);
    expect(html).toContain(`id="menu-propose" data-section="propose"></section>`); // no label: no heading
    expect(html).not.toMatch(/Make|See</);
    expect(html).toMatch(/^<section class="pane-section" id="menu-you" data-section="you"><h3 class="pane-label">You<\/h3><\/section>/);
  });
  it("lets a section start with what the caller stands in it", () => {
    expect(menuFrameHtml({ colours: `<div class="pane-part" id="layers-key"></div>` })).toMatch(/<h3 class="pane-label">Colours<\/h3><div class="pane-part" id="layers-key"><\/div><\/section>/);
  });
});

describe("the menu's sheet on a phone (Eric, 11/21: \"make the menu smaller too\")", () => {
  it("is at most 40% of the screen's height (one constant); the sections scroll inside it", () => {
    expect(MENU_SHEET_VH).toBe(40);
  });
});
