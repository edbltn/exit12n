import { describe, expect, it } from "vitest";
import { pickWhereTheFigureStands } from "./16-place-where-the-figure-stands";

const ground = {
  toLatLon: (x: number, y: number) => ({ lat: 40 + y / 1e5, lon: -74 + x / 1e5 }),
  heightAt: (x: number, y: number) => x / 10 + y / 100,
  tierAt: (x: number, _y: number) => (Math.abs(x) <= 100 ? 0 : x <= 150 ? 1 : 2) as 0 | 1 | 2,
};

describe("Place here puts it where the blue figure stands (Eric, 11/21)", () => {
  it("is the figure's own spot, with no location asked for", () => {
    const p = pickWhereTheFigureStands({ x: 40, y: 200 }, ground);
    expect(p).toMatchObject({ x: 40, y: 200, tier: 0, inRegion: true, lat: 40 + 200 / 1e5, lon: -74 + 40 / 1e5, z: 6 });
  });
  it("the board's rim still counts, as for a tap", () => {
    expect(pickWhereTheFigureStands({ x: 120, y: 0 }, ground)).toMatchObject({ tier: 1, inRegion: true });
  });
  it("a figure outside the editable area is outside, for the usual refusal", () => {
    expect(pickWhereTheFigureStands({ x: 500, y: 0 }, ground)).toMatchObject({ tier: 2, inRegion: false });
  });
});
