import { describe, expect, it, vi } from "vitest";
import { typeColor } from "./12-group-the-types";
import families from "./proposal-families.json";
import sizes from "./proposal-sizes.json";
import { areaOf } from "@show-the-ground/12-know-the-area";
import { CUSTOM_TYPE_ID, FIXED_SIZE_TYPES, atItsOwnSize, fixedSizesOf, isFixedSize, TYPE_DEFAULTS, isCustom, PLACE_PRESETS, placeable, PROPOSAL_TYPES, TYPES_BY_ID, WIDTH_LIMITS, clampWidth, clampSide, sizeLimitsOf, withinLimits, asShown, DRAW_WITHIN_LIMITS, isOneSize, defaultTypeFor, iconFor, nameOf, typesOfKind, MENU_IS_LIMITED, placeMenuOf, pathMenuOf } from "./10-define-proposal-types";

describe("the sizes a type may be given (Brook 5 and Morwenna 4, 2026-11-20: a 40 m tree, a 21 m food truck)", () => {
  it("has a row of its own for every type but the changes to what is there, its default inside it", () => {
    for (const t of PROPOSAL_TYPES) {
      const change = /^(remove|move)-/.test(t.id), row = (sizes as { types: Record<string, { kind: string; min: number; max: number; why: string }> }).types[t.id];
      if (change) { expect(row, t.id).toBeUndefined(); expect(sizeLimitsOf(t.id, t.kind)).toEqual(WIDTH_LIMITS[t.kind]); continue; }
      expect(row, t.id).toBeDefined();
      expect(row!.kind, t.id).toBe(t.kind);
      expect(row!.why.length, t.id).toBeGreaterThan(5);
      expect(row!.min, t.id).toBeLessThanOrEqual(t.defaultWidthM);
      expect(row!.max, t.id).toBeGreaterThanOrEqual(t.defaultWidthM);
      // never wider than its kind's general limits
      expect(row!.min, t.id).toBeGreaterThanOrEqual(WIDTH_LIMITS[t.kind].min);
      expect(row!.max, t.id).toBeLessThanOrEqual(WIDTH_LIMITS[t.kind].max);
      expect(sizeLimitsOf(t.id, t.kind)).toEqual({ min: row!.min, max: row!.max });
    }
    for (const id of Object.keys((sizes as { types: object }).types)) expect(TYPES_BY_ID.has(id), id).toBe(true);
  });
  it("holds a tree to a real crown and a food truck to a real truck, whatever is asked", () => {
    expect(clampWidth("point", 40, "add-tree")).toBe(20);
    expect(clampWidth("point", 0.1, "add-tree")).toBe(1);
    expect(clampWidth("point", 40, "food-truck")).toBe(9);
    expect(clampWidth("point", 1, "food-truck")).toBe(5);
    expect(clampWidth("point", 7, "food-truck")).toBe(7);
    expect(clampWidth("line", 30, "widen-sidewalk")).toBe(10);
    // one real object has one size
    expect(clampWidth("point", 40, "drinking-fountain")).toBe(1.5);
    expect(isOneSize("drinking-fountain")).toBe(true);
    expect(isOneSize("add-tree")).toBe(false);
  });
  it("lets a rectangle have its real short side: the type's smallest is for the longer side, its largest for both (Track I, 2026-11-20)", () => {
    // a bench 1.8 m long is 0.6 m deep, a tennis court 23.77 by 10.97 m, a food truck 7 by 2.5 m
    expect(clampSide("point", "add-bench", 0.6, 1.8)).toBe(0.6);
    expect(clampSide("point", "tennis-court", 10.97, 23.77)).toBe(10.97);
    expect(clampSide("point", "food-truck", 2.5, 7)).toBe(2.5);
    // never under the kind's general smallest, never over the type's largest
    expect(clampSide("point", "add-bench", 0.1, 1.8)).toBe(0.3);
    expect(clampSide("point", "add-bench", 5, 1.8)).toBe(2.4);
    expect(clampSide("point", "food-truck", 12, 2.5)).toBe(9);
    // the longer side may not go under the type's smallest: with the other side short, this one stops there
    expect(clampSide("point", "add-bench", 0.8, 0.6)).toBe(1.2);
    expect(clampSide("point", "food-truck", 3, 2.5)).toBe(5);
    // a type of one size has one size both ways; no type, the kind's limits
    expect(clampSide("point", "drinking-fountain", 0.5, 1.5)).toBe(1.5);
    expect(clampSide("point", null, 0.1, 50)).toBe(0.3);
  });
  it("says whether a drawing is within its type's limits: no side over the largest, the longer side not under the smallest", () => {
    const d = (typeId: string, widthM: number, lengthM?: number) => ({ kind: "point" as const, typeId, widthM, lengthM });
    expect(withinLimits(d("add-bench", 1.8, 0.6))).toBe(true);
    expect(withinLimits(d("playground", 7.9, 20))).toBe(true);   // its short side under 8 m, its long side inside
    expect(withinLimits(d("playground", 7.9))).toBe(false);
    expect(withinLimits(d("food-truck", 32.8, 32.8))).toBe(false); // production's, 2026-11-20
    expect(withinLimits(d("food-truck", 7, 12))).toBe(false);
    expect(withinLimits(d("kayak-launch", 1.6, 1.6))).toBe(false);
    expect(withinLimits(d("add-tree", 20))).toBe(true);
    expect(withinLimits({ kind: "line", typeId: "widen-sidewalk", widthM: 30 })).toBe(false);
  });
  it("keeps the kind's general limits where no type is named, for a type it does not know, and for a drawing of the other kind", () => {
    expect(clampWidth("point", 100)).toBe(40);
    expect(clampWidth("line", 100)).toBe(30);
    expect(clampWidth("point", 100, "no-such-type")).toBe(40);
    expect(clampWidth("point", 100, "remove-court")).toBe(40);
    // a path someone named, resolved to a place's type: the row is for places, the line keeps a line's limits
    expect(clampWidth("line", 100, "add-tree")).toBe(30);
    expect(sizeLimitsOf("add-bike-lane", "point")).toEqual(WIDTH_LIMITS.point);
  });
});

