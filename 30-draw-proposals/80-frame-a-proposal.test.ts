import { describe, expect, it } from "vitest";
import { framePose, type Framed } from "./80-frame-a-proposal";
import { RIG, pitchDegFor } from "@show-the-ground/35-rig-the-camera";

const flat = () => 10;
const angleDiff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
/** Whether the camera looks along a bearing either way (a heading and its opposite frame the same axis). */
const alongAxis = (heading: number, axis: number) => Math.min(angleDiff(heading, axis), angleDiff(heading, axis + 180));
const point = (o: Partial<Framed> = {}): Framed => ({ kind: "point", coords: [[0, 0, 10]], widthM: 6, ...o });

describe("framing a proposal", () => {
  it("looks along a path", () => {
    // a path running north-east (bearing 45°)
    const path: Framed = { kind: "line", coords: [[0, 0, 10], [50, 50, 10], [100, 100, 10]], widthM: 3 };
    const pose = framePose(path, { heightAt: flat });
    expect(alongAxis(pose.headingDeg, 45)).toBeLessThan(12);
    expect(Math.hypot(pose.x - 50, pose.y - 50)).toBeLessThan(5); // centred on its middle
  });
  it("faces the long side of a court", () => {
    // 15 m wide, 28 m long, turned 30° clockwise from north: the long side runs at 30°, so the camera looks across it
    const court = point({ shape: "square", widthM: 15, lengthM: 28, rotationDeg: 30 });
    expect(alongAxis(framePose(court, { heightAt: flat }).headingDeg, 120)).toBeLessThan(12);
    // the same court with its width the longer side: the camera looks along the turned north instead
    const wide = point({ shape: "square", widthM: 28, lengthM: 15, rotationDeg: 30 });
    expect(alongAxis(framePose(wide, { heightAt: flat }).headingDeg, 30)).toBeLessThan(12);
  });
  it("looks along a path even on a slope, from its lower end", () => {
    // a path running south-west down a slope that falls to the west: along it, from the lower (south-west) end's side
    const slope = (x: number) => 10 + 0.3 * x;
    const path: Framed = { kind: "line", coords: [[0, 0, 10], [-40, -63, 10]], widthM: 2.3 };
    const pose = framePose(path, { heightAt: slope, fromHeadingDeg: 240 });
    expect(alongAxis(pose.headingDeg, 212.4)).toBeLessThan(8);
  });
  it("stands on the downhill side of a slope", () => {
    // the ground rises to the east: the camera stands west of it, looking uphill at the slope
    const slope = (x: number) => 10 + 0.3 * x;
    const pose = framePose(point(), { heightAt: slope });
    expect(angleDiff(pose.headingDeg, 270)).toBeLessThan(50);
    // and of the court's two long sides, it takes the lower one
    const court = point({ shape: "square", widthM: 15, lengthM: 28, rotationDeg: 0 });
    expect(angleDiff(framePose(court, { heightAt: slope }).headingDeg, 270)).toBeLessThan(12);
  });
  it("never stands inside a building or under a deck", () => {
    // a tall block over everything west of x = -20: the court's west side is out, so it looks from the east
    const block = (x: number) => (x < -20 ? 400 : null);
    const court = point({ shape: "square", widthM: 15, lengthM: 28, rotationDeg: 0 });
    const pose = framePose(court, { heightAt: flat, topAt: block });
    expect(angleDiff(pose.headingDeg, 90)).toBeLessThan(12);
    // a deck 15 m over the ground east and west: never under it, whatever the side
    const deck = (x: number) => (Math.abs(x) > 30 ? 25 : null);
    const p2 = framePose(court, { heightAt: flat, topAt: deck });
    const pitch = (pitchDegFor(p2.distance) * Math.PI) / 180, h = (p2.headingDeg * Math.PI) / 180;
    const camX = p2.x + p2.distance * Math.cos(pitch) * Math.sin(h), camZ = 10 + p2.distance * Math.sin(pitch);
    expect(Math.abs(camX) <= 30 || camZ > 25 + 3).toBe(true);
  });
  it("keeps the turn short when nothing else decides", () => {
    const pose = framePose(point({ shape: "circle" }), { heightAt: flat, fromHeadingDeg: 200 });
    expect(angleDiff(pose.headingDeg, 200)).toBeLessThan(25);
  });
  it("frames a bigger thing from further away, within bounds", () => {
    const small = framePose(point({ widthM: 4 }), { heightAt: flat }).distance;
    const big = framePose(point({ widthM: 60 }), { heightAt: flat }).distance;
    const long = framePose({ kind: "line", coords: [[0, 0, 0], [600, 0, 0]], widthM: 3 }, { heightAt: flat }).distance;
    expect(small).toBeGreaterThanOrEqual(60); expect(big).toBeGreaterThan(small); expect(long).toBeLessThanOrEqual(500);
  });

  // Eric, 2026-11-16 (note 3): a fountain is 1.6 m across now, and the view fitted to its size stood inside the tree crowns
  // with the ground label across the screen; going to a small object stands back to show where it is, the pin marking it
  it("stands back far enough from a small object to show where it is, as it did when it was 40 m across", () => {
    const fountain = framePose(point({ widthM: 1.6, shape: "circle" }), { heightAt: flat }).distance;
    const was = framePose(point({ widthM: 40, shape: "circle" }), { heightAt: flat }).distance; // what release 10 did for his fountain
    expect(fountain).toBeGreaterThanOrEqual(130);
    expect(fountain).toBeGreaterThanOrEqual(0.85 * was);
    expect(framePose(point({ widthM: 0.3 }), { heightAt: flat }).distance).toBeGreaterThanOrEqual(130);
    expect(framePose(point({ widthM: 1.5 }), { heightAt: flat }).distance).toBe(framePose(point({ widthM: 1.8 }), { heightAt: flat }).distance); // every small object the same
  });
  it("leaves a ground label (3 m letters, Red Hat Mono) under 60 % of a phone's width at that distance", () => {
    const d = framePose(point({ widthM: 1.6 }), { heightAt: flat }).distance;
    const text = "Drinking fountain +1";
    const labelM = text.length * 3 * 0.6; // 0.6 em a letter
    const pxPerM = 659 / (2 * d * Math.tan((RIG.fovDeg * Math.PI) / 360));
    expect(labelM * pxPerM / 393).toBeLessThan(0.6);
  });
});

