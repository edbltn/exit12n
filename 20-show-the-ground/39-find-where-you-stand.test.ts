import { describe, expect, it } from "vitest";
import { PerspectiveCamera } from "three";
import { CameraRig } from "./35-rig-the-camera";
import { APPROXIMATE_FIX_M, DOUBLE_TAP_MS, LOCATE_GLYPH, sayApproximate, LOCATION_OFF, MAGNETIC_DECLINATION_DEG, STAND_DISTANCE_M, VAGUE_FIX_M, askWhereYouAre, compassHeading, headingStep, hereGlyph, mapHeadingFor, moveTheFigureTo, sayWhere, standingFrom, tapIs, tellWhere, willFlyOnOpen, type GeoLike } from "./39-find-where-you-stand";

const START = { x: -86, y: -86, headingDeg: 34, distance: 100 };
const RIVERSIDE_START = { x: 293, y: 472, headingDeg: 209, distance: 650 };
/** A flat world: local x, y are the latitude and longitude offsets in metres; "inside" is a 100 m box. */
const toLocal = (lat: number, lon: number): [number, number] => [lon, lat];
const inside = (x: number, y: number) => Math.abs(x) <= 100 && Math.abs(y) <= 100;

describe("where the visitor stands", () => {
  it("inside the area, the view is over them, facing the way the area's own first view faces", () => {
    const s = standingFrom({ fix: { lat: 20, lon: 30, accuracyM: 12 } }, toLocal, inside, START);
    expect(s).toEqual({ kind: "here", pose: { x: 30, y: 20, headingDeg: 34, distance: 100 } });
  });

  it("a wide first view (a whole park) comes in to a walking view", () => {
    const s = standingFrom({ fix: { lat: 0, lon: 0, accuracyM: 5 } }, toLocal, inside, RIVERSIDE_START);
    expect(s.kind === "here" && s.pose.distance).toBe(STAND_DISTANCE_M);
    expect(s.kind === "here" && s.pose.headingDeg).toBe(209);
  });

  it("outside the area is outside, not a view", () => {
    expect(standingFrom({ fix: { lat: 500, lon: 0, accuracyM: 5 } }, toLocal, inside, START)).toEqual({ kind: "outside" });
  });

  it("a fix too wide to tell where in the area is vague, even when its centre is inside", () => {
    const s = standingFrom({ fix: { lat: 0, lon: 0, accuracyM: VAGUE_FIX_M + 1 } }, toLocal, inside, START);
    expect(s).toEqual({ kind: "vague", accuracyM: VAGUE_FIX_M + 1 });
  });

  it("a refusal and a failure are told apart", () => {
    expect(standingFrom({ error: "denied" }, toLocal, inside, START)).toEqual({ kind: "denied" });
    expect(standingFrom({ error: "unavailable" }, toLocal, inside, START)).toEqual({ kind: "unavailable" });
  });

  it("every outcome has a line that says why the view did not move, and none mentions a mouse", () => {
    const outcomes = [{ kind: "outside" }, { kind: "vague", accuracyM: 800 }, { kind: "denied" }, { kind: "unavailable" }] as const;
    for (const o of outcomes) {
      const line = sayWhere(o, "Riverside Park");
      expect(line.length).toBeGreaterThan(10);
      expect(line).not.toMatch(/click|mouse|cursor/i);
    }
    expect(sayWhere({ kind: "outside" }, "Riverside Park")).toContain("Riverside Park");
    expect(sayWhere({ kind: "vague", accuracyM: 812 }, "Exit 12N")).toContain("812");
  });
});

describe("opening on the visitor", () => {
  it("only when the address names no view of its own and the camera has not been moved", () => {
    expect(willFlyOnOpen("", START, START)).toBe(true);
    expect(willFlyOnOpen("?p=ab12-a-bench", START, START)).toBe(false);
    expect(willFlyOnOpen("?view=ramp", START, START)).toBe(false);
    expect(willFlyOnOpen("?distance=300", START, START)).toBe(false);
    expect(willFlyOnOpen("?tip=0", START, START)).toBe(true);
    expect(willFlyOnOpen("", { ...START, x: START.x + 50 }, START)).toBe(false);
  });
});

