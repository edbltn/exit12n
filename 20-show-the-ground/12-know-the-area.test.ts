import { describe, expect, it } from "vitest";
import { AREA, AREA_KEY, areaOf, dataUrl, groundViewName } from "./12-know-the-area";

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

it("uses compact ground data only for Exit 12N", () => {
  expect(groundViewName("site.json", "")).toBe("site-view.json");
  expect(groundViewName("streets.json", "")).toBe("streets-view.json");
  expect(groundViewName("site.json", "riverside-85-120")).toBe("site.json");
  expect(groundViewName("streets.json", "riverside-85-120")).toBe("streets.json");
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
  it("has Harrison's report pins and the Sinkhole, each a point, each in the menu, none a model of a building", () => {
    expect([...own].sort()).toEqual(["bathroom-problem", "bathroom-wanted", "ponding-after-rain", "sinkhole", "tree-not-doing-well", "tree-wanted"]);
    for (const t of area?.types ?? []) { expect(t.kind).toBe("point"); expect(t.pin).toBe(true); expect(ids).toContain(t.id); }
    expect(area?.types?.find((t) => t.id === "ponding-after-rain")?.photo).toBe(true);
    // the Riverside Park Conservancy's volunteer program by its name (granola, from the Harrison notes, 11/24); the id stays, so reports kept stay this type
    expect(area?.types?.find((t) => t.id === "ponding-after-rain")?.label).toBe("Flooding or ponding (Rain Corps)");
    expect(area?.types?.find((t) => t.id === "sinkhole")).toMatchObject({ label: "Sinkhole", kind: "point", pin: true, photo: true });
    expect(ids.length).toBe(12); // Riverside's simple mode: twelve kinds, one level in the Add menu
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

describe("the features a page has (the panel+phases round, 2026-11-19)", () => {
  const start = { x: 1, y: 2, headingDeg: 209, distance: 600 };
  const file = (extra: object) => ({ "../10-fetch-the-ground/areas/f.json": { key: "f", name: "F", views: { start }, ...extra } });

  it("are all on for Exit 12N, the conditional-vote circle too (2026-11-21: the pin wears it, so the panel's agrees)", async () => {
    const { featuresOf, FEATURE_NAMES } = await import("./12-know-the-area");
    const f = featuresOf(null);
    for (const name of FEATURE_NAMES) expect(f[name]).toBe(name !== "phases");
  });
  it("are all on for every area too: Riverside has Exit 12N's menus and behaviour, only its extent and catalogue differ (Eric, 11/24)", async () => {
    const { featuresOf, FEATURE_NAMES } = await import("./12-know-the-area");
    for (const name of FEATURE_NAMES) expect(featuresOf(areaOf("riverside-85-120"))[name]).toBe(true);
    const a = areaOf("f", file({ features: { panel: true } }));
    for (const name of FEATURE_NAMES) expect(featuresOf(a)[name]).toBe(true);
  });
  it("are Exit 12N's exactly on Riverside, whose own file also names all ten on and asks no name (parity, Eric 11/24)", async () => {
    const { featuresOf, FEATURE_NAMES } = await import("./12-know-the-area");
    const riverside = areaOf("riverside-85-120");
    expect(featuresOf(riverside)).toEqual({ ...featuresOf(null), phases: true });
    for (const name of FEATURE_NAMES) expect(riverside!.features?.[name]).toBe(true);
    expect(riverside!.askName).toBeUndefined();
  });
  it("refuse a name the page does not know", () => {
    expect(() => areaOf("f", file({ features: { panle: true } }))).toThrow(/features/);
  });
});

describe("the top map's switches", () => {
  const start = { x: 1, y: 2, headingDeg: 209, distance: 600 };
  it("default to Eric's answers: votes up to the phase, joint votes pending, phases stacked", async () => {
    const { topMapSwitchesOf } = await import("./12-know-the-area");
    expect(topMapSwitchesOf(null, "")).toEqual({ phaseVotes: "upto", ghosts: "after", phases: "pool" });
  });
  it("take an area's own defaults, then the address's, and ignore a value they do not know", async () => {
    const { topMapSwitchesOf } = await import("./12-know-the-area");
    const area = areaOf("f", { "../10-fetch-the-ground/areas/f.json": { key: "f", name: "F", views: { start }, topMap: { phases: "pool" } } });
    expect(topMapSwitchesOf(area, "")).toEqual({ phaseVotes: "upto", ghosts: "after", phases: "pool" });
    expect(topMapSwitchesOf(area, "?view=ramp&phaseVotes=exact&ghosts=always&phases=stack")).toEqual({ phaseVotes: "exact", ghosts: "always", phases: "stack" });
    expect(topMapSwitchesOf(null, "?phaseVotes=sometimes&ghosts=")).toEqual({ phaseVotes: "upto", ghosts: "after", phases: "pool" });
  });
});

it('disables turns for Exit 12N and Père-Marquette while retaining Riverside turns', async () => {
  const { featuresOf, areaOf } = await import('./12-know-the-area');
  expect(featuresOf(null).phases).toBe(false);
  expect(featuresOf(areaOf('pere-marquette')).phases).toBe(false);
  expect(featuresOf(areaOf('riverside-85-120')).phases).toBe(true);
});

it('uses Exit 12N’s rendering profile for Montréal without changing Riverside assets', async () => {
  const { exit12nProfileOf, areaOf } = await import('./12-know-the-area');
  expect(exit12nProfileOf(null)).toBe(true);
  expect(exit12nProfileOf(areaOf('pere-marquette'))).toBe(true);
  expect(exit12nProfileOf(areaOf('riverside-85-120'))).toBe(false);
});
