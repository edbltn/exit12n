import { describe, expect, it } from "vitest";
import { typeColor } from "@vote-on-proposals/12-group-the-types";
import { glslColour, palette, toSun } from "./38-choose-the-palette";

/** Every string in the palette that should be a colour. */
function hexes(o: unknown, path = "palette"): [string, string][] {
  if (typeof o === "string") return [[path, o]];
  if (o && typeof o === "object") return Object.entries(o).flatMap(([k, v]) => hexes(v, `${path}.${k}`));
  return [];
}

describe("palette", () => {
  it("is all #rrggbb colours", () => {
    for (const [path, hex] of hexes(palette)) expect(hex, path).toMatch(/^#[0-9a-f]{6}$/);
  });
  it("keeps the courts drawn on the map their own colours, which the court presets no longer take (they take the Players' colour, 2026-11-23)", () => {
    expect(typeColor("tennis-court")).not.toBe(palette.ground.courts.tennis);
    expect(typeColor("basketball-court")).not.toBe(palette.ground.courts.basketball);
  });
  it("puts the sun 35° up, west by north", () => {
    const [x, y, z] = toSun();
    expect(Math.hypot(x, y, z)).toBeCloseTo(1, 9);
    expect((Math.asin(y) * 180) / Math.PI).toBeCloseTo(palette.light.sun.elevationDeg, 9);
    expect(x).toBeLessThan(0); // west
    expect(z).toBeLessThan(0); // north (the scene's z points south)
  });
  it("draws the rails: grey ballast, dark steel and ties, the tunnel's course a faint dark grey", () => {
    const { rail, railTunnel } = palette;
    for (const hex of [rail.ballast, rail.steel, rail.tie, railTunnel.colour]) expect(hex).toMatch(/^#[0-9a-f]{6}$/);
    const value = (hex: string) => [1, 3, 5].reduce((s, i) => s + parseInt(hex.slice(i, i + 2), 16), 0) / 3;
    expect(value(rail.steel)).toBeLessThan(value(rail.tie));
    expect(value(rail.tie)).toBeLessThan(value(rail.ballast));
    expect(value(railTunnel.colour)).toBeLessThan(110);
    expect(railTunnel.alpha).toBe(0.4);
  });
  it("writes a colour as raw GLSL", () => {
    expect(glslColour("#00c4d4")).toBe("vec3(0.0000, 0.7686, 0.8314)");
  });
});
