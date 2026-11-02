import { describe, expect, it } from "vitest";
import { CUSTOM_TYPE_ID, placeable, typesOfKind } from "@vote-on-proposals/10-define-proposal-types";
import { familyColor } from "@vote-on-proposals/12-group-the-types";
import { findNode, pathTo, presetTree, searchPresets, stepPresets } from "./59-group-the-presets";

const tree = presetTree();
const leaves = (n: ReturnType<typeof presetTree>[number]): string[] => (n.typeId ? [n.typeId] : n.children.flatMap(leaves));

describe("presetTree", () => {
  it("has Objects and Paths, every point type under Objects and every route type under Paths, once", () => {
    expect(tree.map((n) => n.label)).toEqual(["Objects", "Paths"]);
    const [objects, paths] = tree;
    expect(leaves(objects!).sort()).toEqual(typesOfKind("point").filter(placeable).map((t) => t.id).sort()); // the change types are not placed
    expect(leaves(paths!).sort()).toEqual(typesOfKind("line").map((t) => t.id).sort());
  });
  it("groups by family in the family's colour, create-your-own last in Objects", () => {
    const greening = findNode(tree, "f:objects:greening")!;
    expect(greening.label).toBe("Greening");
    expect(greening.colour).toBe(familyColor("greening"));
    expect(greening.children.map((n) => n.typeId)).toContain("add-tree");
    expect(tree[0]!.children.at(-1)!.typeId).toBe(CUSTOM_TYPE_ID);
    expect(pathTo(tree, "t:objects:add-tree")).toEqual(["b:objects", "f:objects:greening", "t:objects:add-tree"]);
  });
});

describe("searchPresets", () => {
  it("flattens the tree to the matching types across both branches, each with its trail", () => {
    const hits = searchPresets(tree, "bike");
    expect(hits.length).toBeGreaterThan(1);
    expect(hits.every((h) => /bike/i.test(h.node.label))).toBe(true);
    expect(new Set(hits.map((h) => h.trail.split(" › ")[0]))).toEqual(new Set(["Objects", "Paths"]));
    expect(searchPresets(tree, "  ")).toEqual([]);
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