describe("a stored proposal outside its limits, drawn within them (Eric, 2026-11-20)", () => {
  const d = (kind: "point" | "line", typeId: string, widthM: number, lengthM?: number) => ({ id: "x", kind, typeId, widthM, ...(lengthM === undefined ? {} : { lengthM }) });
  it("is on: every out-of-limits stored proposal is drawn at its nearest allowed size", () => {
    expect(DRAW_WITHIN_LIMITS).toBe(true);
    const tree = d("point", "add-tree", 40);
    expect(asShown(tree)).toEqual({ ...tree, widthM: 20 });
  });
  it("turned on, draws Morwenna's tree at 20 m and her food truck at 9 m, and stores nothing: the proposal itself is not touched", () => {
    const tree = d("point", "add-tree", 40), truck = d("point", "food-truck", 32.8477, 32.8477);
    expect(asShown(tree, true)).toEqual({ ...tree, widthM: 20 });
    expect(asShown(truck, true)).toEqual({ ...truck, widthM: 9, lengthM: 9 });
    expect(tree.widthM).toBe(40);
    expect(truck).toEqual(d("point", "food-truck", 32.8477, 32.8477));
  });
  it("holds each side as a hand's drag would: the largest for both, the smallest for the longer, a square kept square", () => {
    expect(asShown(d("point", "fitness-station", 17.5479, 27.6949), true)).toMatchObject({ widthM: 16, lengthM: 16 });
    expect(asShown(d("point", "kayak-launch", 1.61457, 1.61457), true)).toMatchObject({ widthM: 5, lengthM: 5 });
    expect(asShown(d("point", "add-subway-elevator", 40), true)).toMatchObject({ widthM: 3 });
    expect(asShown(d("line", "widen-sidewalk", 30), true)).toMatchObject({ widthM: 10 });
  });
  it("leaves alone what is within its limits, and what has no row (a change to what is there takes its thing's size)", () => {
    for (const s of [d("point", "add-bench", 1.8, 0.6), d("point", "add-tree", 20), d("point", "remove-court", 60), d("line", "remove-road", 9.75), d("point", "no-such-type", 80)]) expect(asShown(s, true)).toBe(s);
  });
});