import { shiftForInset, framePoseAll, framePathNearest, nearestOnPath } from "./80-frame-a-proposal";
import { PerspectiveCamera, Vector3 } from "three";
import { placeCamera } from "@show-the-ground/35-rig-the-camera";

describe("framing inside what the panel leaves of the map", () => {
  const base = { x: 100, y: 200, headingDeg: 0, distance: 140 };
  /** Where the framed thing stands on the screen once the camera is at the shifted pose: the rig's own camera (35). */
  const landsAt = (pose: typeof base, inset: { left?: number; right: number; bottom: number }, W = 1280, H = 800) => {
    const cam = new PerspectiveCamera(50, W / H, 1, 5000);
    placeCamera(cam, shiftForInset(pose, { ...inset, viewW: W, viewH: H }), 0, pitchDegFor(pose.distance));
    const v = new Vector3(pose.x, 0, -pose.y).project(cam);
    return { x: Math.round(((v.x + 1) / 2) * W), y: Math.round(((1 - v.y) / 2) * H) };
  };
  it("leaves the pose alone when nothing is covered", () => {
    expect(shiftForInset(base, { right: 0, bottom: 0, viewW: 1280, viewH: 800 })).toEqual(base);
    expect(landsAt(base, { right: 0, bottom: 0 })).toEqual({ x: 640, y: 400 });
  });
  // Eric, 2026-11-21: a clicked object comes to the centre of the screen, not the top. Where a pane covers the centre, the centre of what is left.
  const within = (at: { x: number; y: number }, x: number, y: number, W: number, H: number) => {
    expect(Math.abs(at.x - x)).toBeLessThanOrEqual(0.04 * W);
    expect(Math.abs(at.y - y)).toBeLessThanOrEqual(0.04 * H);
  };
  it("a window at the left of a 1280 desk leaves the screen's centre uncovered: the thing stands at the centre, whatever the heading and distance", () => {
    for (const headingDeg of [0, 30, 200]) for (const distance of [60, 140, 450])
      within(landsAt({ ...base, headingDeg, distance }, { left: 398, right: 0, bottom: 0 }), 640, 400, 1280, 800);
  });
  it("a wide window that covers the centre: the thing stands in the middle of the map at its right", () => {
    for (const headingDeg of [0, 30, 200]) within(landsAt({ ...base, headingDeg }, { left: 800, right: 0, bottom: 0 }), 1040, 400, 1280, 800);
  });
  it("a panel at the right of a desk, narrow or wide", () => {
    for (const headingDeg of [0, 30, 200]) {
      within(landsAt({ ...base, headingDeg }, { right: 380, bottom: 0 }), 640, 400, 1280, 800);
      within(landsAt({ ...base, headingDeg }, { right: 800, bottom: 0 }), 240, 400, 1280, 800);
    }
  });
  it("a phone's sheet of 0, 200 or 331 px leaves the centre uncovered: the thing stands at the centre of the screen", () => {
    for (const bottom of [0, 200, 331]) for (const headingDeg of [0, 30, 200]) for (const distance of [60, 140, 450])
      within(landsAt({ ...base, headingDeg, distance }, { right: 0, bottom }, 390, 844), 195, 422, 390, 844);
  });
  it("a phone's tall sheet (600 px) covers the centre: the thing stands in the middle of the map above it", () => {
    // not at 60 m: the camera is nearly level there (20°), a pixel that high meets the ground beyond reach, and the shift stops at 3 distances
    for (const headingDeg of [0, 30, 200]) for (const distance of [140, 450])
      within(landsAt({ ...base, headingDeg, distance }, { right: 0, bottom: 600 }, 390, 844), 195, 122, 390, 844);
  });
});

