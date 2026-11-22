import { describe, expect, it } from "vitest";
import { hereAtTheFigure, sayHere, type HereBoard } from "./24-find-where-here-is";

// a board 200 m square, its corner at the origin
const board: HereBoard = { contains: (x, y) => x >= 0 && x <= 200 && y >= 0 && y <= 200 };

describe("where here is (Eric, 11/21: the blue figure, with no location asked, as Place here does)", () => {
  it("is the spot the blue figure stands on when that is on the editable board", () => {
    expect(hereAtTheFigure({ x: 80, y: 120 }, board)).toEqual({ kind: "figure", at: [80, 120] });
    expect(hereAtTheFigure({ x: 0, y: 200 }, board)).toEqual({ kind: "figure", at: [0, 200] });
  });
  it("is nowhere when the figure stands off the board, and the line says what to do", () => {
    const h = hereAtTheFigure({ x: 240, y: 80 }, board);
    expect(h).toEqual({ kind: "outside" });
    expect(sayHere(h)).toBe("The blue figure is outside the editable area: move the map onto the park, then say it again");
  });
  it("says nothing when it is the figure's spot, and why when the page cannot say", () => {
    expect(sayHere({ kind: "figure", at: [1, 1] })).toBeNull();
    expect(sayHere({ kind: "off", why: "unavailable" })).toBe("Could not find where you are: tap the map instead");
  });
});
