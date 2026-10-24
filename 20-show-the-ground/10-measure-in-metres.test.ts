import { describe, expect, it } from "vitest";
import { LocalMetres } from "./10-measure-in-metres";

describe("LocalMetres", () => {
  const lm = new LocalMetres({ lat: 40.81765, lon: -73.961037 });
  it("maps the origin to 0,0 and round-trips", () => {
    expect(lm.toLocal(40.81765, -73.961037)).toEqual([0, 0, 0]);
    const p = lm.toLatLon(123.4, -56.7);
    const back = lm.toLocal(p.lat, p.lon, 9);
    expect(back[0]).toBeCloseTo(123.4, 6);
    expect(back[1]).toBeCloseTo(-56.7, 6);
    expect(back[2]).toBe(9);
  });
  it("has 1 m north ≈ 1/111320 degree and east shorter by cos(lat)", () => {
    const [x, y] = lm.toLocal(40.81765 + 1 / 111_320, -73.961037 + 1 / 111_320);
    expect(y).toBeCloseTo(1, 6);
    expect(x).toBeCloseTo(Math.cos((40.81765 * Math.PI) / 180), 6);
  });
});
