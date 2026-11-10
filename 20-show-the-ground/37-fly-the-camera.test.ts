import { describe, expect, it } from "vitest";
import { FLIGHT, easeInOut, flightMs, flightPose } from "./37-fly-the-camera";
import type { Pose } from "./35-rig-the-camera";

const A: Pose = { x: 0, y: 0, headingDeg: 350, distance: 150 };
const B: Pose = { x: -400, y: -600, headingDeg: 20, distance: 90 };

describe("a flight", () => {
  it("starts where the camera is and lands on the pose asked for", () => {
    expect(flightPose(A, B, 0)).toEqual(A);
    const end = flightPose(A, B, 1);
    expect(end.x).toBeCloseTo(B.x); expect(end.y).toBeCloseTo(B.y); expect(end.distance).toBeCloseTo(B.distance); expect(end.headingDeg).toBeCloseTo(B.headingDeg);
  });
  it("eases in and out", () => {
    expect(easeInOut(0)).toBe(0); expect(easeInOut(1)).toBe(1); expect(easeInOut(0.5)).toBeCloseTo(0.5);
    expect(easeInOut(0.1)).toBeLessThan(0.1); expect(easeInOut(0.9)).toBeGreaterThan(0.9);
    // slow at both ends: the first and last tenths cover less ground than the middle tenth
    expect(easeInOut(0.1) - easeInOut(0)).toBeLessThan(easeInOut(0.55) - easeInOut(0.45));
  });
  it("turns the short way round", () => {
    const mid = flightPose(A, B, 0.5).headingDeg;
    expect(mid < 30 || mid > 340).toBe(true); // through north, not through 180
  });
  it("rises over a long hop to show the way, and not over a short one", () => {
    const high = flightPose(A, B, 0.5).distance;
    expect(high).toBeGreaterThan(Math.max(A.distance, B.distance) * 1.5);
    const near: Pose = { ...A, x: 10, y: 5, distance: 120 };
    const low = flightPose(A, near, 0.5).distance;
    expect(low).toBeLessThan(Math.max(A.distance, near.distance) * 1.1);
  });
  it("takes at most about 2.5 s, longer for a longer hop, and none under reduced motion", () => {
    const far = flightMs(A, B, false), short = flightMs(A, { ...A, x: 30 }, false);
    expect(far).toBeLessThanOrEqual(2500); expect(far).toBeGreaterThan(short); expect(short).toBeGreaterThanOrEqual(FLIGHT.minMs);
    expect(flightMs(A, { ...A, x: 5000, y: 5000 }, false)).toBe(FLIGHT.maxMs);
    expect(flightMs(A, B, true)).toBe(0);
  });
});
