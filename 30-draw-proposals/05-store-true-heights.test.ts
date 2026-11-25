import { describe, expect, it } from "vitest";
import { MemoryStore, type Submission } from "@vote-on-proposals/20-describe-a-submission";
import { liftTheDrawing, storeTrueHeights } from "./05-store-true-heights";

const lift = (x: number, y: number) => 0.1 * x + 0.05 * y;
const line = (): Submission => ({
  id: "abcdefgh-1", kind: "line", typeId: "bike-lane", widthM: 2, color: "#336699", authorId: "me", votes: [], createdAt: 1,
  coords: [[10, 20, 5], [30, 40, 6]], waypoints: [[10, 20, 5], [30, 40, 6]],
} as unknown as Submission);

describe("the store keeps measured heights", () => {
  it("moves every height by the lift there, and back exactly", () => {
    const s = line();
    const up = liftTheDrawing(s, lift, 1);
    expect(up.coords[0]).toEqual([10, 20, 5 + 2]);
    expect(up.waypoints![1]![2]).toBeCloseTo(6 + 5, 9);
    expect(liftTheDrawing(up, lift, -1).coords).toEqual(s.coords);
    expect(s.coords[0]![2]).toBe(5); // the drawing given is not changed
  });
  it("writes measured heights and reads drawn ones", async () => {
    const inner = new MemoryStore("me");
    const store = storeTrueHeights(inner, lift);
    const drawn = liftTheDrawing(line(), lift, 1); // as the page has it: on the stretched ground
    const back = await store.add(drawn);
    expect(back.coords[1]![2]).toBeCloseTo(drawn.coords[1]![2], 9);
    const kept = (await inner.list())[0]!;
    expect(kept.coords).toEqual(line().coords);
    expect((await store.list())[0]!.coords[0]![2]).toBeCloseTo(7, 9);
  });
  it("is the store itself when nothing is lifted", () => {
    const inner = new MemoryStore("me");
    expect(storeTrueHeights(inner, null)).toBe(inner);
  });
});