describe("asking the browser", () => {
  const geo = (call: (ok: (p: unknown) => void, fail: (e: unknown) => void) => void): GeoLike => ({ getCurrentPosition: (ok, fail) => call(ok as never, fail as never) });
  it("a position comes back as a fix", async () => {
    const r = await askWhereYouAre(geo((ok) => ok({ coords: { latitude: 40.8, longitude: -73.9, accuracy: 20 } })));
    expect(r).toEqual({ fix: { lat: 40.8, lon: -73.9, accuracyM: 20 } });
  });
  it("PERMISSION_DENIED (code 1) is denied; any other error is unavailable", async () => {
    expect(await askWhereYouAre(geo((_ok, fail) => fail({ code: 1 })))).toEqual({ error: "denied" });
    expect(await askWhereYouAre(geo((_ok, fail) => fail({ code: 2 })))).toEqual({ error: "unavailable" });
    expect(await askWhereYouAre(geo((_ok, fail) => fail({ code: 3 })))).toEqual({ error: "unavailable" });
  });
  it("a browser with no geolocation, or one that throws, is unavailable", async () => {
    expect(await askWhereYouAre(undefined)).toEqual({ error: "unavailable" });
    expect(await askWhereYouAre({ getCurrentPosition: () => { throw new Error("blocked"); } })).toEqual({ error: "unavailable" });
  });
});

describe("how far out the view over the visitor stands (Eric, 2026-11-16: it zoomed in a bit too far)", () => {
  it("shows them with a block or so of park around them: 300 m out, twice what it was", () => {
    expect(STAND_DISTANCE_M).toBe(300);
  });
});

describe("the compass: which way the phone faces", () => {
  it("on an iPhone is webkitCompassHeading, the top of the phone clockwise from magnetic north", () => {
    expect(compassHeading({ webkitCompassHeading: 75, webkitCompassAccuracy: 10, alpha: 200, absolute: false }, 0)).toBe(75);
    expect(compassHeading({ webkitCompassHeading: 0, webkitCompassAccuracy: 15, alpha: null }, 0)).toBe(0); // north is a heading, not a missing one
  });
  it("is nothing while the iPhone's compass has no reading (accuracy below zero)", () => {
    expect(compassHeading({ webkitCompassHeading: 0, webkitCompassAccuracy: -1, alpha: 10 }, 0)).toBeNull();
  });
  it("elsewhere is 360 minus alpha of an absolute reading (alpha turns anticlockwise)", () => {
    expect(compassHeading({ alpha: 90, absolute: true }, 0)).toBe(270);
    expect(compassHeading({ alpha: 0, absolute: true }, 0)).toBe(0);
  });
  it("is nothing from a reading that is not tied to north, or from a device with no sensor (alpha null)", () => {
    expect(compassHeading({ alpha: 90, absolute: false }, 0)).toBeNull();
    expect(compassHeading({ alpha: null, absolute: true }, 0)).toBeNull();
    expect(compassHeading({}, 0)).toBeNull();
  });
  it("follows the screen when the phone is held on its side: what is up on the screen, not the phone's top", () => {
    expect(compassHeading({ webkitCompassHeading: 350, webkitCompassAccuracy: 5 }, 90)).toBe(80);
    expect(compassHeading({ alpha: 90, absolute: true }, 270)).toBe(180);
  });
});

describe("the compass: the map's heading for it", () => {
  it("puts what is ahead of the phone up: the camera stands behind the visitor, so its bearing from the focus is the opposite way", () => {
    // facing true north: the camera south of the focus (bearing 180), looking north
    expect(mapHeadingFor(-MAGNETIC_DECLINATION_DEG, MAGNETIC_DECLINATION_DEG)).toBeCloseTo(180, 9);
    expect(mapHeadingFor(90, 0)).toBeCloseTo(270, 9);
    expect(mapHeadingFor(270, 0)).toBeCloseTo(90, 9);
  });
  it("corrects magnetic north to true north for New York (about 12.5° west in 2026)", () => {
    expect(MAGNETIC_DECLINATION_DEG).toBeLessThan(-12);
    expect(MAGNETIC_DECLINATION_DEG).toBeGreaterThan(-13);
    expect(mapHeadingFor(0, MAGNETIC_DECLINATION_DEG)).toBeCloseTo(180 + MAGNETIC_DECLINATION_DEG, 9);
  });
});

describe("the compass: a steady hand", () => {
  it("lets a reading through only once it has moved past the jitter, the short way round", () => {
    expect(headingStep(null, 40)).toBe(40);
    expect(headingStep(40, 40.3)).toBeNull();
    expect(headingStep(40, 41.2)).toBe(41.2);
    expect(headingStep(359.8, 0.1)).toBeNull(); // 0.3° across north, not 359.7°
    expect(headingStep(359, 2)).toBe(2);
  });
});

describe("the location button: one tap or two", () => {
  it("a tap acts at once; a second tap soon after it is the double tap that turns the compass on", () => {
    expect(tapIs(null, 1000)).toBe("first");
    expect(tapIs(1000, 1000 + DOUBLE_TAP_MS)).toBe("second");
    expect(tapIs(1000, 1001 + DOUBLE_TAP_MS)).toBe("first");
  });
  it("waits for nothing: the window is only how soon a second tap must come", () => {
    expect(DOUBLE_TAP_MS).toBeGreaterThanOrEqual(300);
    expect(DOUBLE_TAP_MS).toBeLessThanOrEqual(500);
  });
});

