import { describe, expect, it } from "vitest";
import { History, type Action } from "./45-remember-the-actions";
import { MAX_SAVED_BYTES, keepLiving, readActions, rowsOf, saveActions, type Recipe, type SavedActions } from "./46-keep-the-actions-through-a-reload";

const none = { id: null };
const recipes: Recipe[] = [
  { t: "place", id: "p1", typeId: "add-bench", before: none },
  { t: "withdraw", id: "p2", dir: 0, before: { id: "p9" } },
  { t: "withdraw", id: "p2", dir: -1, before: none },
  { t: "show", id: "p3", before: none },
  { t: "edit", id: "p4", was: { widthM: 2, label: null }, saved: { widthM: 3, label: "Bench" }, before: none },
  { t: "vote", id: "p5", was: 0, dir: 1 },
  { t: "note", id: "p6", was: null, note: "shade", before: none },
  { t: "thing", thing: { kind: "tree", id: "tree:1", label: "tree", x: 1, y: 2, radiusM: 3 }, was: 0, dir: -1, before: none },
  { t: "link", mineId: "m", targetId: "t", jointId: "j1", had: ["t"], before: [1, 0] },
  { t: "joint", jointId: "j2", ids: ["a", "b"], changed: ["a"], dir: 1 },
  { t: "take", mineId: "m2", targetId: "t2" },
];

/** An entry as a tool builds it: its words, its kind, and the recipe it could be rebuilt from. */
const entry = (label: string, recipe: Recipe | null, more: Partial<Action> = {}): Action => ({ label, ...more, undo: () => "done", redo: () => "done", recipe: () => recipe });

function historyOf(done: Action[], undone: Action[] = []): History {
  const h = new History();
  h.load(done, undone);
  return h;
}
const roundTrip = (s: SavedActions): SavedActions => readActions(JSON.parse(JSON.stringify(s)));

describe("the undo and redo stacks a reload keeps", () => {
  it("round-trips every kind of entry, with its words, kind, ids and fade, in order, on both stacks", () => {
    const done = recipes.map((r, i) => entry(`did ${i}`, r, i === 0 ? { kind: "place", ids: ["p1"], fade: { id: "p1", undo: "out", redo: "in" } } : {}));
    const undone = [entry("undone one", recipes[5]!, { kind: "vote", ids: ["p5"] }), entry("undone two", recipes[10]!)];
    const saved = saveActions(historyOf(done, undone));
    const back = roundTrip(saved);
    expect(back).toEqual(saved);
    expect(back.done.map((a) => a.label)).toEqual(done.map((a) => a.label));
    expect(back.done[0]).toMatchObject({ kind: "place", ids: ["p1"], fade: { id: "p1", undo: "out", redo: "in" } });
    expect(back.done.map((a) => a.recipe)).toEqual(recipes);
    expect(back.undone.map((a) => a.label)).toEqual(["undone one", "undone two"]);
  });

  it("leaves out an entry that cannot be rebuilt (no recipe, or one that says not yet) and keeps the rest in order", () => {
    const h = historyOf([entry("a", recipes[0]!), { label: "no recipe", undo: () => "done", redo: () => "done" }, entry("not yet", null), entry("b", recipes[3]!)]);
    expect(saveActions(h).done.map((a) => a.label)).toEqual(["a", "b"]);
  });

  it("names the rows an entry needs to still be there", () => {
    expect(rowsOf(recipes[0]!)).toEqual(["p1"]);
    expect(rowsOf(recipes[8]!)).toEqual(["m", "t"]);
    expect(rowsOf(recipes[9]!)).toEqual(["a", "b"]);
    expect(rowsOf(recipes[10]!)).toEqual(["m2", "t2"]);
    expect(rowsOf(recipes[7]!)).toEqual([]); // a thing on the board is not a row of the store
  });

  it("drops an entry whose row no longer exists, on either stack, and keeps the others in their order", () => {
    const saved = saveActions(historyOf(
      [entry("one", recipes[0]!), entry("two", recipes[3]!), entry("three", recipes[5]!), entry("thing", recipes[7]!), entry("take", recipes[10]!)],
      [entry("redo one", recipes[4]!), entry("redo two", recipes[6]!)]));
    const rows = new Set(["p1", "p5", "p6", "m2"]); // p3, p4 and t2 are gone
    const living = keepLiving(saved, (id) => rows.has(id));
    expect(living.done.map((a) => a.label)).toEqual(["one", "three", "thing"]);
    expect(living.undone.map((a) => a.label)).toEqual(["redo two"]);
  });

  it("reads nothing from what is not a saved history, and never throws", () => {
    for (const bad of [undefined, null, 3, "x", [], {}, { done: 1, undone: "x" }, { done: [null, 4, "x", []], undone: [{}] }]) {
      expect(() => readActions(bad)).not.toThrow();
      expect(readActions(bad)).toEqual({ done: [], undone: [] });
    }
  });

  it("drops an entry that is not shaped as it should be and keeps the sound ones around it", () => {
    const good = (label: string): unknown => ({ label, recipe: { t: "vote", id: "p", was: 0, dir: 1 } });
    const raw = { done: [
      good("first"),
      { label: "unknown kind", recipe: { t: "teleport", id: "p" } },
      { label: "no id", recipe: { t: "vote", was: 0, dir: 1 } },
      { label: "bad dir", recipe: { t: "vote", id: "p", was: 0, dir: 7 } },
      { label: 5, recipe: { t: "vote", id: "p", was: 0, dir: 1 } },
      { recipe: { t: "vote", id: "p", was: 0, dir: 1 } },
      { label: "bad kind", kind: "explode", recipe: { t: "vote", id: "p", was: 0, dir: 1 } },
      { label: "bad edit", recipe: { t: "edit", id: "p", was: { nonsense: 1 }, saved: {}, before: none } },
      { label: "bad thing", recipe: { t: "thing", thing: { id: "x" }, was: 0, dir: 1, before: none } },
      { label: "bad link", recipe: { t: "link", mineId: "m", targetId: "t", jointId: "j", had: [1], before: [1, 0] } },
      good("last"),
    ], undone: [] };
    expect(readActions(raw).done.map((a) => a.label)).toEqual(["first", "last"]);
  });

  it("keeps at most the newest entries that fit the size it allows, oldest dropped first", () => {
    const big = (i: number): Action => entry(`entry ${i}`, { t: "edit", id: `p${i}`, was: { label: "x".repeat(40_000) }, saved: { label: "y" }, before: none });
    const saved = saveActions(historyOf([big(1), big(2), big(3), big(4), big(5)]));
    expect(JSON.stringify(saved).length).toBeLessThanOrEqual(MAX_SAVED_BYTES);
    expect(saved.done.length).toBeGreaterThan(0);
    expect(saved.done.length).toBeLessThan(5);
    expect(saved.done[saved.done.length - 1]!.label).toBe("entry 5"); // the newest stays
  });
});
