import { describe, expect, it, vi } from "vitest";
import { CUSTOM_TYPE_ID, PLACE_PRESETS, placeMenuOf, placeable, typesOfKind } from "@vote-on-proposals/10-define-proposal-types";
import { OTHER_COLOUR, OTHER_FAMILY, familyOf } from "@vote-on-proposals/12-group-the-types";
import { makeServing, serving } from "@vote-on-proposals/13-serve-by-persona";
import library from "@vote-on-proposals/personas.json";
import { personasOfGroups } from "@vote-on-proposals/14-group-the-neighbours";
import { FLAT_AT, findNode, pathTo, personasFirst, presetTree, presetsOfKind, searchPresets, stepPresets, suggestedStyle, type PresetNode } from "./59-group-the-presets";

const tree = presetTree();
const leaves = (n: ReturnType<typeof presetTree>[number]): string[] => (n.typeId ? [n.typeId] : n.children.flatMap(leaves));

describe("presetTree", () => {
  const isLeaf = (n: PresetNode) => !!n.typeId;
  it("holds every placeable type and every route type once", () => {
    const all = tree.flatMap(leaves).sort();
    expect(all).toEqual([...typesOfKind("point").filter((t) => placeable(t) && t.id !== CUSTOM_TYPE_ID), ...typesOfKind("line")].map((t) => t.id).sort());
    expect(new Set(all).size).toBe(all.length);
  });
  it("is at most two levels: personas, each with its types, and types on their own", () => {
    for (const n of tree) {
      expect(n.level).toBe(1);
      expect(n.parent).toBeNull();
      if (isLeaf(n)) continue;
      expect(n.key.startsWith("p:"), n.key).toBe(true);
      expect(n.children.every((c) => isLeaf(c) && c.level === 2 && c.parent === n.key), n.key).toBe(true);
    }
  });
  it("opens a persona only for three or more types; a persona with fewer puts them in the first level", () => {
    for (const n of tree.filter((x) => !isLeaf(x))) expect(n.children.length, n.key).toBeGreaterThanOrEqual(3);
    const loose = tree.filter(isLeaf);
    expect(loose.length).toBeGreaterThan(0);
    for (const t of loose) {
      const p = serving.personaOf(t.typeId!)!;
      expect(findNode(tree, `p:${p.id}`), t.typeId).toBeNull();
      expect(tree.flatMap(leaves).filter((id) => serving.personaOf(id)?.id === p.id).length, p.id).toBeLessThan(3);
    }
  });
  it("puts each type with the persona that serves it first, every row in that persona's group colour, the persona named on the type", () => {
    expect(pathTo(tree, "t:fitness-station")).toEqual(["p:runner", "t:fitness-station"]);
    expect(pathTo(tree, "t:dog-run")).toEqual(["t:dog-run"]); // the Dog walker has one type here: it stands on its own
    expect(findNode(tree, "t:dog-run")!.persona).toBe("Dog walker");
    expect(pathTo(tree, "t:add-bike-lane")).toEqual(["p:cyclist", "t:add-bike-lane"]); // a path sits with the neighbour it helps
    const runner = findNode(tree, "p:runner")!;
    expect(runner.label).toBe("Runner");
    expect(runner.colour).toBe(serving.groupOf("fitness-station")!.colour);
    const every = tree.flatMap((n) => (isLeaf(n) ? [n] : n.children));
    for (const t of every) {
      expect(t.colour, t.key).toBe(serving.colourOf(t.typeId!));
      expect(t.persona, t.key).toBe(serving.personaOf(t.typeId!)!.name);
      expect(t.kind === "point" || t.kind === "line", t.key).toBe(true);
    }
  });
  it("keeps the personas in the data's order (groups first to last), loose types where their persona would stand", () => {
    const order = serving.personas.map((p) => p.id);
    const at = (n: PresetNode) => order.indexOf(isLeaf(n) ? serving.personaOf(n.typeId!)!.id : n.key.slice(2));
    const seq = tree.map(at);
    expect(seq).toEqual([...seq].sort((a, b) => a - b));
  });
  it("has no create-your-own and no unhoused neighbour", () => {
    expect(tree.flatMap(leaves)).not.toContain(CUSTOM_TYPE_ID);
    expect(findNode(tree, "p:unhoused-neighbour")).toBeNull();
  });
  it("places a kind with the next persona the site has when its first is not chosen", () => {
    const walkerOnly = makeServing(library, { personas: library.personas.map((p) => ({ id: p.id, applies: p.id === "walker" })) });
    const t = presetTree(false, PLACE_PRESETS, walkerOnly);
    expect(t.map((n) => n.key)).toEqual(["p:walker"]);
    expect(t.flatMap(leaves).sort()).toEqual(tree.flatMap(leaves).sort()); // every kind is still there
  });
  it("is one level when the whole menu is twelve kinds or fewer (Riverside's)", () => {
    const twelve = placeMenuOf(["add-bench", "drinking-fountain", "litter-and-recycling-bins", "add-planter-boxes", "wayfinding-sign", "add-bike-parking", "add-tree", "lawn", "dog-run", "picnic-tables", "add-shade-structure", "bike-repair-stand"].filter((id) => PLACE_PRESETS.some((t) => t.id === id)));
    const flat = presetTree(true, twelve);
    expect(flat.length).toBe(twelve.length);
    expect(flat.every((n) => isLeaf(n) && n.level === 1)).toBe(true);
    expect(FLAT_AT).toBe(12);
  });
  it("can put the personas an answer chose first, and only reorder (the onboarding question, later)", () => {
    const chosen = ["skater", "tree-steward"];
    const t = presetTree(false, PLACE_PRESETS, serving, chosen);
    const personaOfRow = (n: PresetNode) => (isLeaf(n) ? serving.personaOf(n.typeId!)!.id : n.key.slice(2));
    const firsts = t.map(personaOfRow);
    const lastChosen = Math.max(...chosen.map((c) => firsts.lastIndexOf(c)));
    expect(firsts.slice(0, lastChosen + 1).every((id) => chosen.includes(id))).toBe(true);
    expect(t.flatMap(leaves).sort()).toEqual(tree.flatMap(leaves).sort());
    expect(presetTree(false, PLACE_PRESETS, serving, null).map((n) => n.key)).toEqual(tree.map((n) => n.key));
    expect(personasFirst([{ id: "a" }, { id: "b" }, { id: "c" }], ["c"]).map((p) => p.id)).toEqual(["c", "a", "b"]);
  });
});

