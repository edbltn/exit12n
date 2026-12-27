// The strip under the bar (Eric, 2026-11-21: "the info panes ... should appear directly below the menu always, and pop
// the pane down. also so should tool tips suggesting actions"): the order of its notices (the newest first), when the
// strip is there, and where the window starts under it. The look is CSS, so this reads the rules that hold it.
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { OneOffer, STRIP_GAP, afterThePress, expireAfter, newestFirst, noticeLifeMs, stampRows, stripShows, windowsTopOf, type Stamp } from "./81-keep-the-strip";

const css = readFileSync(new URL("./90-style-the-page.css", import.meta.url), "utf8");
const rule = (sel: string): string => {
  const bodies = [...css.matchAll(/^(\s*)([^{}\n]+?) \{([^}]*)\}/gm)].filter((m) => m[2]?.trim() === sel).map((m) => m[3] ?? "");
  expect(bodies.length, sel).toBeGreaterThan(0);
  return bodies.join(" ");
};

describe("the notices, newest first", () => {
  const none = new Map<string, Stamp>();
  it("stamps a row when it comes up, and orders the rows newest first", () => {
    let s = stampRows(none, [{ key: "status", shown: true, text: "Connecting" }, { key: "draw", shown: false, text: "" }], 100);
    s = stampRows(s, [{ key: "status", shown: true, text: "Connecting" }, { key: "draw", shown: true, text: "1 drawing not saved yet" }], 200);
    expect(newestFirst(s)).toEqual(["draw", "status"]);
  });
  it("puts a row that says something new above the rest, and leaves one that says the same where it is", () => {
    let s = stampRows(none, [{ key: "a", shown: true, text: "one" }], 100);
    s = stampRows(s, [{ key: "a", shown: true, text: "one" }, { key: "b", shown: true, text: "two" }], 200);
    s = stampRows(s, [{ key: "a", shown: true, text: "one" }, { key: "b", shown: true, text: "two" }], 300);   // nothing changed
    expect(newestFirst(s)).toEqual(["b", "a"]);
    s = stampRows(s, [{ key: "a", shown: true, text: "one, again" }, { key: "b", shown: true, text: "two" }], 400);
    expect(newestFirst(s)).toEqual(["a", "b"]);
  });
  it("lets a row go when its condition ends, and puts it on top when it comes back", () => {
    let s = stampRows(none, [{ key: "a", shown: true, text: "x" }, { key: "b", shown: true, text: "y" }], 100);
    s = stampRows(s, [{ key: "a", shown: false, text: "" }, { key: "b", shown: true, text: "y" }], 200);
    expect(newestFirst(s)).toEqual(["b"]);
    s = stampRows(s, [{ key: "a", shown: true, text: "x" }, { key: "b", shown: true, text: "y" }], 300);
    expect(newestFirst(s)).toEqual(["a", "b"]);
  });
  it("breaks a tie by the row that was adopted last, first", () => {
    const s = stampRows(none, [{ key: "a", shown: true, text: "x" }, { key: "b", shown: true, text: "y" }], 100);
    expect(newestFirst(s)).toEqual(["b", "a"]);
  });
});

describe("when the strip is there", () => {
  it("is there while a notice or a suggestion is, and gone when neither is", () => {
    expect(stripShows({ notices: 0, suggestion: false })).toBe(false);
    expect(stripShows({ notices: 1, suggestion: false })).toBe(true);
    expect(stripShows({ notices: 0, suggestion: true })).toBe(true);
    expect(stripShows({ notices: 2, suggestion: true })).toBe(true);
  });
});

describe("where the window starts", () => {
  it("is under the bar when the strip is empty, and under the strip when it is there, a gap below either", () => {
    expect(windowsTopOf(60, null)).toBe(60 + STRIP_GAP);
    expect(windowsTopOf(60, 0)).toBe(60 + STRIP_GAP);            // an empty strip has no height: it is not there
    expect(windowsTopOf(60, 60)).toBe(60 + STRIP_GAP);           // (hidden: it has a box of no height at the bar's foot)
    expect(windowsTopOf(60, 104)).toBe(104 + STRIP_GAP);
    expect(windowsTopOf(60, 148)).toBe(148 + STRIP_GAP);         // the window follows the strip as it grows
    expect(windowsTopOf(60, 104)).toBeGreaterThan(windowsTopOf(60, null));
  });
  it("never puts the window above the bar's own foot", () => {
    expect(windowsTopOf(78, 40)).toBe(78 + STRIP_GAP);
  });
});

