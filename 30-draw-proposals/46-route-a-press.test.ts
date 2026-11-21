import { describe, expect, it } from "vitest";
import { pressOnOf, routeAPress, type PressFacts, type PressUnder } from "./46-route-a-press";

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
      it("leaves a line's body to the camera (a line is reshaped at its own waypoints)", () => {
        expect(routeAPress(facts({ pointer, on: "line" }))).toBe("camera");
      });
      it("gives a press on a box handle to the handle (it resizes or turns; nothing else does)", () => {
        expect(routeAPress(facts({ pointer, on: "handle" }))).toBe("handle");
      });
      it("draws the white selection box in Select several, wherever the press lands", () => {
        for (const on of ["empty", "mine", "mine-selected", "theirs", "line", "handle"] as const) expect(routeAPress(facts({ pointer, on, severalMode: true }))).toBe("box");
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
  it("sends a press on my object's pin to the move, like its body, in both pointer kinds", () => {
    for (const pointer of ["mouse", "touch"] as const) expect(routeAPress(facts({ pointer, on: pressOnOf(mineP, null, null) }))).toBe("move");
  });
});
