import { describe, expect, it } from "vitest";
import { AREA, AREA_KEY, areaOf, dataUrl } from "./12-know-the-area";

describe("the area's data folders", () => {
  it("are Exit 12N's own when no area is named", () => {
    expect(AREA_KEY).toBe("");
    expect(AREA).toBeNull();
    expect(dataUrl("10-fetch-the-ground")).toBe("/10-fetch-the-ground/data/");
    expect(dataUrl("15-scan-the-structures", "", "/exit12n/")).toBe("/exit12n/15-scan-the-structures/data/");
  });
  it("sit under the area's key when one is", () => {
    expect(dataUrl("10-fetch-the-ground", "riverside-85-120")).toBe("/10-fetch-the-ground/data/riverside-85-120/");
    expect(dataUrl("15-scan-the-structures", "riverside-85-120", "/x/")).toBe("/x/15-scan-the-structures/data/riverside-85-120/");
  });
});

describe("an area's file", () => {
  const start = { x: 1, y: 2, headingDeg: 209, distance: 600 };
  const files = { "../10-fetch-the-ground/areas/a.json": { key: "a", name: "A", views: { start }, placeable: ["add-bench"], origin: { lat: 1, lon: 2 } },
    "../10-fetch-the-ground/areas/b.json": { key: "b", name: "B", views: {} } };
  it("is read by its key, and what the pipelines read is allowed to be there", () => {
    expect(areaOf("a", files)?.views.start).toEqual(start);
    expect(areaOf("a", files)?.placeable).toEqual(["add-bench"]);
    expect(areaOf("", files)).toBeNull();
  });
  it("must have a start view, and must exist", () => {
    expect(() => areaOf("b", files)).toThrow(/start/);
    expect(() => areaOf("c", files)).toThrow(/no 10-fetch-the-ground\/areas\/c.json/);
  });
  it("is the one in the tree for riverside-85-120", () => {
    const real = areaOf("riverside-85-120");
    expect(real?.name).toMatch(/Riverside Park/);
    expect(real?.views.start?.distance).toBeGreaterThan(0);
  });
});

describe("the Riverside menu", () => {
  const area = areaOf("riverside-85-120");
  const ids = area?.placeable ?? [];
  const own = new Set((area?.types ?? []).map((t) => t.id));
  it("lists only small, low-touch items: Harrison's report pins and the furniture, no courts, stages or buildings", async () => {
    const { placeMenuOf } = await import("@vote-on-proposals/10-define-proposal-types");
    expect(ids.length).toBeGreaterThan(5);
    placeMenuOf(ids.filter((id) => !own.has(id))); // every other id is a placeable type of Exit 12N's list
    for (const big of ["basketball-court", "tennis-court", "performance-stage", "skate-park", "playground", "comfort-station", "food-truck", "fitness-station", "climbing-boulder", "mini-pitch", "create-your-own", "picnic-area", "boardwalk"]) {
      expect(ids).not.toContain(big);
    }
    for (const small of ["add-bench", "drinking-fountain", "litter-and-recycling-bins", "add-planter-boxes", "wayfinding-sign"]) expect(ids).toContain(small);
  });
  it("has Harrison's five report pins, each a point, each in the menu, none a model of a building", () => {
    expect([...own].sort()).toEqual(["bathroom-problem", "bathroom-wanted", "ponding-after-rain", "tree-not-doing-well", "tree-wanted"]);
    for (const t of area?.types ?? []) { expect(t.kind).toBe("point"); expect(t.pin).toBe(true); expect(ids).toContain(t.id); }
    expect(area?.types?.find((t) => t.id === "ponding-after-rain")?.photo).toBe(true);
    expect(area?.types?.find((t) => t.id === "tree-not-doing-well")?.snapToTree).toBe(true);
    expect(area?.families?.[0]?.id).toBe("reports");
    expect(Object.keys(area?.families?.[0]?.types ?? {}).sort()).toEqual([...own].sort());
  });
  it("opens on the stretch from W 100th to W 119th St, with the whole board a view away", () => {
    expect(area?.views.start).toEqual(area?.views.pilot);
    expect(area?.views.whole?.distance).toBeGreaterThan(area?.views.start?.distance ?? Infinity);
  });
  it("says the tree caveat in one line", () => {
    expect(area?.help?.tree).toMatch(/root zones/);
    expect(area?.help?.tree).toMatch(/landscape architect/);
  });
});
