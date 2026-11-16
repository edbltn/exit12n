import { describe, expect, it } from "vitest";
import { FAR_OUTSIDE_M, MAX_FIX_ERROR_M, hereFrom, sayHere, type HereBoard } from "./24-find-where-here-is";

// a board 200 m square, its corner at the origin; a fix's lat/lon are read as metres east and north of it
const board: HereBoard = {
  toLocal: (lat, lon) => [lon, lat],
  contains: (x, y) => x >= 0 && x <= 200 && y >= 0 && y <= 200,
  nearestInside: (x, y) => {
    const cx = Math.min(200, Math.max(0, x)), cy = Math.min(200, Math.max(0, y));
    return { x: Math.min(198, Math.max(2, cx)), y: Math.min(198, Math.max(2, cy)), outsideM: Math.hypot(x - cx, y - cy) };
  },
};
const fix = (lat: number, lon: number, accuracyM = 8) => ({ fix: { lat, lon, accuracyM } });

describe("where here is", () => {
  it("is the phone's own position when it is inside the map", () => {
    expect(hereFrom(fix(120, 80), board)).toEqual({ kind: "gps", at: [80, 120] });
  });
  it("is the nearest point inside, with how far out he is, when he is just outside", () => {
    const h = hereFrom(fix(240, 80), board);
    expect(h).toMatchObject({ kind: "edge", at: [80, 198] });
    expect(h.kind === "edge" && h.outsideM).toBeCloseTo(40, 5);
  });
  it("is nowhere when he is more than a few hundred metres out", () => {
    const h = hereFrom(fix(200 + FAR_OUTSIDE_M + 10, 100), board);
    expect(h).toMatchObject({ kind: "far" });
    expect(sayHere(h)).toMatch(/too far from the map/i);
  });
  it("is nowhere when location is off, refused or too vague, in the words the Add menu uses", () => {
    expect(hereFrom({ error: "denied" }, board)).toEqual({ kind: "off", why: "denied" });
    expect(sayHere({ kind: "off", why: "denied" })).toBe("Location is off for this page: tap the map where you are instead");
    expect(sayHere({ kind: "off", why: "unavailable" })).toBe("Could not find where you are: tap the map instead");
    const vague = hereFrom(fix(100, 100, MAX_FIX_ERROR_M + 1), board);
    expect(vague).toEqual({ kind: "off", why: "vague", accuracyM: MAX_FIX_ERROR_M + 1 });
    expect(sayHere(vague)).toBe(`Your phone cannot tell where you are to better than ${MAX_FIX_ERROR_M + 1} m: tap the map where you are instead`);
  });
  it("says it when the place is the map's edge, and nothing when it is where he stands", () => {
    expect(sayHere({ kind: "gps", at: [1, 1] })).toBeNull();
    expect(sayHere({ kind: "edge", at: [1, 1], outsideM: 40 })).toBe("You are just outside the map: placed at its edge");
  });
});
