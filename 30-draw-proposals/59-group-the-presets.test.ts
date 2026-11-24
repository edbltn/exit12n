import { describe, expect, it } from "vitest";
import { CUSTOM_TYPE_ID, PLACE_PRESETS, placeMenuOf, pathMenuOf, placeable, typesOfKind } from "@vote-on-proposals/10-define-proposal-types";
import { OTHER_COLOUR, OTHER_FAMILY, familyOf } from "@vote-on-proposals/12-group-the-types";
import { makeServing, serving } from "@vote-on-proposals/13-serve-by-persona";
import library from "@vote-on-proposals/personas.json";
import { findNode, pathTo, presetTree, presetsOfKind, searchPresets, stepPresets, suggestedStyle } from "./59-group-the-presets";

const tree = presetTree();
const leaves = (n: ReturnType<typeof presetTree>[number]): string[] => (n.typeId ? [n.typeId] : n.children.flatMap(leaves));

describe("presetTree", () => {
  it("has the persona groups at the top, in the data's order, each in its colour, and holds every placeable type and every route type once", () => {
    expect(tree.map((n) => n.label)).toEqual(serving.groups.map((g) => g.label));
    expect(tree.map((n) => n.colour)).toEqual(serving.groups.map((g) => g.colour));
    const all = tree.flatMap(leaves).sort();
    expect(all).toEqual([...typesOfKind("point").filter((t) => placeable(t) && t.id !== CUSTOM_TYPE_ID), ...typesOfKind("line")].map((t) => t.id).sort());
    expect(new Set(all).size).toBe(all.length);
  });
  it("puts each type under the persona that serves it first, a person under their group, and shows the person in the group's colour", () => {
    expect(pathTo(tree, "t:dog-run")).toEqual(["g:daily-regulars", "p:dog-walker", "t:dog-run"]);
    expect(pathTo(tree, "t:climbing-boulder")).toEqual(["g:players", "p:climber", "t:climbing-boulder"]);
    expect(pathTo(tree, "t:add-bike-lane")).toEqual(["g:getting-around", "p:cyclist", "t:add-bike-lane"]); // a path sits with the neighbour it helps, among the objects
    const dogWalker = findNode(tree, "p:dog-walker")!;
    expect(dogWalker.label).toBe("Dog walker");
    expect(dogWalker.colour).toBe(findNode(tree, "g:daily-regulars")!.colour);
    expect(dogWalker.children.map((n) => n.typeId)).toContain("dog-run");
  });
  it("has no create-your-own and no unhoused neighbour, and no group or person with nothing in it", () => {
    expect(tree.flatMap(leaves)).not.toContain(CUSTOM_TYPE_ID);
    expect(findNode(tree, "p:unhoused-neighbour")).toBeNull();
    const empty = (n: ReturnType<typeof presetTree>[number]): boolean => !n.typeId && (!n.children.length || n.children.some(empty));
    expect(tree.some(empty)).toBe(false);
  });
  it("places a kind under the next persona the site has when its first is not chosen", () => {
    const walkerOnly = makeServing(library, { personas: library.personas.map((p) => ({ id: p.id, applies: p.id === "walker" })) });
    const t = presetTree(false, PLACE_PRESETS, walkerOnly);
    expect(t.map((n) => n.key)).toEqual(["g:getting-around"]);
    expect(t[0]!.children.map((n) => n.key)).toEqual(["p:walker"]);
    expect(t.flatMap(leaves).sort()).toEqual(tree.flatMap(leaves).sort()); // every kind is still there
  });
});

describe("presetsOfKind", () => {
  it("keeps the persons that hold a type of the kind, with only those types, for the card's type list", () => {
    const paths = presetsOfKind(tree, "line");
    expect(paths.flatMap(leaves).sort()).toEqual(typesOfKind("line").map((t) => t.id).sort());
    expect(paths.every((n) => n.level === 2)).toBe(true);
    const objects = presetsOfKind(tree, "point");
    expect(objects.flatMap(leaves)).not.toContain("add-bike-lane");
    expect(objects.flatMap(leaves)).toContain("add-tree");
  });
});