describe("the mark where the visitor stands", () => {
  it("is a standing person where no other person is on the map", () => {
    const g = hereGlyph("person");
    expect(g).toContain('<circle cx="13" cy="6.5" r="5"/>'); // the head
    expect(g).toContain('class="ring"');
  });
  it("is a pin, not a second person, where the camera's figure stands on the map (73): the same box, its tip on the spot", () => {
    const g = hereGlyph("pin");
    expect(g).not.toContain('<circle cx="13" cy="6.5" r="5"/>');
    expect(g).toContain('width="26" height="40"');
    expect(g).toContain('class="ring"'); // it still pulses once on the tap
    expect(g).toMatch(/<path d="M13 37[^"]*z"\/>/); // drawn from its tip, the bottom middle of the box
  });
});

describe("location off (Eric, 11/21: just say it, and offer the location button)", () => {
  it("says exactly 'Location is off for this page', with nothing after it", () => {
    expect(LOCATION_OFF).toBe("Location is off for this page");
    expect(sayWhere({ kind: "denied" }, "Exit 12N")).toBe(LOCATION_OFF);
  });
  it("comes with the location button: the cluster's icon and its action, and no other outcome has one", () => {
    let found = 0;
    const told = tellWhere({ kind: "denied" }, "Exit 12N", () => { found++; });
    expect(told.text).toBe(LOCATION_OFF);
    expect(told.action).toMatchObject({ label: "Show where I am", icon: LOCATE_GLYPH });
    told.action!.run();
    expect(found).toBe(1);
    for (const o of [{ kind: "outside" }, { kind: "vague", accuracyM: 800 }, { kind: "unavailable" }] as const) {
      expect(tellWhere(o, "Exit 12N", () => {}).action).toBeUndefined();
    }
  });
});

describe("the location button and the blue figure", () => {
  const BOUNDS: [number, number, number, number] = [-5000, -5000, 5000, 5000];
  const rigAt = () => {
    const rig = new CameraRig(new PerspectiveCamera(45, 1.6, 2, 30000), { heightAt: () => 0, bounds: BOUNDS });
    rig.goTo({ x: 10, y: 20, headingDeg: 30, distance: 400 }, false);
    return rig;
  };
  it("stands the figure (the rig's focus) on the position the location gave, within a metre", async () => {
    for (const compassOn of [false, true]) {
      const rig = rigAt();
      const s = standingFrom({ fix: { lat: -86.4, lon: 93.7, accuracyM: 12 } }, toLocal, inside, START);
      if (s.kind !== "here") throw new Error("expected inside");
      await moveTheFigureTo(rig, s.pose, compassOn, 0);
      expect(Math.hypot(rig.pose.x - 93.7, rig.pose.y - -86.4)).toBeLessThan(1);
      expect(Math.hypot(rig.target.x - 93.7, rig.target.y - -86.4)).toBeLessThan(1);
    }
  });
});


describe("a wide fix is centred on anyway, said to be approximate (Eric, 11/22: the location button always goes to him)", () => {
  it("the bounds: approximate past 300 m, too wide only past 2000 m", () => {
    expect(APPROXIMATE_FIX_M).toBe(300);
    expect(VAGUE_FIX_M).toBe(2000);
  });
  it("a close fix on the land: the camera moves there, nothing said", () => {
    expect(standingFrom({ fix: { lat: 20, lon: 30, accuracyM: 12 } }, toLocal, inside, START)).toEqual({ kind: "here", pose: { x: 30, y: 20, headingDeg: 34, distance: 100 } });
  });
  it("a wide fix (an iPad without GPS, 1200 m): the camera moves there too, and the notice says it is approximate", () => {
    const s = standingFrom({ fix: { lat: 20, lon: 30, accuracyM: 1200 } }, toLocal, inside, START);
    expect(s).toEqual({ kind: "here", pose: { x: 30, y: 20, headingDeg: 34, distance: 100 }, approximateM: 1200 });
    expect(sayApproximate(1200)).toBe("Your position is approximate, to within 1200 m: the map is centred on it");
    expect(standingFrom({ fix: { lat: 20, lon: 30, accuracyM: APPROXIMATE_FIX_M } }, toLocal, inside, START)).not.toHaveProperty("approximateM");
  });
  it("too wide (past 2000 m), or off the map: today's line, and the view stays", () => {
    const wide = standingFrom({ fix: { lat: 0, lon: 0, accuracyM: 2500 } }, toLocal, inside, START);
    expect(wide).toEqual({ kind: "vague", accuracyM: 2500 });
    expect(sayWhere(wide as { kind: "vague"; accuracyM: number }, "Exit 12N")).toBe("Your phone can place you only to within 2500 m, too wide to centre the map on you");
    expect(standingFrom({ fix: { lat: 500, lon: 0, accuracyM: 1200 } }, toLocal, inside, START)).toEqual({ kind: "outside" });
  });
});