describe("proposal types", () => {
  it("carries every City Edit NYC type and Exit 12N's own presets, each with a kind and a default", () => {
    // the counts come from the data, so a worker may append a preset without touching this test
    const presets = (families as { presets: unknown[] }).presets.length;
    expect(PROPOSAL_TYPES.filter((t) => t.cityEditId.startsWith("v")).length).toBe(38);
    expect(PROPOSAL_TYPES.length).toBe(38 + presets);
    for (const t of PROPOSAL_TYPES) {
      expect(["point", "line"]).toContain(t.kind);
      expect(t.defaultWidthM).toBeGreaterThanOrEqual(WIDTH_LIMITS[t.kind].min);
      expect(t.defaultWidthM).toBeLessThanOrEqual(WIDTH_LIMITS[t.kind].max);
      expect(t.color).toMatch(/^#[0-9a-f]{6}$/);
    }
    expect(new Set(PROPOSAL_TYPES.map((t) => t.id)).size).toBe(38 + presets);
  });
  it("gives every type a footprint of its own (a default width and, for a place, a shape), never the fallback", () => {
    for (const t of PROPOSAL_TYPES) {
      expect(TYPE_DEFAULTS, t.id).toHaveProperty(t.id);
      if (t.kind === "point") expect(TYPE_DEFAULTS[t.id]!.shape, t.id).toBeDefined();
    }
  });
  it("has the standard NYC parkitecture (2026-11-01): courts, pits, rings and the rest, sized to the standards", () => {
    // courts and pits: the square footprint is the outline and the stamp; the model paves the real envelope inside it
    expect(TYPES_BY_ID.get("pickleball-court")).toMatchObject({ kind: "point", shape: "square", defaultWidthM: 18.3, color: typeColor("tennis-court") }); // the courts take the Players' colour (2026-11-23), the model keeps its court blue
    expect(TYPES_BY_ID.get("sand-volleyball-court")).toMatchObject({ kind: "point", shape: "square", defaultWidthM: 20 });
    expect(TYPES_BY_ID.get("sand-volleyball-court")!.color).toBe(typeColor("tennis-court")); // every court is a player's, one colour (it was a sand buff before 2026-11-23)
    expect(TYPES_BY_ID.get("ring-trek")).toMatchObject({ kind: "point", shape: "square", defaultWidthM: 5 });
    expect(TYPES_BY_ID.get("handball-court")).toMatchObject({ kind: "point", shape: "square", defaultWidthM: 10.4 });
    expect(TYPES_BY_ID.get("bocce-court")).toMatchObject({ kind: "point", shape: "square", defaultWidthM: 18.3 });
    expect(TYPES_BY_ID.get("dog-run")).toMatchObject({ kind: "point", shape: "square", defaultWidthM: 24 });
    expect(TYPES_BY_ID.get("comfort-station")).toMatchObject({ kind: "point", shape: "square", defaultWidthM: 10 });
    for (const id of ["fitness-station", "swings", "climbing-boulder", "chess-tables", "spray-shower", "mini-pitch", "picnic-area", "pergola", "shade-sail",
      "scenic-overlook", "performance-stage", "amphitheater", "community-garden", "lawn", "pollinator-meadow", "kayak-launch", "barbecue-area", "cafe-kiosk",
      "bike-repair-stand", "wayfinding-sign", "drinking-fountain", "litter-and-recycling-bins", "granite-blocks"]) expect(TYPES_BY_ID.get(id)?.kind, id).toBe("point");
    for (const id of ["jogging-loop", "add-stairs", "boardwalk"]) expect(TYPES_BY_ID.get(id)?.kind, id).toBe("line");
    // the old catch-alls no longer claim them
    expect(TYPES_BY_ID.get("tennis-court")!.description).not.toMatch(/pickleball/i);
    expect(TYPES_BY_ID.get("basketball-court")!.description).not.toMatch(/handball/i);
  });
  it("has Eric's three examples: green bike lane line, square bench, circular tree", () => {
    const bike = TYPES_BY_ID.get("add-bike-lane")!;
    expect(bike.kind).toBe("line");
    expect(bike.defaultWidthM).toBe(1.5);
    expect(bike.color).toBe(typeColor("add-bike-lane")); // Cycling's green, the wheel's anchor
    expect(TYPES_BY_ID.get("add-bench")).toMatchObject({ kind: "point", shape: "square", defaultWidthM: 1.8 });
    expect(TYPES_BY_ID.get("add-tree")).toMatchObject({ kind: "point", shape: "circle", defaultWidthM: 1.5 });
  });
  it("defaults and clamps", () => {
    expect(defaultTypeFor("line").id).toBe("add-bike-lane");
    expect(defaultTypeFor("point").id).toBe("add-tree");
    expect(typesOfKind("line").every((t) => t.kind === "line")).toBe(true);
    expect(clampWidth("line", 100)).toBe(30);
    expect(clampWidth("point", 0)).toBe(0.3);
  });
  it("offers the meeting's presets first in the place menu, and create-your-own last", () => {
    const ids = PLACE_PRESETS.map((t) => t.id);
    for (const id of ["add-tree", "add-bench", "add-seating", "food-truck", "ping-pong-table", "skate-park", "add-planter-boxes"]) expect(ids.slice(0, 9)).toContain(id);
    expect(ids[ids.length - 1]).toBe(CUSTOM_TYPE_ID);
    expect(PLACE_PRESETS.every((t) => t.kind === "point")).toBe(true);
    expect(new Set(ids).size).toBe(typesOfKind("point").filter(placeable).length);
    expect(ids.some((id) => id.startsWith("remove-") || id.startsWith("move-"))).toBe(false); // the change types are made by selecting a thing, never placed
    expect(TYPES_BY_ID.get("skate-park")).toMatchObject({ kind: "point", shape: "square" });
    expect(TYPES_BY_ID.get("add-a-path")).toMatchObject({ kind: "line" });
    for (const id of ["playground", "tennis-court", "basketball-court", "market-stalls", "public-art", "rain-garden"]) expect(ids.slice(0, 16)).toContain(id);
    // Eric's three (2026-11-01) come right after the family presets, before City Edit's street types
    for (const id of ["pickleball-court", "sand-volleyball-court", "ring-trek"]) expect(ids.slice(16, 19)).toContain(id);
  });
  it("names a drawing by its own name when it was made with create-your-own", () => {
    expect(nameOf({ typeId: CUSTOM_TYPE_ID, label: "Reading garden" })).toBe("Reading garden");
    expect(nameOf({ typeId: CUSTOM_TYPE_ID, label: null })).toBe("Create your own");
    expect(nameOf({ typeId: "add-bench" })).toBe("Add bench");
    // resolved by 52-resolve-the-type.py: the type is a real one, the name stays
    expect(nameOf({ typeId: "add-planter-boxes", label: "Reading garden" })).toBe("Reading garden");
    expect(isCustom({ typeId: "add-planter-boxes", label: "Reading garden" })).toBe(true);
    expect(isCustom({ typeId: CUSTOM_TYPE_ID })).toBe(true);
    expect(isCustom({ typeId: "add-bench", label: " " })).toBe(false);
    expect(nameOf({ typeId: "no-such-type" })).toBe("no such type");
  });
  it("finds a bundled City Edit icon for every type", () => {
    for (const t of PROPOSAL_TYPES) expect(iconFor(t.id)).toMatch(/icons\/[a-z-]+\.svg/);
  });
});

describe("an area's own place menu", () => {
  it("is exactly the listed types, in the listed order", () => {
    expect(placeMenuOf(["add-bench", "drinking-fountain", "add-planter-boxes"]).map((t) => t.id)).toEqual(["add-bench", "drinking-fountain", "add-planter-boxes"]);
  });
  it("refuses a type that is not placeable (a typo, a path, a change to what is there)", () => {
    expect(() => placeMenuOf(["add-bench", "add-benc"])).toThrow(/"add-benc"/);
    expect(() => placeMenuOf(["add-bike-lane"])).toThrow(/add-bike-lane/);
    expect(() => placeMenuOf(["remove-tree"])).toThrow(/remove-tree/);
  });
  it("takes paths only from a list of paths, and refuses an object there", () => {
    expect(pathMenuOf(["add-bike-lane", "boardwalk"]).map((t) => t.id)).toEqual(["add-bike-lane", "boardwalk"]);
    expect(() => pathMenuOf(["add-bench"])).toThrow(/add-bench/);
    expect(() => pathMenuOf(["add-bike-lan"])).toThrow(/add-bike-lan/);
  });
  it("is not limited on Exit 12N's page", () => {
    expect(MENU_IS_LIMITED).toBe(false);
  });
});

// Each area keeps its own vote types (Eric, 2026-11-15: "keep the available vote types separate per site"), while the
// interface that offers them is one: the types come from the area's file alone, so the module is built here once for
// Exit 12N's page (no area) and once for Riverside's, each from a fresh import.
describe("vote types stay separate per area", () => {
  type Types = typeof import("./10-define-proposal-types");
  async function typesFor(area: string): Promise<Types> {
    vi.resetModules();
    vi.stubEnv("VITE_AREA", area);
    try { return await import("./10-define-proposal-types"); } finally { vi.unstubAllEnvs(); }
  }
  const riversideOnly = ["ponding-after-rain", "sinkhole", "tree-wanted", "tree-not-doing-well", "bathroom-wanted", "bathroom-problem"];

  it("Exit 12N offers none of Riverside's own types, and no area's limit on its menu", async () => {
    const x = await typesFor("");
    expect(x.AREA_TYPES).toEqual([]);
    expect(x.MENU_IS_LIMITED).toBe(false);
    for (const id of riversideOnly) expect(x.TYPES_BY_ID.has(id), id).toBe(false);
    expect(x.PLACE_PRESETS.some((t) => riversideOnly.includes(t.id))).toBe(false);
    expect(x.typesOfKind("line").length).toBeGreaterThan(0); // paths are Exit 12N's
  });

  it("Riverside offers exactly its own list on the Add menu, its own types among them, and no paths", async () => {
    const r = await typesFor("riverside-85-120");
    expect(r.MENU_IS_LIMITED).toBe(true);
    expect(r.AREA_TYPES.map((t) => t.id)).toEqual(riversideOnly);
    for (const id of riversideOnly) expect(r.TYPES_BY_ID.get(id)?.kind, id).toBe("point");
    expect(r.PLACE_PRESETS.map((t) => t.id)).toEqual(["ponding-after-rain", "sinkhole", "tree-wanted", "tree-not-doing-well", "bathroom-wanted", "bathroom-problem", "drinking-fountain", "add-bench", "add-bike-parking", "litter-and-recycling-bins", "add-planter-boxes", "wayfinding-sign"]);
    expect(r.PLACE_PRESETS.some((t) => t.id === r.CUSTOM_TYPE_ID)).toBe(false); // no create-your-own
    expect(r.defaultTypeFor("point").id).toBe("ponding-after-rain");
  });

  it("Harlem offers its own list, its own reports and a fishing spot among them, and only the paths it names", async () => {
    const h = await typesFor("harlem-esplanade");
    expect(h.MENU_IS_LIMITED).toBe(true);
    expect(h.PLACE_PRESETS.length).toBeGreaterThanOrEqual(25);
    expect(h.PLACE_PRESETS.length + h.PATH_PRESETS.length).toBeLessThanOrEqual(35);
    for (const id of ["fishing-spot", "lighting-wanted", "railing-problem", "kayak-launch", "scenic-overlook", "fitness-station"]) expect(h.PLACE_PRESETS.some((t) => t.id === id), id).toBe(true);
    expect(h.PATH_PRESETS.map((t) => t.id)).toEqual(["add-bike-lane", "add-protected-bike-lane", "add-a-path", "jogging-loop", "boardwalk"]);
    expect(h.HAS_PATHS).toBe(true);
    expect(h.defaultTypeFor("line").id).toBe("add-bike-lane");
    expect(h.PLACE_PRESETS.some((t) => t.id === h.CUSTOM_TYPE_ID)).toBe(false); // no create-your-own
    const r = await typesFor("riverside-85-120");
    expect(r.PATH_PRESETS).toEqual([]);
    expect(r.HAS_PATHS).toBe(false);
    const x = await typesFor("");
    expect(x.PATH_PRESETS.map((t) => t.id)).toEqual(x.typesOfKind("line").map((t) => t.id));
    expect(x.HAS_PATHS).toBe(true);
  });

  it("the two builds do not leak into each other", async () => {
    const r = await typesFor("riverside-85-120");
    const x = await typesFor("");
    expect(r.PLACE_PRESETS.length).toBe(12);
    expect(x.PLACE_PRESETS.length).toBeGreaterThan(11);
    expect(x.PROPOSAL_TYPES.length).toBe(r.PROPOSAL_TYPES.length - riversideOnly.length);
  });
});

describe("fixed-size objects (Eric, 2026-11-16: a drinking fountain is not 40 m wide)", () => {
  // the rule is an area's own (its file's `fixedSizes`): Riverside has it, Exit 12N does not
  const riverside = fixedSizesOf(areaOf("riverside-85-120"));
  const exit12n = fixedSizesOf(null);
  it("are point types with a size of their own, a few metres at most, each a real type", () => {
    for (const id of FIXED_SIZE_TYPES) {
      const t = TYPES_BY_ID.get(id);
      expect(t, id).toBeDefined();
      expect(t!.kind, id).toBe("point");
      expect(t!.defaultWidthM, id).toBeLessThanOrEqual(5);
    }
    for (const id of ["drinking-fountain", "add-bench", "litter-and-recycling-bins", "wayfinding-sign", "add-bike-parking", "bike-repair-stand", "add-tree"]) expect(riverside.isFixedSize(id), id).toBe(true);
  });
  it("leave out everything that stands for an area or is sized by its author", () => {
    for (const id of ["tennis-court", "basketball-court", "playground", "lawn", "dog-run", "performance-stage", "picnic-area", "pergola", "skate-park", "community-garden", CUSTOM_TYPE_ID, "add-seating", "food-truck"]) expect(riverside.isFixedSize(id), id).toBe(false);
  });
  it("read back at the type's own size, whatever a stored row says", () => {
    const row = { kind: "point" as const, typeId: "drinking-fountain", widthM: 40, lengthM: 12 };
    expect(riverside.atItsOwnSize(row)).toEqual({ kind: "point", typeId: "drinking-fountain", widthM: 1.5, lengthM: null });
    const fine = { kind: "point" as const, typeId: "drinking-fountain", widthM: 1.5, lengthM: null };
    expect(riverside.atItsOwnSize(fine)).toBe(fine);
    const court = { kind: "point" as const, typeId: "tennis-court", widthM: 40, lengthM: null };
    expect(riverside.atItsOwnSize(court)).toBe(court); // a court is sized by hand
    const line = { kind: "line" as const, typeId: "add-bike-lane", widthM: 9, lengthM: null };
    expect(riverside.atItsOwnSize(line)).toBe(line);
    // a list read through it (the second thing `map` hands on is an index, not an area)
    expect([row, fine].map(riverside.atItsOwnSize).map((r) => r.widthM)).toEqual([1.5, 1.5]);
  });
  it("are Riverside's rule alone: on Exit 12N nothing is fixed and no stored size changes on a read (the review of 2026-11-16)", () => {
    for (const id of FIXED_SIZE_TYPES) expect(exit12n.isFixedSize(id), id).toBe(false);
    // the two proposals live on Exit 12N that the rule would have shrunk, to 1.0 m and to 1.8 m
    const parking = { kind: "point" as const, typeId: "add-bike-parking", widthM: 10.6, lengthM: null };
    const bench = { kind: "point" as const, typeId: "add-bench", widthM: 7.6, lengthM: null };
    expect(exit12n.atItsOwnSize(parking)).toBe(parking);
    expect(exit12n.atItsOwnSize(bench)).toBe(bench);
    expect([parking, bench].map(exit12n.atItsOwnSize).map((r) => r.widthM)).toEqual([10.6, 7.6]);
    // this test run is Exit 12N's page (no VITE_AREA): the page's own rule is the same
    expect(isFixedSize("add-bike-parking")).toBe(false);
    expect(atItsOwnSize(parking)).toBe(parking);
  });
  it("is said by the area's file, not by where the page is served from", () => {
    expect(areaOf("riverside-85-120")!.fixedSizes).toBe(true);
    expect(fixedSizesOf({ fixedSizes: false }).isFixedSize("add-bench")).toBe(false);
    // an area's own report pins have no size to change, with or without the rule
    const pins = { types: [{ id: "ponding-after-rain", label: "Ponding", description: "", kind: "point" as const, widthM: 2, shape: "circle" as const, pin: true }] };
    expect(fixedSizesOf(pins).isFixedSize("ponding-after-rain")).toBe(true);
    expect(fixedSizesOf(pins).isFixedSize("add-bench")).toBe(false);
  });
});

describe("Clay Tennis Court (Eric, 2026-11-16: all tennis courts render blue, including the clay ones)", () => {
  it("is a type named exactly so, beside Tennis Court in the Add list, in the colour of Tennis Court (the group's, 2026-11-23: the model keeps the blue)", () => {
    const t = TYPES_BY_ID.get("clay-tennis-court");
    expect(t?.label).toBe("Clay Tennis Court");
    expect(t?.kind).toBe("point");
    const ids = PLACE_PRESETS.map((p) => p.id);
    expect(ids.indexOf("clay-tennis-court")).toBe(ids.indexOf("tennis-court") + 1);
    expect(t!.color).toBe(TYPES_BY_ID.get("tennis-court")!.color); // the Players' colour, whichever surface
  });
});
