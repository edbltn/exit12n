import { describe, expect, it } from "vitest";
import { WAYPOINT_GRAB_PX, pressOnOf, releasedWithoutADrag, routeAPress, toggledByATap, waypointUnder, type PathOnScreen, type PressFacts, type PressUnder } from "./46-route-a-press";

const facts = (over: Partial<PressFacts> = {}): PressFacts => ({ mode: "select", severalMode: false, modifier: false, pointer: "mouse", on: "empty", ...over });

describe("what a press on the map does", () => {
  for (const pointer of ["mouse", "touch"] as const) {
    describe(`with a ${pointer}`, () => {
      it("moves a placed object of mine, selected or not (a drag on it carries it; a tap only selects)", () => {
        expect(routeAPress(facts({ pointer, on: "mine" }))).toBe("move");
        expect(routeAPress(facts({ pointer, on: "mine-selected" }))).toBe("move");
      });
      it("pans the map from empty ground, from someone else's object and from a thing already there", () => {
        expect(routeAPress(facts({ pointer, on: "empty" }))).toBe("camera");
        expect(routeAPress(facts({ pointer, on: "theirs" }))).toBe("camera");
        expect(routeAPress(facts({ pointer, on: "theirs-selected" }))).toBe("camera");
      });
      it("leaves the body of a path not selected to the camera (the map pans across it, 11/21)", () => {
        expect(routeAPress(facts({ pointer, on: "line" }))).toBe("camera");
      });
      it("gives a press on a waypoint (an end or a bend) of a path I may reshape to the reshape, selected or not (Eric, 11/23)", () => {
        expect(routeAPress(facts({ pointer, on: "waypoint" }))).toBe("reshape");
      });
      it("gives a press on the selected path's body to the reshape: it bends there, as its cue says", () => {
        expect(routeAPress(facts({ pointer, on: "line-selected" }))).toBe("reshape");
      });
      it("gives a press on a box handle to the handle (it resizes or turns; nothing else does)", () => {
        expect(routeAPress(facts({ pointer, on: "handle" }))).toBe("handle");
      });
      it("draws the white selection box in Select several, wherever the press lands", () => {
        for (const on of ["empty", "mine", "mine-selected", "theirs", "line", "line-selected", "waypoint", "handle"] as const) expect(routeAPress(facts({ pointer, on, severalMode: true }))).toBe("box");
      });
    });
  }
  it("draws the selection box for Shift, Ctrl or Cmd held in Select, over an object too", () => {
    for (const on of ["empty", "mine", "mine-selected", "theirs"] as const) expect(routeAPress(facts({ on, modifier: true }))).toBe("box");
  });
  it("is not this module's outside Select: Place and Draw path decide their own presses", () => {
    expect(routeAPress(facts({ mode: "place", on: "mine" }))).toBe("camera");
    expect(routeAPress(facts({ mode: "path", on: "mine-selected" }))).toBe("camera");
  });
});

const mineP: PressUnder = { id: "a", kind: "point", mine: true }, theirsP: PressUnder = { id: "b", kind: "point", mine: false }, lineP: PressUnder = { id: "c", kind: "line", mine: true };
const theirLineP: PressUnder = { id: "d", kind: "line", mine: false };

describe("what a press is on, the pin first", () => {
  it("is empty with no pin and no body", () => { expect(pressOnOf(null, null, null)).toBe("empty"); });
  it("names the body's proposal: mine (selected or not), theirs (selected or not), a path", () => {
    expect(pressOnOf(null, mineP, null)).toBe("mine");
    expect(pressOnOf(null, mineP, "a")).toBe("mine-selected");
    expect(pressOnOf(null, theirsP, "z")).toBe("theirs");
    expect(pressOnOf(null, theirsP, "b")).toBe("theirs-selected");
    expect(pressOnOf(null, lineP, null)).toBe("line");
  });
  it("takes the pin's proposal over the body under it, as a click does (the pin stands above the object)", () => {
    expect(pressOnOf(mineP, theirsP, null)).toBe("mine");
    expect(pressOnOf(theirsP, mineP, null)).toBe("theirs");
    expect(pressOnOf(mineP, null, "a")).toBe("mine-selected");
  });
  it("names the selected path's body apart (it bends), a path not selected or not mine to reshape is plain line (it pans)", () => {
    expect(pressOnOf(null, lineP, "c")).toBe("line-selected");
    expect(pressOnOf(null, lineP, "z")).toBe("line");
    expect(pressOnOf(null, theirLineP, "d")).toBe("line");
  });
  it("takes a waypoint under the press before a pin or a body there: the waypoint's drag has priority (Eric, 11/23)", () => {
    expect(pressOnOf(null, null, null, "c")).toBe("waypoint");
    expect(pressOnOf(mineP, null, null, "c")).toBe("waypoint");
    expect(pressOnOf(theirsP, mineP, "a", "c")).toBe("waypoint");
    expect(pressOnOf(null, lineP, null, "c")).toBe("waypoint");
  });
  it("sends a press on my object's pin to the move, like its body, in both pointer kinds", () => {
    for (const pointer of ["mouse", "touch"] as const) expect(routeAPress(facts({ pointer, on: pressOnOf(mineP, null, null) }))).toBe("move");
  });
});

