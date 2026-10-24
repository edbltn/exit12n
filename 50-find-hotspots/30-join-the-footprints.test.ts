import { describe, expect, it } from "vitest";
import { DEFAULT_OPTIONS } from "./05-define-the-contract";
import { weighSubmissions } from "./10-weigh-submissions";
import { stampAll } from "./20-stamp-footprints";
import { joinFootprints } from "./30-join-the-footprints";
import { ln, pt } from "./check-it-works/10-build-test-submissions";

describe("join footprints", () => {
  it("joins footprints that touch, even corner to corner, and keeps apart ones with a gap", () => {
    const subs = [
      pt("a", 0, 0, { widthM: 4, shape: "square" }),
      pt("b", 4, 4, { widthM: 4, shape: "square" }), // corner to corner with a
      ln("c", 10, -20, 10, 20, { widthM: 2 }), // a gap of 3 m from b
      pt("d", 10, 0, { widthM: 3 }), // on c
    ];
    const o = { ...DEFAULT_OPTIONS, bounds: { minX: -10, minY: -30, maxX: 30, maxY: 30 } };
    const { items } = weighSubmissions(subs, o);
    const p = joinFootprints(stampAll(items, o));
    const of = (id: string) => p.itemPatch[items.findIndex((it) => it.sub.id === id)]!;
    expect(p.count).toBe(2);
    expect(of("a")).toBe(of("b"));
    expect(of("c")).toBe(of("d"));
    expect(of("a")).not.toBe(of("c"));
  });
  it("leaves a drawing outside the grid in no patch", () => {
    const o = { ...DEFAULT_OPTIONS, bounds: { minX: 0, minY: 0, maxX: 10, maxY: 10 } };
    const { items } = weighSubmissions([pt("in", 5, 5), pt("out", 50, 50)], o);
    const p = joinFootprints(stampAll(items, o));
    expect(Array.from(p.itemPatch)).toEqual([0, -1]);
  });
});
