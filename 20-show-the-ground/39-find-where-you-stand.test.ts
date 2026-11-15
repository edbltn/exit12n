import { describe, expect, it } from "vitest";
import { STAND_DISTANCE_M, VAGUE_FIX_M, askWhereYouAre, sayWhere, standingFrom, willFlyOnOpen, type GeoLike } from "./39-find-where-you-stand";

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
