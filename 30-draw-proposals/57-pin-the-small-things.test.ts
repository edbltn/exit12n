import { describe, expect, it } from "vitest";
import { PIN_BELOW_PX, isTap, pinKey, pxPerMetre, showsPin } from "./57-pin-the-small-things";

describe("a pin for a thing too small to see", () => {
  // the phone profile: a 659 px tall view, the rig's 35° vertical field of view
  const H = 659, FOV = 35;
  it("measures how many pixels a metre is at a distance", () => {
    expect(pxPerMetre(100, FOV, H)).toBeCloseTo(H / (2 * 100 * Math.tan((FOV * Math.PI) / 360)), 6);
    expect(pxPerMetre(50, FOV, H)).toBeCloseTo(2 * pxPerMetre(100, FOV, H), 6);
  });
  it("pins a fountain from where the app lands after placing it (140 m), and not up close", () => {
    expect(showsPin(1.5, 140, FOV, H)).toBe(true); // about 8 px: nothing else shows it
    expect(showsPin(1.5, 650, FOV, H)).toBe(true); // the first view
    expect(showsPin(1.5, 6, FOV, H)).toBe(false); // standing next to it, the object is plain
  });
  it("pins a court from the whole map, and not from a street away", () => {
    expect(showsPin(30, 2300, FOV, H)).toBe(true);
    expect(showsPin(30, 120, FOV, H)).toBe(false);
  });
  it("is the same pin until the thing changes", () => {
    const s = { typeId: "drinking-fountain", color: "#24ca21", widthM: 1.5, lengthM: null, coords: [[10, 20, 3]] } as never;
    expect(pinKey(s)).toBe(pinKey({ ...(s as object), votes: [] } as never));
    expect(pinKey(s)).not.toBe(pinKey({ ...(s as object), coords: [[11, 20, 3]] } as never));
    expect(PIN_BELOW_PX).toBeGreaterThan(20);
  });
});

// The review of 2026-11-16: a pin is a button over the map, so a drag that began on one did not move the map and a pinch
// on pins zoomed the page. A press on a pin now goes to the camera like any press on the map, and the pin tells a tap
// from the rest itself.
describe("a press on a pin that is let go where it went down is a tap", () => {
  const down = { x: 100, y: 200, alone: true };
  it("is a tap when the finger has not left the slop, and no second finger came", () => {
    expect(isTap(down, { x: 100, y: 200, type: "pointerup" }, 10)).toBe(true);
    expect(isTap(down, { x: 106, y: 208, type: "pointerup" }, 10)).toBe(true); // 10 px away, at the edge of it
  });
  it("is the map's (a pan) once it has moved further", () => {
    expect(isTap(down, { x: 100, y: 215, type: "pointerup" }, 10)).toBe(false);
    expect(isTap(down, { x: 160, y: 200, type: "pointerup" }, 10)).toBe(false);
  });
  it("is the map's (a pinch) when another finger was down with it, however still it was held", () => {
    expect(isTap({ ...down, alone: false }, { x: 100, y: 200, type: "pointerup" }, 10)).toBe(false);
  });
  it("is nothing when the touch was taken away (a cancel)", () => {
    expect(isTap(down, { x: 100, y: 200, type: "pointercancel" }, 10)).toBe(false);
  });
});
