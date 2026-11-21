import { expect, it } from "vitest";
import { boardPlaceNames } from "./60-outline-the-site";
it("omits a place whose anchor lies off the board", () => {
  expect(boardPlaceNames([{ name: "Sakura Park", x: 1, y: 1 }, { name: "Grant's Tomb", x: -1, y: 1 }], (x) => x > 0)).toEqual([{ name: "Sakura Park", x: 1, y: 1 }]);
});
it("drops long or already ellipsised labels rather than drawing a truncated name", () => {
  const names = ["Columbia University, Manhattanville", "Columbia University, Manhat…", "Columbia...", "Sakura Park"];
  expect(boardPlaceNames(names.map((name) => ({ name, x: 0, y: 0 })), () => true).map((p) => p.name)).toEqual(["Sakura Park"]);
});
