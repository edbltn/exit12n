import { describe, expect, it } from "vitest";
import type { XY } from "./54-shape-the-slabs";
import { coveredByDecks, deckProfile } from "./58-raise-the-decks";

const square: XY[] = [[0, 0], [10, 0], [10, 10], [0, 10]];

describe("deck overlap", () => {
  it("drops an OSM way that runs over a scanned deck, keeps one that does not", () => {
    expect(coveredByDecks([[-20, 5], [30, 5]], [square])).toBe(true);
    expect(coveredByDecks([[-20, 50], [30, 50]], [square])).toBe(false);
  });
});

describe("deckProfile", () => {
  it("pins the ends to the ground and lifts the middle clear of a dip", () => {
    const deck = deckProfile([5, 0, 5], [20, 20], "rail");
    expect(deck[0]).toBe(5);
    expect(deck[2]).toBe(5);
    expect(deck[1]).toBeGreaterThanOrEqual(5.5);
  });
});
