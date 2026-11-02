import { describe, expect, it } from "vitest";
import { WIDER_STEP, fadeTheWider, footprintsOverlap } from "./49-fade-the-wider";

type Row = Parameters<typeof fadeTheWider>[0][number];
const dot = (id: string, x: number, widthM: number, typeId = "add-tree"): Row => ({ id, kind: "point", typeId, widthM, coords: [[x, 0, 0]] });
const lane = (id: string, widthM: number, dy = 0, typeId = "add-bike-lane"): Row => ({ id, kind: "line", typeId, widthM, coords: [[0, dy, 0], [50, dy, 0], [80, dy + 30, 0]] });

describe("wider overlapping proposals paint fainter", () => {
  it("steps by at most 0.6 per wider width", () => {
    expect(WIDER_STEP).toBeLessThanOrEqual(0.6);
  });

  it("leaves a lone drawing, and drawings that do not overlap, at full strength", () => {
    const f = fadeTheWider([dot("a", 0, 4), dot("b", 20, 8)]);
    expect([f.get("a"), f.get("b")]).toEqual([1, 1]);
  });

  it("fades a wider fork of a lane under the narrow one, and a wider one again", () => {
    const f = fadeTheWider([lane("wide", 6, 0.5), lane("narrow", 3), lane("widest", 10, -1)]);
    expect(f.get("narrow")).toBe(1);
    expect(f.get("wide")).toBeCloseTo(WIDER_STEP);
    expect(f.get("widest")).toBeCloseTo(WIDER_STEP * WIDER_STEP);
  });

  it("ranks by width, not by order or votes, and gives equal widths the same strength", () => {
    const f = fadeTheWider([dot("w1", 1, 8), dot("n1", 0, 4), dot("n2", 2, 4)]);
    expect([f.get("n1"), f.get("n2"), f.get("w1")]).toEqual([1, 1, WIDER_STEP]);
  });

  it("only compares proposals of the same type", () => {
    const f = fadeTheWider([dot("tree", 0, 4), dot("bench", 0, 8, "add-bench")]);
    expect([f.get("tree"), f.get("bench")]).toEqual([1, 1]);
  });

  it("ranks across a chain of overlaps: narrow under medium under wide", () => {
    // n overlaps m, m overlaps w, n does not reach w
    const f = fadeTheWider([dot("n", 0, 2), dot("m", 2.5, 4), dot("w", 7, 6)]);
    expect([f.get("n"), f.get("m"), f.get("w")]).toEqual([1, WIDER_STEP, WIDER_STEP * WIDER_STEP]);
  });

  it("tests overlap by plan distance against the half-widths, for dots and lines", () => {
    expect(footprintsOverlap(dot("a", 0, 4), dot("b", 3.9, 4))).toBe(true);
    expect(footprintsOverlap(dot("a", 0, 4), dot("b", 4.1, 4))).toBe(false);
    expect(footprintsOverlap(lane("l", 2), dot("d", 25, 4, "add-bike-lane"))).toBe(true); // on the line
    expect(footprintsOverlap(lane("l", 2, 10), dot("d", 25, 4, "add-bike-lane"))).toBe(false);
    // two lines that cross have distance 0 even with no vertex near the other
    const cross: Row = { id: "x", kind: "line", typeId: "add-bike-lane", widthM: 1, coords: [[25, -40, 0], [25, 40, 0]] };
    expect(footprintsOverlap(lane("l", 1), cross)).toBe(true);
  });
});

describe("the same rule over overlaps the caller names", () => {
  it("ranks the joined set by width and ignores joins across types", () => {
    const rows = [dot("n", 0, 2), dot("w", 50, 6), dot("other", 0, 9, "add-bench")];
    const f = fadeTheWider(rows, (join) => { join(0, 1); join(0, 2); });
    expect([f.get("n"), f.get("w"), f.get("other")]).toEqual([1, WIDER_STEP, 1]);
  });
});
