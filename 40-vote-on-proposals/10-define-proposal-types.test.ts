import { describe, expect, it } from "vitest";
import { typeColor } from "./12-group-the-types";
import { CUSTOM_TYPE_ID, isCustom, PLACE_PRESETS, PROPOSAL_TYPES, TYPES_BY_ID, WIDTH_LIMITS, clampWidth, defaultTypeFor, iconFor, nameOf, typesOfKind } from "./10-define-proposal-types";

describe("proposal types", () => {
  it("carries every City Edit NYC type and Exit 12N's own presets, each with a kind and a default", () => {
    expect(PROPOSAL_TYPES.filter((t) => t.cityEditId.startsWith("v")).length).toBe(38);
    expect(PROPOSAL_TYPES.length).toBe(50);
    for (const t of PROPOSAL_TYPES) {
      expect(["point", "line"]).toContain(t.kind);
      expect(t.defaultWidthM).toBeGreaterThanOrEqual(WIDTH_LIMITS[t.kind].min);
      expect(t.defaultWidthM).toBeLessThanOrEqual(WIDTH_LIMITS[t.kind].max);
      expect(t.color).toMatch(/^#[0-9a-f]{6}$/);
    }
    expect(new Set(PROPOSAL_TYPES.map((t) => t.id)).size).toBe(50);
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
    expect(new Set(ids).size).toBe(typesOfKind("point").length);
    expect(TYPES_BY_ID.get("skate-park")).toMatchObject({ kind: "point", shape: "square" });
    expect(TYPES_BY_ID.get("add-a-path")).toMatchObject({ kind: "line" });
    for (const id of ["playground", "tennis-court", "basketball-court", "market-stalls", "public-art", "rain-garden"]) expect(ids.slice(0, 15)).toContain(id);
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