describe("the strip's look (the bar's plate, as wide as the bar, a line for each notice)", () => {
  const plate = (r: string) => {
    expect(r).toContain("background: var(--plate-bg)");
    expect(r).toContain("backdrop-filter: var(--plate-blur)");
    expect(r).toContain("border: 1px solid var(--plate-line)");
  };
  it("is as wide as the bar, with no plate of its own: the notices and the suggestion are two boxes, each the bar's plate", () => {
    const strip = rule("body[data-one-bar] #notice-strip");
    expect(strip).toContain("width: min(var(--bar-cap), calc(100vw - var(--safe-left, 0px) - var(--safe-right, 0px) - 2 * var(--float-gutter)))");
    expect(strip).not.toMatch(/background|border:|backdrop-filter/);
    plate(rule("body[data-one-bar] #strip-notices"));
    plate(rule("body[data-one-bar] #notice-strip > #suggest-slot"));
  });
  it("keeps a gap between the two boxes, the size of the gap between the bar and the first box", () => {
    expect(rule("body[data-one-bar] #notice-strip")).toContain("gap: var(--space-2)");
    expect(rule("body[data-one-bar] #chrome")).toContain("gap: var(--space-2)");
  });
  it("draws no notices box while no notice is up", () => {
    expect(rule("body[data-one-bar] #strip-notices:not(:has(.status:not([hidden])))")).toContain("display: none");
  });
  it("is hidden when it holds nothing", () => {
    expect(rule("body[data-one-bar] #notice-strip[hidden]")).toContain("display: none");
  });
  it("wraps each notice to as many lines as it needs, never cut with an ellipsis", () => {
    const r = rule("body[data-one-bar] #notice-strip .status");
    expect(r).toContain("white-space: normal");
    expect(r).toContain("max-width: none");
    expect(css).not.toMatch(/#notice-strip[^{]*\{[^}]*(text-overflow: ellipsis|white-space: nowrap)/);
  });
  it("has no shadow or gradient, and its notices have no plate of their own inside it", () => {
    expect(rule("body[data-one-bar] #strip-notices")).not.toMatch(/shadow|gradient/);
    expect(rule("body[data-one-bar] #notice-strip > #suggest-slot")).not.toMatch(/shadow|gradient/);
    const row = rule("body[data-one-bar] #notice-strip .status");
    expect(row).toContain("background: none");
    expect(row).toContain("border: 0");
    expect(row).toContain("box-shadow: none");
  });
  it("stacks the chrome under the bar, so the strip is under it at any width", () => {
    const r = rule("body[data-one-bar] #chrome");
    expect(r).toContain("flex-direction: column");
    expect(r).toContain("flex-wrap: nowrap");
  });
  it("stands the suggestion's slot in the strip, not in the window", () => {
    expect(css).not.toMatch(/#rail\[data-panel\] > #suggest-slot/);
    expect(rule("body[data-one-bar] #notice-strip > #suggest-slot")).toContain("position: static");
  });
  it("draws the suggestion with the pane system's controls and type, and no sizes or colours of its own", () => {
    expect(css).not.toContain("strip-btn");
    const strip = [...css.matchAll(/^body\[data-one-bar\] \.strip-[^{]*\{([^}]*)\}/gm)].map((m) => m[1]).join(" ");
    expect(strip).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(|border:|background:|color:/i);   // the controls and the inks are the pane system's
    const panes = readFileSync(new URL("./79-style-the-panes.css", import.meta.url), "utf8");
    expect(css).toMatch(/^:root \{[^}]*--type-body: 15px;/m);   // the strip reads the same type tokens as the panes: the page's one block
    expect(panes).not.toMatch(/--type-(display|title|body|quiet)\s*:/);
    expect(rule("body[data-one-bar] .strip-suggest")).toContain("font-size: var(--type-body)");
  });
  it("gives the suggestion's words their own full line, wrapping, never cut with an ellipsis (a 30-character name stays whole at 388 px)", () => {
    const r = rule("body[data-one-bar] .strip-words");
    expect(r).toContain("flex: 1 1 100%");
    expect(r).toContain("white-space: normal");
    expect(r).not.toMatch(/ellipsis|nowrap|overflow:\s*hidden/);
    expect(rule("body[data-one-bar] .strip-head")).toContain("flex: 1 1 100%");   // the label (and the X) take their own row
    const actions = rule("body[data-one-bar] .strip-actions");   // the vote row under the words, at the bottom left, from the words' left edge
    expect(actions).toContain("margin-left: 0");
    expect(actions).not.toContain("margin-left: auto");
  });
  it("sizes every button of the suggestion by the bar's own square, not a second number", () => {
    const r = rule("body[data-one-bar] #suggestions :is(.btn, .icon-btn)");
    expect(r).toContain("height: var(--bar-square)");
    expect(r).toMatch(/min-width: var\(--bar-square\)/);
    expect(css).toMatch(/\.one-bar :is\(#layers-button[^)]*\) \{[^}]*width: var\(--bar-square\)[^}]*height: var\(--bar-square\)/);   // the bar's buttons use the same variable
    expect(rule("body[data-one-bar] .strip-head")).toContain("display: flex");
  });
});

describe("an action notice goes away by itself", () => {
  it("lives about 6 s, 10 s with a button, and not at all for a busy or an error line", () => {
    expect(noticeLifeMs({ level: "info", text: "Placed, with your +" })).toBe(6000);
    expect(noticeLifeMs({ level: "info", text: "Deleted it", action: { label: "Undo" } })).toBe(10000);
    expect(noticeLifeMs({ level: "busy", text: "Finding where you are…" })).toBeNull();
    expect(noticeLifeMs({ level: "error", text: "Failed" })).toBeNull();
    expect(noticeLifeMs({ level: "info", text: "" })).toBeNull();
  });
  it("expires after its time, and waits while the pointer or focus is inside it", () => {
    vi.useFakeTimers();
    try {
      let held = true; const expire = vi.fn();
      const cancel = expireAfter(6000, () => held, expire);
      vi.advanceTimersByTime(5999); expect(expire).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1); expect(expire).not.toHaveBeenCalled();     // time is up, but the pointer is on it
      vi.advanceTimersByTime(10_000); expect(expire).not.toHaveBeenCalled();
      held = false; vi.advanceTimersByTime(2000); expect(expire).toHaveBeenCalledOnce();
      cancel();
    } finally { vi.useRealTimers(); }
  });
  it("is stopped by cancel (a newer line came)", () => {
    vi.useFakeTimers();
    try { const expire = vi.fn(); expireAfter(6000, () => false, expire)(); vi.advanceTimersByTime(30_000); expect(expire).not.toHaveBeenCalled(); } finally { vi.useRealTimers(); }
  });
});

describe("one thing proposed at a time (Eric, 12/26: \"suggestions pile on instead of replacing previous\")", () => {
  /** A box of each kind that proposes something, up or not, as its owner keeps it: taking the one place puts it up, and being
   *  replaced takes it down. */
  function boxes() {
    const one = new OneOffer(), up = new Set<string>();
    const show = (key: string) => { up.add(key); one.take(key, () => { up.delete(key); one.letGo(key); }); };
    const close = (key: string) => { up.delete(key); one.letGo(key); };
    return { one, up, show, close };
  }
  const kinds = ["welcome", "undo", "status", "nearby", "voice"];
  it("leaves exactly one, the newest, whatever kinds come and however often", () => {
    const { one, up, show } = boxes();
    let seed = 7;
    const next = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let i = 0; i < 400; i++) {
      const key = kinds[Math.floor(next() * kinds.length)]!;
      show(key);
      expect([...up], `after ${i + 1}`).toEqual([key]);
      expect(one.free).toBe(false);
    }
  });
  it("is free once the one up is closed, and says so; one that was replaced does not come back", () => {
    const { one, up, show, close } = boxes(), heard = vi.fn();
    one.onChange(heard);
    show("welcome"); show("nearby");
    expect(heard).toHaveBeenCalledTimes(2);
    close("welcome");                       // replaced already: it holds nothing, and lets nothing go
    expect(one.free).toBe(false);
    close("nearby");
    expect(one.free).toBe(true); expect(up.size).toBe(0);
    expect(heard).toHaveBeenCalledTimes(3);
  });
  it("lets the same kind say something new without taking itself down", () => {
    const one = new OneOffer(), first = vi.fn(), second = vi.fn(), other = vi.fn();
    one.take("undo", first); one.take("undo", second);
    expect(first).not.toHaveBeenCalled(); expect(second).not.toHaveBeenCalled();
    one.take("nearby", other);
    expect(first).not.toHaveBeenCalled(); expect(second).toHaveBeenCalledOnce();
  });
});

describe("what comes up because of a press", () => {
  // the first visit's welcome goes at the pointer's way down; a suggestion that came up at once pushed the list 115 px down
  // under the press, so the press on "Show the 1 hidden" landed on nothing (check 32, 2026-12-26)
  const press = (page: EventTarget, ...types: string[]) => { for (const t of types) page.dispatchEvent(new Event(t)); };
  it("waits until the click has been handled", () => {
    vi.useFakeTimers();
    const page = new EventTarget(), then = vi.fn();
    afterThePress(then, page);
    press(page, "pointerup"); vi.advanceTimersByTime(20);   // a touch's click comes a little after its way up
    expect(then).not.toHaveBeenCalled();
    page.addEventListener("click", () => expect(then).not.toHaveBeenCalled(), { once: true });
    press(page, "click");
    expect(then).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(then).toHaveBeenCalledOnce();
    press(page, "pointerup", "click"); vi.advanceTimersByTime(5000);
    expect(then).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });
  it("starts the wait over when a second press begins (a double tap)", () => {
    vi.useFakeTimers();
    const page = new EventTarget(), then = vi.fn();
    afterThePress(then, page);
    press(page, "pointerup"); vi.advanceTimersByTime(200);
    press(page, "pointerdown"); vi.advanceTimersByTime(5000);
    expect(then).not.toHaveBeenCalled();
    press(page, "pointerup", "click"); vi.advanceTimersByTime(1);
    expect(then).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });
  it("comes after a drag or a scroll too, which end without a click, and never while the pointer is down", () => {
    vi.useFakeTimers();
    for (const end of ["pointerup", "pointercancel"]) {
      const page = new EventTarget(), then = vi.fn();
      afterThePress(then, page);
      vi.advanceTimersByTime(60_000);
      expect(then, end).not.toHaveBeenCalled();
      press(page, end); vi.advanceTimersByTime(1000);
      expect(then, end).toHaveBeenCalledOnce();
    }
    vi.useRealTimers();
  });
});