describe("what a tap in Select several toggles where several drawings lie (a crowd's pin, an object on a path)", () => {
  it("is nothing where nothing lies", () => { expect(toggledByATap([], [])).toEqual([]); });
  it("toggles the one drawing there, in or out, whatever its kind", () => {
    expect(toggledByATap(["bench"], [])).toEqual(["bench"]);
    expect(toggledByATap(["bench"], ["bench"])).toEqual(["bench"]);
    expect(toggledByATap(["lane"], ["x"])).toEqual(["lane"]);
  });
  it("takes the next one not yet selected, so a path and the bench beside it are both reached by taps on one pin", () => {
    // the crowd's pin shows the path (its lead); the bench stands in it
    expect(toggledByATap(["lane", "bench"], [])).toEqual(["lane"]);
    expect(toggledByATap(["lane", "bench"], ["lane"])).toEqual(["bench"]);
    expect(toggledByATap(["lane", "bench"], ["bench"])).toEqual(["lane"]);
    expect(toggledByATap(["bench", "lane", "tree"], ["bench", "tree"])).toEqual(["lane"]);
  });
  it("takes the first out once every one there is in, and names none of the rest of the selection", () => {
    expect(toggledByATap(["lane", "bench"], ["lane", "bench"])).toEqual(["lane"]);
    expect(toggledByATap(["lane", "bench"], ["other", "bench", "lane"])).toEqual(["lane"]);
  });
});

/** A path on screen: its waypoints in client pixels (null: behind the camera). */
const path = (id: string, pts: ([number, number] | null)[], selected = false): PathOnScreen => ({ id, selected, waypoints: pts.map((p) => (p ? { x: p[0], y: p[1] } : null)) });

describe("which waypoint a press lands on (a path I may reshape: its ends and its bends)", () => {
  const lane = path("lane", [[100, 100], [200, 100], [300, 180]]);
  it("is a fingertip's radius on a touch screen and a node circle's with a mouse", () => {
    expect(WAYPOINT_GRAB_PX.touch).toBeGreaterThanOrEqual(22); // the end circles' 44 px hit area, halved
    expect(WAYPOINT_GRAB_PX.mouse).toBeGreaterThanOrEqual(9); // the 18 px node circle, halved
  });
  it("finds an end or a bend pressed a few pixels off its dot, with a mouse and with a finger", () => {
    for (const pointer of ["mouse", "touch"] as const) {
      expect(waypointUnder({ x: 104, y: 103 }, [lane], pointer)).toEqual({ id: "lane", index: 0 });
      expect(waypointUnder({ x: 196, y: 106 }, [lane], pointer)).toEqual({ id: "lane", index: 1 });
      expect(waypointUnder({ x: 300, y: 172 }, [lane], pointer)).toEqual({ id: "lane", index: 2 });
    }
  });
  it("gives a finger more room than a mouse: 16 px off the dot is the waypoint's for a finger, the map's for a mouse", () => {
    expect(waypointUnder({ x: 116, y: 100 }, [lane], "touch")).toEqual({ id: "lane", index: 0 });
    expect(waypointUnder({ x: 116, y: 100 }, [lane], "mouse")).toBeNull();
  });
  it("is none between waypoints (the body) or far from them", () => {
    expect(waypointUnder({ x: 150, y: 100 }, [lane], "touch")).toBeNull();
    expect(waypointUnder({ x: 600, y: 600 }, [lane], "mouse")).toBeNull();
  });
  it("takes the nearest of several in reach, the selected path's first", () => {
    const short = path("short", [[110, 100], [110, 160]]);
    expect(waypointUnder({ x: 108, y: 100 }, [lane, short], "touch")).toEqual({ id: "short", index: 0 });
    expect(waypointUnder({ x: 103, y: 100 }, [lane, short], "touch")).toEqual({ id: "lane", index: 0 });
    expect(waypointUnder({ x: 103, y: 100 }, [lane, { ...short, selected: true }], "touch")).toEqual({ id: "short", index: 0 });
  });
  it("skips a waypoint behind the camera", () => {
    expect(waypointUnder({ x: 100, y: 100 }, [path("p", [null, [400, 400]])], "touch")).toBeNull();
  });
});

describe("a press on a path let go without a drag", () => {
  it("only selects a path that was not selected: a tap on its bend does not remove the bend", () => {
    for (const kind of ["move", "move-start", "move-end", "bend"] as const) expect(releasedWithoutADrag(kind, false)).toBe("click");
  });
  it("on the selected path: a bend is removed, an end does nothing, a press on its body is a click", () => {
    expect(releasedWithoutADrag("move", true)).toBe("reshape-ends");
    expect(releasedWithoutADrag("move-start", true)).toBe("reshape-ends");
    expect(releasedWithoutADrag("move-end", true)).toBe("reshape-ends");
    expect(releasedWithoutADrag("bend", true)).toBe("click");
  });
});
