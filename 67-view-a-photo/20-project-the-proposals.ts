// Stage 2, projection. Every proposal on the map, with its votes, as the camera sees it: its visible outline on the
// photo, or that it is hidden or out of frame. The ground hides what is behind it. Ports 25-shape-the-items.py and the
// depth buffer of 30-draw-the-zoning-sketch.py; the top map comes from 45-choose-the-top-map.
import { notBuilt } from "./05-define-the-contract";
import type { CameraPose, Projection, Submission, UV, XYZ } from "./05-define-the-contract";

/** A point on the ground to its place on the photo, or null when it is behind the camera. */
export function toPhoto(pose: CameraPose, aspect: number, p: XYZ): UV | null {
  return notBuilt("stage 2, projection (one point)");
}

/** `heightAt` is the surface the app already has (30-draw-proposals/05-store-true-heights.ts); `turn` is the phase the
 *  top map is chosen at. */
export function projectTheProposals(pose: CameraPose, aspect: number, submissions: readonly Submission[], heightAt: (x: number, y: number) => number, turn: number): Projection {
  return notBuilt("stage 2, projection");
}
