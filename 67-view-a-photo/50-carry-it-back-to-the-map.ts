// Stage 5, back-projection. Lay a section of the photo on the ground and decide what it means for the map: a vote on a
// proposal there, an alternate proposal, a note, or nothing. The rule is the route stream's (Eric, 2026-11-12): a vote
// on a view goes to the matching proposals in its area, and a vote on the map shows in every view that holds it.
import { notBuilt } from "./05-define-the-contract";
import type { CameraPose, GroundPatch, MapChange, PhotoInput, Submission, UV, XYZ } from "./05-define-the-contract";

/** A place on the photo to the ground it shows, or null for sky and for anything past `maxM` metres. */
export function toGround(pose: CameraPose, aspect: number, uv: UV, heightAt: (x: number, y: number) => number, maxM = 300): XYZ | null {
  return notBuilt("stage 5, back-projection (one point)");
}

export function layOnTheGround(pose: CameraPose, aspect: number, section: readonly UV[], submissions: readonly Submission[], heightAt: (x: number, y: number) => number): GroundPatch | null {
  return notBuilt("stage 5, back-projection (a section)");
}

export function carryItBackToTheMap(input: PhotoInput, patch: GroundPatch | null, submissions: readonly Submission[]): MapChange {
  return notBuilt("stage 5, back-projection (the meaning)");
}
