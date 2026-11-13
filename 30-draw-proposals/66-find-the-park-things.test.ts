import { describe, expect, it } from "vitest";
import { buildingThing, courtKindOfSport, facilityThing, inTheParkSchema, sourcesLine, thingsFromTheParkFile } from "./66-find-the-park-things";
import { thingName } from "./65-pick-what-is-there";

const sq = (cx: number, cy: number, w = 10, h = 20): [number, number][] => [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]];
const fac = (over: object = {}) => ({ id: "fac:1", sport: "handball", label: "Handball court", name: null, place: "Riverside Park", surface: "Asphalt", ring: sq(0, 0),
  sources: [{ source: "parks", ref: "B237-HANDBALL-2", detail: "Handball, Asphalt", sport: "handball" }, { source: "osm", ref: "way/9", detail: "leisure=pitch, sport=handball", sport: "handball" }], ...over });
const bld = (over: object = {}) => ({ id: "bin:1089101", name: null, use: "Comfort station", heightM: 3, builtYear: 1937, ring: sq(50, 50, 8, 6),
  sources: [{ source: "footprints", ref: "BIN 1089101", detail: "NYC building footprints" }, { source: "osm", ref: "way/5", detail: "name and use from OpenStreetMap" }], ...over });

describe("a facility as a thing already in the park", () => {
  it("is a court of its sport, named by what it is and, when it has one, its name", () => {
    const t = facilityThing(fac());
    expect(t.kind).toBe("court");
    expect(t.id).toMatch(/^area:court:[0-9a-f]{8}$/);
    expect(t.label).toBe("handball court");
    expect(thingName(t)).toBe("Handball court");
    expect(thingName(facilityThing(fac({ name: "Riverside Clay Courts", sport: "tennis", label: "Tennis court" })))).toBe("Tennis court · Riverside Clay Courts");
    expect(t.sport).toBe("handball");
    expect(t.x).toBeCloseTo(0); expect(t.y).toBeCloseTo(0);
  });
  it("keeps its sources for the card, each source once, said in words", () => {
    expect(sourcesLine(facilityThing(fac()))).toBe("NYC Parks athletic facilities and OpenStreetMap");
    expect(sourcesLine(facilityThing(fac({ sources: [{ source: "osm", ref: "way/9", detail: null, sport: "handball" }] })))).toBe("OpenStreetMap only");
  });
  it("draws as the court of its sport (a soccer field as a pitch, a softball field as a diamond)", () => {
    expect(courtKindOfSport("tennis")).toBe("tennis");
    expect(courtKindOfSport("soccer")).toBe("pitch");
    expect(courtKindOfSport("football")).toBe("pitch");
    expect(courtKindOfSport("softball")).toBe("diamond");
    expect(courtKindOfSport("baseball")).toBe("diamond");
    expect(courtKindOfSport("track")).toBe("track");
    expect(courtKindOfSport("pingpong")).toBe("pitch");
  });
});

describe("a building in the park as a thing", () => {
  it("is a building with a name, a use and its source", () => {
    const t = buildingThing(bld());
    expect(t.kind).toBe("building");
    expect(t.id).toMatch(/^area:building:[0-9a-f]{8}$/);
    expect(thingName(t)).toBe("Comfort station");
    expect(thingName(buildingThing(bld({ name: "Peter Jay Sharp Volunteer House", use: "Building" })))).toBe("Building · Peter Jay Sharp Volunteer House");
    expect(sourcesLine(t)).toBe("NYC building footprints (BIN 1089101) and OpenStreetMap");
    expect(t.heightM).toBe(3);
  });
});

describe("the file", () => {
  const file = { origin: { lat: 40.8, lon: -73.97 }, answered: { parks: "live" }, report: {}, facilities: [fac(), fac({ id: "fac:2", ring: sq(40, 0) })], buildings: [bld(), bld({ id: "bin:2", ring: sq(900, 900) })] };
  it("parses and becomes things on the board only", () => {
    inTheParkSchema.parse(file);
    const things = thingsFromTheParkFile(inTheParkSchema.parse(file), (x, y) => Math.abs(x) < 500 && Math.abs(y) < 500);
    expect(things.map((t) => t.kind).sort()).toEqual(["building", "court", "court"]);
  });
  it("refuses a file that is not that shape, with where", () => {
    expect(() => inTheParkSchema.parse({ ...file, facilities: [{ id: 1 }] })).toThrow();
  });
});

describe("Exit 12N (no area) asks for no area-only file", () => {
  it("loadParkThings makes no request at all when no area is set, and finds nothing", async () => {
    const { vi } = await import("vitest");
    const { loadParkThings } = await import("./66-find-the-park-things");
    const asked: string[] = [];
    vi.stubGlobal("fetch", (url: string) => { asked.push(String(url)); return Promise.resolve(new Response("", { status: 404 })); });
    try {
      expect(await loadParkThings({ region: { contains: () => true } } as never)).toEqual([]);
      expect(asked).toEqual([]); // in-the-park.json is an area's file: Exit 12N's build neither carries nor asks for it
    } finally { vi.unstubAllGlobals(); }
  });
});
