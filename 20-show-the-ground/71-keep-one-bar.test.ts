import { describe, expect, it } from "vitest";
import { BAR_CAP, barWordsAt, ON_SCREEN, MENU_GROUPS, GAP_ORDERS, menuOrderOf, rowOf, type MenuRow } from "./71-keep-one-bar";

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

describe("the hamburger's rows", () => {
  const all = MENU_GROUPS.flat() as MenuRow[];
  it("hold every other control: the account rows and Admin; Select and Select several; Top proposals, Mine, Hotspots, the switch, the name, the tip, About, Export", () => {
    expect([...all].sort()).toEqual(["about", "account", "admin", "existing", "export", "help", "hotspots", "mine", "name", "select", "several", "top"].sort());
    expect(new Set(all).size).toBe(all.length);
  });
  it("come in four groups: the account first (on a phone's first screen), then make, see, and the rest", () => {
    expect(MENU_GROUPS.map((g) => [...g])).toEqual([
      ["account", "admin"],
      ["select", "several"],
      ["top", "mine", "hotspots", "existing"],
      ["name", "help", "about", "export"],
    ]);
  });
  it("stand in that order, each group after the one before it, with a gap's place between two groups", () => {
    const orders = all.map(menuOrderOf);
    expect(orders).toEqual([...orders].sort((a, b) => a - b));
    expect(new Set(orders).size).toBe(orders.length);
    expect(GAP_ORDERS).toHaveLength(MENU_GROUPS.length - 1);
    GAP_ORDERS.forEach((gap, i) => {
      for (const row of MENU_GROUPS[i]!) expect(menuOrderOf(row)).toBeLessThan(gap);
      for (const row of MENU_GROUPS[i + 1]!) expect(menuOrderOf(row)).toBeGreaterThan(gap);
    });
  });
  it("know the rows other steps make by their ids, and put a row nobody listed last", () => {
    expect(rowOf({ id: "more-mine" })).toBe("mine");
    expect(rowOf({ id: "more-hotspots" })).toBe("hotspots");
    expect(rowOf({ id: "more-export" })).toBe("export");
    expect(rowOf({ id: "help-button" })).toBe("help");
    expect(rowOf({ id: "name-chip" })).toBe("name");
    expect(rowOf({ id: "about-button" })).toBe("about");
    expect(rowOf({ id: "dock-select-several" })).toBe("several");
    expect(rowOf({ id: "something-new" })).toBeNull();
    expect(menuOrderOf(null)).toBeGreaterThan(Math.max(...all.map(menuOrderOf)));
  });
});
