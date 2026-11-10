import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PerspectiveCamera, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { FIRST_VIEW, FIRST_VIEW_DETAIL, POSTER_AT, ROADBED, atFirstView, crownInTheWay, offRampOf, roadbedSamples, FirstViewDetail } from "./36-open-at-the-ramp";
import { pitchDegFor, placeCamera } from "./35-rig-the-camera";

type XY = [number, number];
const region = JSON.parse(readFileSync(join(__dirname, "..", "10-fetch-the-ground", "data", "region.json"), "utf8")) as { easement: { ramp: number[][][] } };
/** The off-ramp: the centreline that passes within 30 m of the poster. */
const ramp = region.easement.ramp.map((l) => l.map((p) => [p[0]!, p[1]!] as XY)).find((l) => l.some(([x, y]) => Math.hypot(x - POSTER_AT[0], y - POSTER_AT[1]) < 30))!;
const bearing = (a: XY, b: XY) => ((Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI + 360) % 360;
const angleDiff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
/** The ramp walked from its point nearest the poster, away from its north end, `m` metres. */
function along(m: number): XY {
  const pts = ramp[0]![1] > ramp[ramp.length - 1]![1] ? ramp : [...ramp].reverse();
  let i = pts.reduce((best, p, k) => (Math.hypot(p[0] - POSTER_AT[0], p[1] - POSTER_AT[1]) < Math.hypot(pts[best]![0] - POSTER_AT[0], pts[best]![1] - POSTER_AT[1]) ? k : best), 0);
  let at: XY = pts[i]!, left = m;
  while (i < pts.length - 1) {
    const next = pts[i + 1]!, d = Math.hypot(next[0] - at[0], next[1] - at[1]);
    if (d >= left) return [at[0] + ((next[0] - at[0]) * left) / d, at[1] + ((next[1] - at[1]) * left) / d];
    left -= d; at = next; i++;
  }
  return at;
}
function distanceToRamp([x, y]: XY): number {
  let best = Infinity;
  for (let i = 0; i < ramp.length - 1; i++) {
    const [ax, ay] = ramp[i]!, [bx, by] = ramp[i + 1]!, dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
    best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return best;
}
/** Where a ground point lands on a portrait phone (390 × 844) with the first view: NDC, y up. */
function onPhone(p: XY): Vector3 {
  const camera = new PerspectiveCamera(50, 390 / 844, 1, 10000);
  placeCamera(camera, FIRST_VIEW, 0, pitchDegFor(FIRST_VIEW.distance));
  return new Vector3(p[0], 0, -p[1]).project(camera);
}

describe("the first view", () => {
  it("looks down the off-ramp from its north end (the heading read from the ramp's geometry)", () => {
    const down = bearing(along(0), along(200));
    expect(down).toBeGreaterThan(200); expect(down).toBeLessThan(230); // south-west
    // the heading is the bearing from the focus to the camera: the opposite of the way it looks
    expect(angleDiff(FIRST_VIEW.headingDeg, (down + 180) % 360)).toBeLessThan(6);
  });
  it("is focused on the ramp, a little way down it from the poster", () => {
    expect(distanceToRamp([FIRST_VIEW.x, FIRST_VIEW.y])).toBeLessThan(15);
    const ahead = Math.hypot(FIRST_VIEW.x - POSTER_AT[0], FIRST_VIEW.y - POSTER_AT[1]);
    expect(ahead).toBeGreaterThan(20); expect(ahead).toBeLessThan(150);
    expect(angleDiff(bearing(POSTER_AT as XY, [FIRST_VIEW.x, FIRST_VIEW.y]), bearing(along(0), along(200)))).toBeLessThan(15);
  });
  it("is tilted and zoomed in", () => {
    const pitch = pitchDegFor(FIRST_VIEW.distance);
    expect(pitch).toBeGreaterThan(25); expect(pitch).toBeLessThan(45);
    expect(FIRST_VIEW.distance).toBeLessThanOrEqual(250);
  });
  it("puts the poster's spot low on a phone's screen and the ramp running away above it", () => {
    const poster = onPhone(POSTER_AT as XY), far = onPhone(along(300));
    expect(Math.abs(poster.x)).toBeLessThan(1); expect(poster.y).toBeGreaterThan(-1); expect(poster.y).toBeLessThan(-0.3);
    expect(Math.abs(far.x)).toBeLessThan(1); expect(far.y).toBeGreaterThan(poster.y + 0.5);
  });
});

describe("the first view's lighter detail", () => {
  it("knows the camera is on the first view, and not once it has moved, turned or zoomed away", () => {
    expect(atFirstView(FIRST_VIEW)).toBe(true);
    expect(atFirstView({ ...FIRST_VIEW, x: FIRST_VIEW.x + 0.5, headingDeg: FIRST_VIEW.headingDeg + 0.3 })).toBe(true);
    expect(atFirstView({ ...FIRST_VIEW, x: FIRST_VIEW.x + 5 })).toBe(false);
    expect(atFirstView({ ...FIRST_VIEW, headingDeg: FIRST_VIEW.headingDeg + 5 })).toBe(false);
    expect(atFirstView({ ...FIRST_VIEW, distance: FIRST_VIEW.distance * 0.9 })).toBe(false);
    expect(atFirstView({ ...FIRST_VIEW, headingDeg: 360 + FIRST_VIEW.headingDeg })).toBe(true);
  });
  it("is light from the start, and full for good as soon as the camera moves away (Home does not bring it back)", () => {
    const d = new FirstViewDetail(true);
    expect(d.light(FIRST_VIEW)).toBe(true);
    expect(d.light({ ...FIRST_VIEW, x: FIRST_VIEW.x + 20 })).toBe(false);
    expect(d.light(FIRST_VIEW)).toBe(false);
    // a page that opens elsewhere (`?view=`, a link to a proposal) is full from the start
    expect(new FirstViewDetail(false).light(FIRST_VIEW)).toBe(false);
  });
  it("is lighter than the full detail: a smaller terrain budget, no tree originals", () => {
    expect(FIRST_VIEW_DETAIL.terrain.budget).toBeLessThanOrEqual(200_000);
    expect(FIRST_VIEW_DETAIL.trees.fullM).toBe(0);
  });
});

describe("the roadbed seen through the trees on the first view", () => {
  it("finds the off-ramp among the region's ramps: the one that passes the poster", () => {
    const other: XY[] = [[500, 500], [600, 600]];
    expect(offRampOf([other, ramp])).toBe(ramp);
    expect(offRampOf([other])).toBeNull();
  });
  it("samples the roadbed ahead of the poster: along the centreline and at its edges, every few metres", () => {
    const pts = roadbedSamples(ramp, POSTER_AT as XY, { aheadM: 200, stepM: 10, halfWidthM: 6 });
    expect(pts.length).toBe(21 * 3);
    // the first row stands at the poster's nearest point on the ramp, the last 200 m down it, all on the ramp
    for (const [x, y] of pts) expect(distanceToRamp([x, y])).toBeLessThan(6.5);
    const mid = pts.filter((_, i) => i % 3 === 1);
    expect(Math.hypot(mid[0]![0] - POSTER_AT[0], mid[0]![1] - POSTER_AT[1])).toBeLessThan(10);
    expect(Math.hypot(mid[20]![0] - along(200)[0], mid[20]![1] - along(200)[1])).toBeLessThan(3);
    expect(ROADBED.halfWidthM).toBeGreaterThanOrEqual(5);
  });
  it("puts a crown in the way when the line from the camera to a roadbed point passes through it, and not otherwise", () => {
    const camera: [number, number, number] = [0, 0, 50], target: [number, number, number] = [0, 100, 0];
    // a crown on the sight line, half way, at the line's height there
    expect(crownInTheWay(camera, [target], { x: 0, y: 50, midZ: 25, rXY: 4, rZ: 4 })).toBe(true);
    // the same crown 10 m to the side: clear
    expect(crownInTheWay(camera, [target], { x: 10, y: 50, midZ: 25, rXY: 4, rZ: 4 })).toBe(false);
    // a crown beyond the target: never in the way
    expect(crownInTheWay(camera, [target], { x: 0, y: 130, midZ: -15, rXY: 4, rZ: 4 })).toBe(false);
    // a low crown under the line: clear
    expect(crownInTheWay(camera, [target], { x: 0, y: 50, midZ: 5, rXY: 4, rZ: 4 })).toBe(false);
  });
});
