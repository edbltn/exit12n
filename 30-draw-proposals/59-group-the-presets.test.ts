import { describe, expect, it } from "vitest";
import { CUSTOM_TYPE_ID, placeMenuOf, placeable, typesOfKind } from "@vote-on-proposals/10-define-proposal-types";
import { OTHER_FAMILY, familyColor, familyOf } from "@vote-on-proposals/12-group-the-types";
import { findNode, pathTo, presetTree, searchPresets, stepPresets, suggestedStyle } from "./59-group-the-presets";

const tree = presetTree();
const leaves = (n: ReturnType<typeof presetTree>[number]): string[] => (n.typeId ? [n.typeId] : n.children.flatMap(leaves));

describe("presetTree", () => {
  it("has Objects and Paths, every point type under Objects and every route type under Paths, once", () => {
    expect(tree.map((n) => n.label)).toEqual(["Objects", "Paths"]);
    const [objects, paths] = tree;
    expect(leaves(objects!).sort()).toEqual(typesOfKind("point").filter((t) => placeable(t) && t.id !== CUSTOM_TYPE_ID).map((t) => t.id).sort()); // the change types are not placed, create-your-own is the search's
    expect(leaves(paths!).sort()).toEqual(typesOfKind("line").map((t) => t.id).sort());
  });
  it("groups by family in the family's colour, with no create-your-own in either branch", () => {
    const greening = findNode(tree, "f:objects:greening")!;
    expect(greening.label).toBe("Greening");
    expect(greening.colour).toBe(familyColor("greening"));
    expect(greening.children.map((n) => n.typeId)).toContain("add-tree");
    expect(tree.flatMap(leaves)).not.toContain(CUSTOM_TYPE_ID);
    expect(pathTo(tree, "t:objects:add-tree")).toEqual(["b:objects", "f:objects:greening", "t:objects:add-tree"]);
  });
});

describe("searchPresets", () => {
  it("flattens the tree to the matching types across both branches, each with its trail", () => {
    const hits = searchPresets(tree, "bike").filter((h) => !h.node.suggest);
    expect(hits.length).toBeGreaterThan(1);
    expect(hits.every((h) => /bike/i.test(h.node.label))).toBe(true);
    expect(new Set(hits.map((h) => h.trail.split(" › ")[0]))).toEqual(new Set(["Objects", "Paths"]));
    expect(searchPresets(tree, "  ")).toEqual([]);
  });
  it("ends with what was typed, in quotes, as an object and as a path, when no preset is exactly it", () => {
    const hits = searchPresets(tree, "  Suggestion ");
    expect(hits.slice(-2).map((h) => [h.node.label, h.trail, h.node.suggest, h.node.typeId])).toEqual([
      ["“Suggestion”", "Add as object", "point", CUSTOM_TYPE_ID],
      ["“Suggestion”", "Add as path", "line", CUSTOM_TYPE_ID],
    ]);
    expect(hits.at(-1)!.node.named).toBe("Suggestion");
    expect(new Set(hits.map((h) => h.node.key)).size).toBe(hits.length); // the keyboard tells them apart
    const bike = searchPresets(tree, "bike");
    expect(bike.slice(-2).map((h) => h.node.suggest)).toEqual(["point", "line"]); // matches, but none is "bike"
    expect(bike.slice(0, -2).every((h) => !h.node.suggest)).toBe(true);
    expect(searchPresets(tree, "x".repeat(80)).at(-1)!.node.named).toBe("x".repeat(60));
  });
  it("adds no suggestion when a preset is exactly what was typed (case and a leading Add aside)", () => {
    expect(searchPresets(tree, "add bench").some((h) => h.node.suggest)).toBe(false);
    expect(searchPresets(tree, "Bench").some((h) => h.node.suggest)).toBe(false);
    expect(searchPresets(tree, "Skate park").some((h) => h.node.suggest)).toBe(false);
  });
});

describe("suggestedStyle", () => {
  it("arms create-your-own in the Other family's grey, small: a 2 m radius circle or a 1.5 m path, with the name", () => {
    expect(familyOf(CUSTOM_TYPE_ID)).toBe(OTHER_FAMILY);
    expect(suggestedStyle("point", "Water fountain for dogs")).toEqual({ typeId: CUSTOM_TYPE_ID, widthM: 4, shape: "circle", color: familyColor("other"), label: "Water fountain for dogs" });
    expect(suggestedStyle("line", "Dog trail")).toMatchObject({ typeId: CUSTOM_TYPE_ID, widthM: 1.5, color: familyColor("other"), label: "Dog trail" });
  });
});

describe("stepPresets", () => {
  it("walks siblings, opens with Right (into the first child), closes with Left (back to the parent)", () => {
    let s = stepPresets(tree, null, [], "ArrowDown");
    expect(s.active).toBe("b:objects");
    s = stepPresets(tree, s.active, s.open, "ArrowDown");
    expect(s.active).toBe("b:paths");
    s = stepPresets(tree, s.active, s.open, "ArrowUp");
    expect(s.active).toBe("b:objects");
    s = stepPresets(tree, s.active, s.open, "ArrowRight");
    expect(s.open).toEqual(["b:objects"]);
    expect(s.active).toBe(tree[0]!.children[0]!.key);
    s = stepPresets(tree, "f:objects:greening", s.open, "ArrowRight");
    expect(s.open).toEqual(["b:objects", "f:objects:greening"]);
    expect(s.active).toBe(findNode(tree, "f:objects:greening")!.children[0]!.key);
    s = stepPresets(tree, s.active, s.open, "ArrowLeft");
    expect(s.active).toBe("f:objects:greening");
    expect(s.open).toEqual(["b:objects"]);
    s = stepPresets(tree, s.active, s.open, "ArrowLeft");
    expect(s.active).toBe("b:objects");
    expect(s.open).toEqual([]);
  });
  it("keeps one group open at each level", () => {
    const s = stepPresets(tree, "b:paths", ["b:objects", "f:objects:greening"], "ArrowRight");
    expect(s.open).toEqual(["b:paths"]);
  });
});

describe("a limited menu (an area that lists what can be placed)", () => {
  const some = placeMenuOf(["add-bench", "drinking-fountain", "litter-and-recycling-bins"]);
  const limited = presetTree(true, some);
  it("has Objects only, no Paths", () => {
    expect(limited.map((n) => n.label)).toEqual(["Objects"]);
    expect(limited[0]!.children.flatMap(leaves).sort()).toEqual(["add-bench", "drinking-fountain", "litter-and-recycling-bins"]);
  });
  it("offers no type of one's own from the search: a name that matches nothing finds nothing", () => {
    expect(searchPresets(limited, "basketball", true)).toEqual([]);
    expect(searchPresets(limited, "bench", true).map((h) => h.node.typeId)).toEqual(["add-bench"]);
    expect(searchPresets(tree, "basketball zzz").some((h) => h.node.suggest)).toBe(true); // Exit 12N's still does
  });
});
