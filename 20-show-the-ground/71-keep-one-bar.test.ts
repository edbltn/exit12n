import { describe, expect, it } from "vitest";
import { BAR_ORDER, BAR_PINNED, SPILL_ORDER, fitTheBar, menuOrderOf, type BarSlot } from "./71-keep-one-bar";

// a desk's widths, px: Add 210, Select 92, Undo and Redo 96, Top proposals 130, Show existing objects 212, the mic 44, Admin 84, the account 200
const DESK: Record<BarSlot, number> = { add: 210, select: 92, history: 96, top: 130, existing: 212, mic: 44, admin: 84, account: 200 };
const need = (slots: BarSlot[], w: Partial<Record<BarSlot, number>> = DESK, gap = 8) => slots.reduce((n, s) => n + w[s]! + gap, 0);

describe("the one bar's places", () => {
  it("run make, see, speak, account from left to right", () => {
    expect([...BAR_ORDER]).toEqual(["add", "select", "history", "top", "existing", "mic", "admin", "account"]);
  });
  it("give up the account first and Top proposals last; Add and the microphone never leave", () => {
    expect(SPILL_ORDER).toEqual(["account", "admin", "existing", "select", "history", "top"]);
    expect([...BAR_PINNED].sort()).toEqual(["add", "mic"]);
    for (const s of BAR_ORDER) expect(BAR_PINNED.has(s) || SPILL_ORDER.includes(s)).toBe(true);
  });
});

describe("fitting the bar", () => {
  it("keeps everything in the bar, in its order, when there is room", () => {
    const got = fitTheBar(DESK, need([...BAR_ORDER]));
    expect(got.bar).toEqual([...BAR_ORDER]);
    expect(got.menu).toEqual([]);
  });
  it("moves the account to the hamburger when the bar is one pixel short, then Admin, then the switch", () => {
    const all = need([...BAR_ORDER]);
    expect(fitTheBar(DESK, all - 1).menu).toEqual(["account"]);
    expect(fitTheBar(DESK, all - 200 - 8 - 1).menu).toEqual(["admin", "account"]);
    expect(fitTheBar(DESK, all - 200 - 8 - 84 - 8 - 1).menu).toEqual(["existing", "admin", "account"]);
  });
  it("leaves a 390 px phone Add, Top and the microphone", () => {
    const phone: Record<BarSlot, number> = { add: 80, select: 100, history: 96, top: 56, existing: 250, mic: 44, admin: 90, account: 190 };
    const got = fitTheBar(phone, 236);
    expect(got.bar).toEqual(["add", "top", "mic"]);
    expect(got.menu).toEqual(["select", "history", "existing", "admin", "account"]);
  });
  it("keeps Add and the microphone however narrow the bar is", () => {
    const got = fitTheBar(DESK, 10);
    expect(got.bar).toEqual(["add", "mic"]);
    expect(got.menu).toEqual(["select", "history", "top", "existing", "admin", "account"]);
  });
  it("counts only the controls that are there (no Admin for most people, no account with accounts off)", () => {
    const some = { add: 210, select: 92, history: 96, top: 130, existing: 212, mic: 44 };
    const got = fitTheBar(some, need(["add", "select", "history", "top", "existing", "mic"], some));
    expect(got.bar).toEqual(["add", "select", "history", "top", "existing", "mic"]);
    expect(got.menu).toEqual([]);
  });
  it("gives up a later control before an earlier one, even when the earlier is wider", () => {
    // the account alone would not free enough; Admin goes too, though Select is the widest
    const w = { ...DESK, select: 400 };
    const got = fitTheBar(w, need([...BAR_ORDER], w) - 250);
    expect(got.menu).toEqual(["admin", "account"]);
  });
});

describe("the hamburger's order", () => {
  it("lists what left the bar first, in the bar's order, before the menu's own rows (which start at 0)", () => {
    const orders = (["select", "history", "top", "existing", "admin", "account"] as BarSlot[]).map(menuOrderOf);
    expect(orders).toEqual([...orders].sort((a, b) => a - b));
    for (const o of orders) expect(o).toBeLessThan(0);
    expect(new Set(orders).size).toBe(orders.length);
  });
});