describe("presetsOfKind", () => {
  it("keeps the rows that hold a type of the kind, a persona with only those types, for the card's type list", () => {
    const paths = presetsOfKind(tree, "line");
    expect(paths.flatMap(leaves).sort()).toEqual(typesOfKind("line").map((t) => t.id).sort());
    const objects = presetsOfKind(tree, "point");
    expect(objects.flatMap(leaves)).not.toContain("add-bike-lane");
    expect(objects.flatMap(leaves)).toContain("add-tree");
    expect(objects.flatMap(leaves).length).toBe(tree.flatMap(leaves).length - paths.flatMap(leaves).length);
  });
});

describe("searchPresets", () => {
  it("flattens the tree to the types whose name matches, each with its trail (the persona that serves it)", () => {
    const hits = searchPresets(tree, "bike").filter((h) => !h.node.suggest);
    expect(hits.length).toBeGreaterThan(1);
    // the types named for it first; then (v1) the Bike commuter's other kinds, found by the person's name
    const named = hits.findIndex((h) => !/bike/i.test(h.node.label));
    expect(named).toBeGreaterThan(0);
    expect(hits.slice(named).every((h) => h.trail === "Bike commuter")).toBe(true);
    expect(hits.find((h) => h.node.typeId === "add-bike-lane")!.trail).toBe("Cyclist");
    expect(searchPresets(tree, "  ")).toEqual([]);
  });
  it("finds a person's types by the person's name: \"dog\" finds the Dog walker's, by name first, each other kind they use after", () => {
    const hits = searchPresets(tree, "dog").filter((h) => !h.node.suggest);
    const ids = hits.map((h) => h.node.typeId);
    expect(ids[0]).toBe("dog-run"); // its own name matches
    expect(ids).toEqual(expect.arrayContaining(["dog-run", "lawn", "drinking-fountain", "litter-and-recycling-bins", "add-a-path"]));
    expect(hits.find((h) => h.node.typeId === "dog-run")!.trail).toBe("Dog walker");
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
  const first = tree.find((n) => !n.typeId)!, second = tree.filter((n) => !n.typeId)[1]!;
  it("walks siblings, opens a persona with Right (into its first type), closes with Left (back to the persona)", () => {
    let s = stepPresets(tree, null, [], "ArrowDown");
    expect(s.active).toBe(tree[0]!.key);
    s = stepPresets(tree, s.active, s.open, "ArrowDown");
    expect(s.active).toBe(tree[1]!.key);
    s = stepPresets(tree, s.active, s.open, "ArrowUp");
    expect(s.active).toBe(tree[0]!.key);
    s = stepPresets(tree, first.key, [], "ArrowRight");
    expect(s.open).toEqual([first.key]);
    expect(s.active).toBe(first.children[0]!.key);
    s = stepPresets(tree, s.active, s.open, "ArrowLeft");
    expect(s.active).toBe(first.key);
    expect(s.open).toEqual([]);
  });
  it("keeps one persona open", () => {
    expect(stepPresets(tree, second.key, [first.key], "ArrowRight").open).toEqual([second.key]);
  });
});

describe("a limited menu (an area that lists what can be placed)", () => {
  const some = placeMenuOf(["add-bench", "drinking-fountain", "litter-and-recycling-bins"]);
  const limited = presetTree(true, some);
  it("has no Paths, only what it lists, one level, each in its persona's colour", () => {
    expect(limited.flatMap(leaves).sort()).toEqual(["add-bench", "drinking-fountain", "litter-and-recycling-bins"]);
    expect(limited.every((n) => n.level === 1 && !!n.typeId)).toBe(true);
    expect(limited.map((n) => n.colour)).toEqual(limited.map((n) => serving.colourOf(n.typeId!)));
  });
  it("offers no type of one's own from the search: a name that matches nothing finds nothing", () => {
    expect(searchPresets(limited, "basketball", true)).toEqual([]);
    expect(searchPresets(limited, "bench", true).map((h) => h.node.typeId)).toEqual(["add-bench"]);
    expect(searchPresets(limited, "dog", true).map((h) => h.node.typeId)).toEqual(["drinking-fountain", "litter-and-recycling-bins"]); // the Dog walker's, among those it lists
    expect(searchPresets(tree, "basketball zzz").some((h) => h.node.suggest)).toBe(true); // Exit 12N's still does
  });
});

// Riverside's own page (its area's catalogue and personas): Eric, 11/24, "Riverside's simple mode (only 12 input modes) should
// end up with a single level".
describe("Riverside's Add menu", () => {
  it("is one level: its twelve kinds, each with its persona and an object's kind, the Sinkhole and Rain Corps among them", async () => {
    vi.resetModules();
    vi.stubEnv("VITE_AREA", "riverside-85-120");
    try {
      const m = await import("./59-group-the-presets");
      const t = m.presetTree();
      expect(t.length).toBe(12);
      expect(t.every((n) => !!n.typeId && n.level === 1 && n.parent === null && n.kind === "point" && !!n.persona && !!n.colour)).toBe(true);
      expect(t.map((n) => n.label)).toEqual(expect.arrayContaining(["Sinkhole", "Flooding or ponding (Rain Corps)"]));
      expect(m.searchPresets(t, "rain corps", true).map((h) => h.node.typeId)).toEqual(["ponding-after-rain"]);
    } finally { vi.unstubAllEnvs(); vi.resetModules(); }
  });
});

describe("the first visit's answer orders the first level (83 hands the personas of the groups picked)", () => {
  const people = (tree: PresetNode[]) => [...new Set(tree.map((n) => n.persona ?? n.label))];
  it("puts the people of the groups picked first, the rest after, nothing dropped", () => {
    const plain = presetTree(), bike = presetTree(undefined, undefined, undefined, personasOfGroups(["bike"]));
    const bikers = new Set(["Cyclist", "Bike commuter", "Kid learning to ride", "Delivery rider"]);
    const lead = people(bike).findIndex((p) => !bikers.has(p));
    expect(lead).toBeGreaterThan(0);
    expect(people(bike).slice(0, lead).every((p) => bikers.has(p))).toBe(true);
    expect(new Set(bike.map((n) => n.key))).toEqual(new Set(plain.map((n) => n.key)));
  });
  it("with nothing picked (Didn't say), is the menu as it was", () => {
    expect(presetTree(undefined, undefined, undefined, personasOfGroups([])).map((n) => n.key)).toEqual(presetTree().map((n) => n.key));
  });
});