describe("framing several proposals", () => {
  const at = (x: number, y: number) => ({ kind: "point" as const, coords: [[x, y, 0]], widthM: 2 });
  const ctx = { heightAt: () => 0 };
  it("centres on their middle and stands back for their spread", () => {
    const got = framePoseAll([at(0, 0), at(200, 0)], ctx)!;
    expect(got.x).toBeCloseTo(100, 6);
    expect(got.y).toBeCloseTo(0, 6);
    expect(got.distance).toBeGreaterThan(framePoseAll([at(0, 0), at(10, 0)], ctx)!.distance);
  });
  it("nothing to frame is null", () => { expect(framePoseAll([], ctx)).toBeNull(); });
});

// Eric, 2026-11-21: clicking a path does not centre the path (it is long): the point of it nearest the present view comes to the centre.
describe("a path: its nearest point to the view comes to the centre", () => {
  const L: Framed = { kind: "line", coords: [[0, 0, 0], [0, 600, 0], [500, 600, 0]], widthM: 3 }; // up 600 m, then east 500 m
  const view = { x: 20, y: 40, headingDeg: 30, distance: 140 };
  const project = (pose: typeof view, at: { x: number; y: number }, W: number, H: number) => {
    const cam = new PerspectiveCamera(50, W / H, 1, 5000);
    placeCamera(cam, pose, 0, pitchDegFor(pose.distance));
    const v = new Vector3(at.x, 0, -at.y).project(cam);
    return { x: ((v.x + 1) / 2) * W, y: ((1 - v.y) / 2) * H };
  };
  it("finds the nearest point on the path to a spot (ties to the first stretch)", () => {
    const n = nearestOnPath(L.coords, 20, 40);
    expect(n.x).toBeCloseTo(0, 6); expect(n.y).toBeCloseTo(40, 6);
    expect(nearestOnPath(L.coords, 300, 700)).toMatchObject({ x: 300, y: 600 });
    expect(nearestOnPath([[0, 0, 0], [10, 0, 0], [10, 0, 0]], 5, 5)).toMatchObject({ x: 5, y: 0 });
  });
  it("with the view near one end, lands that end's nearest point at the centre, the distance and heading unchanged", () => {
    const far = { ...view, x: 150, y: 300 }; // 150 m off the path: outside the middle fifth
    const got = framePathNearest(L, far, { right: 0, bottom: 0, viewW: 1280, viewH: 800 })!;
    expect(got.distance).toBe(140); expect(got.headingDeg).toBe(30);
    const at = project(got, nearestOnPath(L.coords, 150, 300), 1280, 800);
    expect(Math.abs(at.x - 640)).toBeLessThan(0.04 * 1280); expect(Math.abs(at.y - 400)).toBeLessThan(0.04 * 800);
    expect(Math.hypot(got.x - far.x, got.y - far.y)).toBeLessThan(200); // not the path's middle (300 m away at the corner)
  });
  it("on a phone with a short sheet too", () => {
    const got = framePathNearest(L, view, { right: 0, bottom: 331, viewW: 390, viewH: 844 })!;
    const at = project(got, nearestOnPath(L.coords, 20, 40), 390, 844);
    expect(Math.abs(at.x - 195)).toBeLessThan(0.04 * 390); expect(Math.abs(at.y - 422)).toBeLessThan(0.04 * 844);
  });
  it("does not move at all when the nearest point is already in the middle fifth of the screen", () => {
    const near = { ...view, x: 5, y: 40 };
    expect(framePathNearest(L, near, { right: 0, bottom: 0, viewW: 1280, viewH: 800 })).toBeNull();
  });
});
