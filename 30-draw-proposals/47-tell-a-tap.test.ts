import { describe, expect, it } from "vitest";
import { TAP, openAddAt, pressIs, tapDoes, type TapFacts } from "./47-tell-a-tap";

describe("a tap or a drag", () => {
  it("is a tap when the press stays within the click's few pixels and is let go soon", () => {
    expect(pressIs({ pointer: "mouse", movedPx: 0, ms: 120, fingers: 1 })).toBe("tap");
    expect(pressIs({ pointer: "mouse", movedPx: TAP.mouseSlopPx, ms: 300, fingers: 1 })).toBe("tap");
    expect(pressIs({ pointer: "touch", movedPx: TAP.touchSlopPx, ms: 300, fingers: 1 })).toBe("tap");
  });
  it("is a drag once it has moved past the slop, even if it came back to where it began", () => {
    expect(pressIs({ pointer: "mouse", movedPx: TAP.mouseSlopPx + 1, ms: 100, fingers: 1 })).toBe("drag");
    // a finger wanders more than a mouse: 8 px is still a tap for a finger, a drag for a mouse
    expect(pressIs({ pointer: "touch", movedPx: 8, ms: 100, fingers: 1 })).toBe("tap");
    expect(pressIs({ pointer: "mouse", movedPx: 8, ms: 100, fingers: 1 })).toBe("drag");
    expect(pressIs({ pointer: "touch", movedPx: TAP.touchSlopPx + 1, ms: 100, fingers: 1 })).toBe("drag");
  });
  it("is a long press, not a tap, when held past the tap's time", () => {
    expect(pressIs({ pointer: "touch", movedPx: 0, ms: TAP.maxMs + 1, fingers: 1 })).toBe("long");
    expect(pressIs({ pointer: "mouse", movedPx: 0, ms: TAP.maxMs + 1, fingers: 1 })).toBe("long");
  });
  it("is a pinch whenever a second finger came down during it, however still the first stayed", () => {
    expect(pressIs({ pointer: "touch", movedPx: 0, ms: 100, fingers: 2 })).toBe("pinch");
    expect(pressIs({ pointer: "touch", movedPx: 40, ms: 900, fingers: 3 })).toBe("pinch");
  });
  it("calls a drag a drag before asking how long it lasted", () => {
    expect(pressIs({ pointer: "mouse", movedPx: 50, ms: 2000, fingers: 1 })).toBe("drag");
  });
});

const facts = (over: Partial<TapFacts> = {}): TapFacts => ({ mode: "select", groupMode: false, on: "nothing", selected: false, openBefore: false, inRegion: true, awaitingSecond: false, ...over });

describe("what a tap on the map does in Select", () => {
  it("opens the Add menu where it landed, on empty ground with nothing selected and nothing open", () => {
    expect(tapDoes(facts())).toBe("open-add");
  });
  it("only deselects while something is selected (the next tap opens Add)", () => {
    expect(tapDoes(facts({ selected: true }))).toBe("deselect");
  });
  it("only closes what was open when it came down (a menu, the list of what lies here)", () => {
    expect(tapDoes(facts({ openBefore: true }))).toBe("close");
    expect(tapDoes(facts({ openBefore: true, selected: true }))).toBe("close");
  });
  it("selects a drawing, a pin or a thing already there, as today", () => {
    for (const on of ["drawing", "pin", "thing"] as const) {
      expect(tapDoes(facts({ on }))).toBe("select");
      expect(tapDoes(facts({ on, selected: true }))).toBe("select");
    }
  });
  it("is refused outside the drawable area (nothing could go there), and on the sky selects nothing", () => {
    expect(tapDoes(facts({ inRegion: false }))).toBe("refuse");
    expect(tapDoes(facts({ on: "sky" }))).toBe("deselect");
  });
  it("toggles in Select several, never opening Add", () => {
    expect(tapDoes(facts({ groupMode: true }))).toBe("toggle");
  });
  it("places as today with an object armed from the bar's Add, and leaves Draw path's presses to it", () => {
    expect(tapDoes(facts({ mode: "place" }))).toBe("place");
    expect(tapDoes(facts({ mode: "path" }))).toBe("none");
  });
  it("puts the second waypoint down wherever the tap lands while a path waits for it, over a drawing too", () => {
    for (const on of ["nothing", "drawing", "pin", "thing"] as const) expect(tapDoes(facts({ mode: "path", awaitingSecond: true, on }))).toBe("second-waypoint");
    expect(tapDoes(facts({ mode: "path", awaitingSecond: true, inRegion: false }))).toBe("refuse");
  });
});

describe("opening Add at the tapped point", () => {
  it("focuses the search in the same call that opens the menu, so a phone's keyboard comes up (iOS asks for the user's gesture)", () => {
    const calls: string[] = [];
    let returned = false;
    openAddAt({ x: 10, y: 20 }, {
      open: (at) => { calls.push(`open ${at.x},${at.y}`); },
      focusSearch: () => { calls.push(returned ? "focus late" : "focus"); },
    });
    returned = true;
    expect(calls).toEqual(["open 10,20", "focus"]);
  });
});
