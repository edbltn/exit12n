import { describe, expect, it } from "vitest";
import { pixelRatios } from "./77-mobile-render";

describe("pixelRatios", () => {
  it("keeps the desktop cap and lowers only a coarse pointer", () => {
    expect(pixelRatios(3, false)).toEqual({ rest: 1.5, moving: 1.125 });
    expect(pixelRatios(3, true)).toEqual({ rest: 1.25, moving: 0.9375 });
  });

  it("never raises a low-density display", () => {
    expect(pixelRatios(1, false)).toEqual({ rest: 1, moving: 0.75 });
    expect(pixelRatios(1, true)).toEqual({ rest: 1, moving: 0.75 });
  });
});