describe("searchPresets", () => {
  it("flattens the tree to the types whose name matches, each with its trail (group and person)", () => {
    const hits = searchPresets(tree, "bike").filter((h) => !h.node.suggest);
    expect(hits.length).toBeGreaterThan(1);
    // the types named for it first; then (v1) the Bike commuter's other kinds, found by the person's name
    const named = hits.findIndex((h) => !/bike/i.test(h.node.label));
    expect(named).toBeGreaterThan(0);
    expect(hits.slice(named).every((h) => h.trail === "Bike commuter")).toBe(true);
    expect(hits.find((h) => h.node.typeId === "add-bike-lane")!.trail).toBe("Getting around › Cyclist");
    expect(searchPresets(tree, "  ")).toEqual([]);
  });
  it("finds a person's types by the person's name: \"dog\" finds the Dog walker's, by name first, each other kind they use after", () => {
    const hits = searchPresets(tree, "dog").filter((h) => !h.node.suggest);
    const ids = hits.map((h) => h.node.typeId);
    expect(ids[0]).toBe("dog-run"); // its own name matches
    expect(ids).toEqual(expect.arrayContaining(["dog-run", "lawn", "drinking-fountain", "litter-and-recycling-bins", "add-a-path"]));
    expect(hits.find((h) => h.node.typeId === "dog-run")!.trail).toBe("Daily regulars › Dog walker");
    expect(hits.find((h) => h.node.typeId === "lawn")!.trail).toBe("Dog walker"); // it sits with the Picnicker; the Dog walker is why it matched
    expect(new Set(ids).size).toBe(ids.length);
    expect(searchPresets(tree, "cyclist").filter((h) => !h.node.suggest).map((h) => h.node.typeId)).toEqual(expect.arrayContaining(["add-bike-lane", "add-citibike-station"]));
    expect(searchPresets(tree, "unhoused").filter((h) => !h.node.suggest)).toEqual([]);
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
  it("arms create-your-own in the Other grey, small: a 2 m radius circle or a 1.5 m path, with the name", () => {
    expect(familyOf(CUSTOM_TYPE_ID)).toBe(OTHER_FAMILY);
    expect(suggestedStyle("point", "Water fountain for dogs")).toEqual({ typeId: CUSTOM_TYPE_ID, widthM: 4, shape: "circle", color: OTHER_COLOUR, label: "Water fountain for dogs" });
    expect(suggestedStyle("line", "Dog trail")).toMatchObject({ typeId: CUSTOM_TYPE_ID, widthM: 1.5, color: OTHER_COLOUR, label: "Dog trail" });
  });
});

describe("stepPresets", () => {
  it("walks siblings, opens with Right (into the first child), closes with Left (back to the parent)", () => {
    let s = stepPresets(tree, null, [], "ArrowDown");
    expect(s.active).toBe("g:getting-around");
    s = stepPresets(tree, s.active, s.open, "ArrowDown");
    expect(s.active).toBe("g:daily-regulars");
    s = stepPresets(tree, s.active, s.open, "ArrowUp");
    expect(s.active).toBe("g:getting-around");
    s = stepPresets(tree, s.active, s.open, "ArrowRight");
    expect(s.open).toEqual(["g:getting-around"]);
    expect(s.active).toBe(tree[0]!.children[0]!.key);
    s = stepPresets(tree, "p:cyclist", s.open, "ArrowRight");
    expect(s.open).toEqual(["g:getting-around", "p:cyclist"]);
    expect(s.active).toBe(findNode(tree, "p:cyclist")!.children[0]!.key);
    s = stepPresets(tree, s.active, s.open, "ArrowLeft");
    expect(s.active).toBe("p:cyclist");
    expect(s.open).toEqual(["g:getting-around"]);
    s = stepPresets(tree, s.active, s.open, "ArrowLeft");
    expect(s.active).toBe("g:getting-around");
    expect(s.open).toEqual([]);
  });
  it("keeps one group open at each level", () => {
    const s = stepPresets(tree, "g:players", ["g:getting-around", "p:cyclist"], "ArrowRight");
    expect(s.open).toEqual(["g:players"]);
  });
});

describe("a limited menu (an area that lists what can be placed)", () => {
  const some = placeMenuOf(["add-bench", "drinking-fountain", "litter-and-recycling-bins"]);
  const limited = presetTree(true, some);
  it("has no Paths, and only the groups of what it lists, in the same order and colours", () => {
    expect(limited.flatMap(leaves).sort()).toEqual(["add-bench", "drinking-fountain", "litter-and-recycling-bins"]);
    expect(limited.map((n) => n.label)).toEqual(["Daily regulars", "Nature and water"]);
    expect(limited.map((n) => n.colour)).toEqual(tree.filter((n) => n.label === "Daily regulars" || n.label === "Nature and water").map((n) => n.colour));
  });
  it("offers no type of one's own from the search: a name that matches nothing finds nothing", () => {
    expect(searchPresets(limited, "basketball", true)).toEqual([]);
    expect(searchPresets(limited, "bench", true).map((h) => h.node.typeId)).toEqual(["add-bench"]);
    expect(searchPresets(limited, "dog", true).map((h) => h.node.typeId)).toEqual(["drinking-fountain", "litter-and-recycling-bins"]); // the Dog walker's, among those it lists
    expect(searchPresets(tree, "basketball zzz").some((h) => h.node.suggest)).toBe(true); // Exit 12N's still does
  });
});

describe("a limited menu that names its paths (Harlem: greenway lanes)", () => {
  const some = placeMenuOf(["add-bench", "drinking-fountain"]);
  const paths = pathMenuOf(["add-bike-lane", "add-a-path"]);
  const limited = presetTree(true, some, undefined, paths);
  it("has the objects and exactly the paths it names, and still no type of one's own", () => {
    expect(limited.flatMap(leaves).sort()).toEqual(["add-a-path", "add-bench", "add-bike-lane", "drinking-fountain"]);
    expect(searchPresets(limited, "zzz", true)).toEqual([]);
  });
});

