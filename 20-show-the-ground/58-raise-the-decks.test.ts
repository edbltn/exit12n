import region from "../10-fetch-the-ground/data/region.json";
import scan from "../15-scan-the-structures/data/decks.json";
import { describe, expect, it } from "vitest";
import type { XY } from "./54-shape-the-slabs";
import { coveredByDecks, deckProfile, deckTouchesBoard, bridgeWayTouchesBoard } from "./58-raise-the-decks";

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

it("keeps a deck crossing or containing the board even when its midpoint is outside", () => {
  const board: XY[][] = [[[0,0],[10,0],[10,10],[0,10]]];
  expect(deckTouchesBoard([[-20,4],[2,4],[2,6],[-20,6]], board)).toBe(true);
  expect(deckTouchesBoard([[-20,-20],[20,-20],[20,20],[-20,20]], board)).toBe(true);
  expect(deckTouchesBoard([[-20,20],[-15,20],[-15,25],[-20,25]], board)).toBe(false);
});

it("retains the parkway and rail decks, the Broadway viaduct and the 125th Street station on the rectangle", () => {
  const board = region.neighbourhood.outlines as XY[][];
  const touching = scan.decks.map((d, i) => ({ d, i })).filter(({ d }) => deckTouchesBoard(d.ring as XY[], board));
  // the rectangle board (x12-rect 704ec24, 11/21); deck 3 (the parkway north of the piers) is beyond its north edge
  expect(touching.map(({ i }) => i)).toEqual([0, 4, 5, 12, 21, 22, 23, 24]);
  expect(touching.find(({ i }) => i === 5)!.d.kind).toBe("rail-bridge");
  expect(touching.find(({ i }) => i === 4)!.d.kind).toBe("rail-bridge");
  expect(touching.filter(({ d }) => d.kind === "elevated-station")).toHaveLength(4);
});

it("keeps an OSM ribbon whose width crosses the board edge", () => {
  const board: XY[][] = [[[0,0],[10,0],[10,10],[0,10]]];
  expect(bridgeWayTouchesBoard([[-0.5, 2], [-0.5, 8]], 2, board)).toBe(true);
  expect(bridgeWayTouchesBoard([[-5, 2], [-5, 8]], 2, board)).toBe(false);
});
