import { describe, expect, it, vi } from "vitest";
import tactical from "./tactical-types.json";
import { TACTICAL, TACTICAL_LINE, TACTICAL_TYPES, howTactical, isTactical, tacticalMenu, tacticalOnly } from "./14-keep-it-tactical";
import { CUSTOM_TYPE_ID, PLACE_PRESETS, PROPOSAL_TYPES, TYPES_BY_ID, typesOfKind } from "./10-define-proposal-types";
import { familyOf, CHANGES_FAMILY_ID } from "./12-group-the-types";

const sub = (id: string, typeId: string) => ({ id, typeId, label: null as string | null });

describe("Exit 12N Tactical: tactical urbanism changes only, paint or other low-touch changes (Eric, 2026-12-07, ts 1796653183.558189)", () => {
  it("lists only types the map knows, each once and with how it is done, and none that removes or moves what is there", () => {
    const ids = tactical.types.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of tactical.types) {
      expect(TYPES_BY_ID.has(t.id), t.id).toBe(true);
      expect(t.how.trim(), t.id).not.toBe("");
      expect(familyOf(t.id).id, t.id).not.toBe(CHANGES_FAMILY_ID);
    }
    expect(TACTICAL_TYPES.has(CUSTOM_TYPE_ID)).toBe(false);
    expect(howTactical("add-crosswalk")).toBe("paint");
    expect(howTactical("add-pedestrian-bridge")).toBeNull();
  });
  it("counts paint and things set out as tactical, and anything built, dug, planted or wired as not", () => {
    for (const id of ["add-crosswalk", "add-bike-lane", "add-bus-lane", "daylight-this-corner", "add-bench", "add-planter-boxes", "public-art", "market-stalls"]) expect(isTactical(id), id).toBe(true);
    for (const id of ["add-pedestrian-bridge", "boardwalk", "add-stairs", "comfort-station", "drinking-fountain", "tennis-court", "add-tree", "rain-garden", "add-intersection-lighting", "remove-road", "create-your-own"]) expect(isTactical(id), id).toBe(false);
  });
  it("keeps only the tactical proposals when the view is on, and every proposal, as it was, when it is off", () => {
    const all = [sub("a", "add-crosswalk"), sub("b", "add-pedestrian-bridge"), sub("c", "add-bench"), sub("d", "create-your-own"), sub("e", "remove-road")];
    expect(tacticalOnly(all, true).map((s) => s.id)).toEqual(["a", "c"]);
    expect(tacticalOnly(all, false)).toBe(all);
  });
  it("keeps a create-your-own once it is resolved to a tactical type: its type is what counts, not its name", () => {
    expect(tacticalOnly([{ id: "r", typeId: "add-planter-boxes", label: "Reading garden" }], true)).toHaveLength(1);
  });
  it("offers only tactical types to add when the view is on, objects and paths alike, and the menus as they were when it is off", () => {
    const objects = tacticalMenu(PLACE_PRESETS, true), paths = tacticalMenu(typesOfKind("line"), true);
    expect(objects.length).toBeGreaterThan(10);
    expect(paths.map((t) => t.id)).toEqual(expect.arrayContaining(["add-bike-lane", "add-crosswalk", "add-bus-lane"]));
    for (const t of [...objects, ...paths]) expect(isTactical(t.id), t.id).toBe(true);
    expect(objects.some((t) => t.id === CUSTOM_TYPE_ID)).toBe(false);
    expect(tacticalMenu(PLACE_PRESETS, false)).toBe(PLACE_PRESETS);
  });
  it("names itself in one line when its proposals are in", () => {
    expect(TACTICAL_LINE).toMatch(/^Exit 12N Tactical: .*paint/);
  });
  it("is off on every page but the one built with VITE_VIEW=tactical", () => {
    expect(TACTICAL).toBe(false);
    expect(PROPOSAL_TYPES.some((t) => !isTactical(t.id))).toBe(true);
  });
});

describe("the page built with VITE_VIEW=tactical", () => {
  async function built(view: string) {
    vi.resetModules();
    vi.stubEnv("VITE_VIEW", view);
    try {
      return {
        types: await import("./10-define-proposal-types"),
        presets: await import("../30-draw-proposals/59-group-the-presets"),
        voice: await import("../65-speak-to-the-map/10-list-the-actions"),
        view: await import("./14-keep-it-tactical"),
      };
    } finally { vi.unstubAllEnvs(); }
  }
  it("has the view on, and its Add menu, its search and its voice offer tactical types only, with no type of one's own", async () => {
    const { types, presets, voice, view } = await built("tactical");
    expect(view.TACTICAL).toBe(true);
    const tree = presets.presetTree();
    const leaves = tree.flatMap((n) => (n.typeId ? [n] : n.children));
    expect(leaves.length).toBeGreaterThan(10);
    for (const l of leaves) expect(view.isTactical(l.typeId!), l.typeId).toBe(true);
    expect(leaves.some((l) => l.kind === "line")).toBe(true);
    expect(presets.searchPresets(tree, "bridge").some((h) => h.node.typeId === types.CUSTOM_TYPE_ID)).toBe(false);
    for (const t of voice.ADDABLE_TYPES) expect(view.isTactical(t.id), t.id).toBe(true);
    expect(view.isTactical(types.defaultTypeFor("point").id)).toBe(true);
    expect(view.isTactical(types.defaultTypeFor("line").id)).toBe(true);
  });
  it("leaves Exit 12N's own page as it was: every type in the menu, create-your-own included", async () => {
    const { types, presets } = await built("");
    const leaves = presets.presetTree().flatMap((n) => (n.typeId ? [n] : n.children));
    expect(leaves.some((l) => l.typeId === "add-pedestrian-bridge")).toBe(true);
    expect(types.PLACE_PRESETS.some((t) => t.id === types.CUSTOM_TYPE_ID)).toBe(true);
    expect(presets.searchPresets(presets.presetTree(), "xyzzy").some((h) => h.node.typeId === types.CUSTOM_TYPE_ID)).toBe(true);
  });
});
