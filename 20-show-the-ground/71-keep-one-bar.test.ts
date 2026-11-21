import { describe, expect, it } from "vitest";
import { BAR_CAP, barWordsAt, ON_SCREEN, type MenuRow } from "./71-keep-one-bar";
import { MENU_SECTIONS } from "./68-order-the-menu";

describe("what stays on screen (Eric, 2026-11-21: the final one-row bar)", () => {
  it("keeps navigation, Undo, Redo, Add and profile in the bar; voice belongs on the map", () => {
    expect([...ON_SCREEN]).toEqual(["back", "forward", "undo", "redo", "add", "account"]);
  });
});

describe("the compact one bar (Eric, 2026-11-21: one consistent bar, limited to a phone's width)", () => {
  it("caps the one adaptive row at 390 px", () => {
    expect(BAR_CAP).toBe(390);
  });
  it("states one-row button, gap and compact-logo sizes at every required width", () => {
    expect(barWordsAt(320)).toEqual({ button: 32, gap: 4, logoWidth: 44, logoHeight: 24.444444444444443 });
    expect(barWordsAt(360)).toEqual({ button: 32, gap: 4, logoWidth: 84, logoHeight: 44 });
    expect(barWordsAt(390)).toEqual({ button: 35, gap: 4, logoWidth: 85, logoHeight: 44 });
    expect(barWordsAt(768)).toEqual({ button: 38, gap: 4, logoWidth: 80, logoHeight: 44 });
    expect(barWordsAt(1280)).toEqual({ button: 38, gap: 4, logoWidth: 80, logoHeight: 44 });
  });
});

describe("the menu's rows", () => {
  it("are the rows of 68's named sections: the bar stands each in its section (the order and the sections are tested there)", () => {
    const every: MenuRow[] = MENU_SECTIONS.flatMap((x) => [...x.rows]);
    expect(every).toContain("account");
    expect(every).toContain("export");
    // what has another home is not a menu row: Undo and Redo are in the bar itself
    expect(ON_SCREEN).toContain("undo");
    expect(every as string[]).not.toContain("history");
  });
});
