import { describe, expect, it } from "vitest";
import { SKIRT, skirtGeometry, boardSkirtForArea } from "./32-edge-the-board";
import type { XY } from "./25-mark-the-region";

describe("the board's skirt", () => {
  const square: XY[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
  const geo = skirtGeometry([square], (x) => x / 10, -30, 2);
  const pos = geo.getAttribute("position"), nrm = geo.getAttribute("normal");
  it("hangs from the ground at the outline down to the bottom, every 2 m or less", () => {
    expect(pos.count).toBe(2 * 20);
    for (let k = 0; k < pos.count; k += 2) {
      expect(pos.getY(k)).toBeCloseTo(pos.getX(k) / 10 + SKIRT.liftM, 6);
      expect(pos.getY(k + 1)).toBe(-30);
    }
  });
  it("faces out of the board whichever way the ring winds", () => {
    for (const ring of [square, [...square].reverse()]) {
      const g = skirtGeometry([ring], () => 0, -30, 2), p = g.getAttribute("position"), n = g.getAttribute("normal");
      for (let k = 0; k < p.count; k++) expect(n.getX(k) * (p.getX(k) - 5) + n.getZ(k) * (p.getZ(k) + 5)).toBeGreaterThan(0);
    }
    expect(nrm.count).toBe(pos.count);
  });
});

it("omits the cut-edge skirt on Exit 12N and keeps Riverside's", () => {
  const ring: XY[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
  expect(boardSkirtForArea("", [ring], () => 0, -5)).toBeNull();
  expect(boardSkirtForArea("riverside-85-120", [ring], () => 0, -5)?.name).toBe("skirt");
});
