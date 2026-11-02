import { describe, expect, it } from "vitest";
import { handleSizes } from "./50-paint-the-drawings";

describe("the selection box's handles fit the pointer (F-13)", () => {
  it("on a touch screen: a 32 px corner and stem in a 44 px hit area (Apple's least target)", () => {
    for (const kind of ["corner", "rotate"] as const) expect(handleSizes(kind, true)).toEqual({ facePx: 32, hitPx: 44 });
  });
  it("with a mouse: the small corners (12 px) and stem (16 px) as before, hit where they are drawn", () => {
    expect(handleSizes("corner", false)).toEqual({ facePx: 12, hitPx: 12 });
    expect(handleSizes("rotate", false)).toEqual({ facePx: 16, hitPx: 16 });
  });
});