describe("Eric at W 116th St and Riverside Drive (11/22, 40.8094, -73.9654): the point through the real map", async () => {
  const { readFileSync } = await import("node:fs");
  const { LocalMetres } = await import("./10-measure-in-metres");
  const { Region } = await import("./25-mark-the-region");
  const region = Region.fromFile(JSON.parse(readFileSync(new URL("../10-fetch-the-ground/data/region.json", import.meta.url), "utf8")));
  const grid = JSON.parse(readFileSync(new URL("../10-fetch-the-ground/data/heights.json", import.meta.url), "utf8"));
  const local = new LocalMetres(grid.origin);
  const toLocal = (lat: number, lon: number) => local.toLocal(lat, lon);
  const at116 = (accuracyM: number) => ({ fix: { lat: 40.8094, lon: -73.9654, accuracyM } });
  it("is on the land the page draws and places on (tier 1, the neighbourhood)", () => {
    const [x, y] = toLocal(40.8094, -73.9654);
    console.info("116th and Riverside in local metres", x, y, "tier", region.tierAt(x!, y!));
    expect(region.contains(x!, y!)).toBe(true);
  });
  it("a close fix there moves the camera; a wide one (as an iPad gives) now does too, said to be approximate", () => {
    const contains = (x: number, y: number) => region.contains(x, y);
    expect(standingFrom(at116(20), toLocal, contains, START).kind).toBe("here");
    const wide = standingFrom(at116(1200), toLocal, contains, START);
    expect(wide.kind === "here" && wide.approximateM).toBe(1200);
  });
  it("clearly outside (40.80, -73.99): outside, and the view stays", () => {
    expect(standingFrom({ fix: { lat: 40.80, lon: -73.99, accuracyM: 20 } }, toLocal, (x, y) => region.contains(x, y), START)).toEqual({ kind: "outside" });
    expect(standingFrom({ fix: { lat: 40.80, lon: -73.99, accuracyM: 1500 } }, toLocal, (x, y) => region.contains(x, y), START, (x, y) => region.nearestInside(x, y))).toEqual({ kind: "outside" });
  });
  it("a fix outside stays outside even when its accuracy circle reaches the area", () => {
    const [x, y] = toLocal(40.8094, -73.9654);
    const off = local.toLatLon(x! - 0.487 * 170, y! - 0.874 * 170);   // 170 m south-west: 100 m out past the edge
    const s = standingFrom({ fix: { lat: off.lat, lon: off.lon, accuracyM: 150 } }, toLocal, (px, py) => region.contains(px, py), START, (px, py) => region.nearestInside(px, py));
    const [ox, oy] = toLocal(off.lat, off.lon);
    expect(region.contains(ox!, oy!)).toBe(false);
    expect(s).toEqual({ kind: "outside" });
    // its circle not reaching the drawn area (to within 20 m): outside, as before
    expect(standingFrom({ fix: { lat: off.lat, lon: off.lon, accuracyM: 20 } }, toLocal, (px, py) => region.contains(px, py), START, (px, py) => region.nearestInside(px, py))).toEqual({ kind: "outside" });
  });
  it("placing there is allowed on the page: Place here at his point is on the land (inRegion)", async () => {
    const { pickWhereTheFigureStands } = await import("@draw-proposals/16-place-where-the-figure-stands");
    const [x, y] = toLocal(40.8094, -73.9654);
    expect(pickWhereTheFigureStands({ x: x!, y: y! }, { toLatLon: (a, b) => local.toLatLon(a, b), heightAt: () => 10, tierAt: (a, b) => region.tierAt(a, b) }).inRegion).toBe(true);
  });
});

describe("location readings", () => {
  it("weights precise readings and discards inaccurate readings", async () => {
    const { averageFixes } = await import("./39-find-where-you-stand");
    const fix = averageFixes([{ lat: 40.8, lon: -73.9, accuracyM: 10 }, { lat: 40.8001, lon: -73.9001, accuracyM: 20 }, { lat: 41, lon: -74, accuracyM: 500 }]);
    expect(fix?.lat).toBeCloseTo(40.80002, 6);
  });
  it("does not snap an outside point to a nearby park", () => {
    expect(standingFrom({ fix: { lat: 101, lon: 0, accuracyM: 20 } }, toLocal, inside, START, () => ({ x: 0, y: 100, outsideM: 1 }))).toEqual({ kind: "outside" });
  });
});
