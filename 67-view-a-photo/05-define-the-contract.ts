// The contract of 67-view-a-photo: what each stage takes and hands on, pose -> projection -> render -> photo UI ->
// back-projection. Pure data, no DOM. Nothing here is built yet (2026-11-25): the stage files throw, and each test
// beside them is skipped with its acceptance check written in it.
//
// Two coordinate systems, and no third. The ground is local east-north-up metres (20-show-the-ground/
// 10-measure-in-metres.ts), as everywhere in the app. The photo is (u, v), fractions of the whole photo from its
// top-left corner, so a place on the photo means the same at every zoom and every pixel size.
import type { Submission, XYZ } from "@vote-on-proposals/20-describe-a-submission";

export type { Submission, XYZ };
/** A place on the photo: fractions of its width and height from the top-left corner, 0 to 1. */
export type UV = [number, number];

/** A photo the view is built on. `source` decides what may be stored and shown (Street View frames stay out of git and
 *  off the public page; see README.md). */
export interface Photo {
  id: string;
  widthPx: number;
  heightPx: number;
  source: "own" | "street-view" | "synthetic";
  /** The line shown under the photo ("Photo: M. Y., 2026-12-02", "Google Street View, Nov 2022"). */
  credit: string;
  /** A Google car pano's id, when the photo is a Street View frame (65-render-the-votes/panos.json on the renders branch). */
  panoId?: string;
}

/** What is already known about where the photo was taken: all of it (a Street View link, a surveyed tripod), some of
 *  it (a phone's GPS and compass, read before the photo's metadata is dropped), or nothing. */
export interface PoseHint {
  lat?: number;
  lon?: number;
  /** How far off the position may be, in metres (a phone says; a Google car pano was 2 to 2.75 m off on 2026-11-10). */
  positionErrorM?: number;
  headingDeg?: number;
  pitchDeg?: number;
  vfovDeg?: number;
  /** Places a person marked on both: this spot on the photo is that spot on the ground. */
  matches?: { uv: UV; ground: XYZ }[];
}

/** Stage 1's output: a pinhole camera in the ground's own metres. */
export interface CameraPose {
  photoId: string;
  /** The lens's position: east, north, height above the datum (not above the ground). */
  eye: XYZ;
  /** Degrees clockwise from north. */
  headingDeg: number;
  /** Degrees above the horizon (0 is level; Street View's `t` is this plus 90). */
  pitchDeg: number;
  /** Degrees clockwise about the view axis (0 for a level horizon). */
  rollDeg: number;
  /** The vertical field of view of the whole photo, in degrees. */
  vfovDeg: number;
  /** `given`: taken whole from the hint. `fitted`: solved or corrected against the survey. */
  from: "given" | "fitted";
  /** The median distance, in fractions of the photo's width, between surveyed points drawn through this pose and where
   *  they are in the photo. Stage 2 refuses a pose without it. */
  errorUV: number;
  /** How many surveyed points the error was measured on. */
  checkedOn: number;
}
/** A pose, or the reason there is none: a wrong pose is worse than no pose, so stage 1 says no. */
export type PoseAnswer = { ok: true; pose: CameraPose } | { ok: false; why: string };

/** The part of the photo being looked at, and the pixels it is drawn into: zooming changes this and nothing else. */
export interface PhotoWindow { u0: number; v0: number; u1: number; v1: number; widthPx: number; heightPx: number }

/** One proposal as the photo shows it. */
export interface ProjectedProposal {
  id: string;
  typeId: string;
  /** Its name on the photo: its own label, else its type's. */
  name: string;
  /** `seen`: some of it is in the photo. `behind`: in the frame, but hidden by ground or a building. `outside`: not in the frame. */
  where: "seen" | "behind" | "outside";
  /** The outlines of its visible parts on the photo (empty unless `seen`). */
  outlines: UV[][];
  /** Where its label and its vote buttons go: on its visible part. */
  anchor?: UV;
  /** Metres from the lens to its nearest visible point. */
  distanceM?: number;
  up: number;
  down: number;
  /** Whether the top map shows it at this turn (45-choose-the-top-map). */
  top: boolean;
}
/** Stage 2's output: everything on the map, as this camera sees it. */
export interface Projection { pose: CameraPose; turn: number; proposals: ProjectedProposal[] }

/** Stage 3's output: the picture people look at, as layers over one window of the photo. */
export interface RenderedView {
  photoId: string;
  window: PhotoWindow;
  /** The photo itself, cut to the window. */
  photoUrl: string;
  /** The proposals drawn through the pose: always there, always exact. */
  overlayUrl: string;
  /** A drawn "after" from an image model, only when it passed its checks; the whole photo, never a zoomed window. */
  drawnUrl?: string;
  /** How far the drawn after has drifted from the photo, in fractions of its width (65-render-the-votes/50-check-the-alignment.py). */
  drawnDriftUV?: number;
  /** Which proposal is under a place on the photo: from the projection, never from the image model. */
  proposalAt(uv: UV): string | null;
}

/** Stage 4's output: one thing a person did on the photo. */
export type PhotoInput =
  | { kind: "vote"; photoId: string; voterId: string; proposalId: string; dir: 1 | -1 | 0 }
  | { kind: "vote-on-a-section"; photoId: string; voterId: string; section: UV[]; dir: 1 | -1 }
  | { kind: "comment"; photoId: string; voterId: string; section: UV[]; text: string; proposalId?: string };

/** A section of the photo laid on the ground. */
export interface GroundPatch {
  /** Its outline on the ground, in metres. */
  ring: [number, number][];
  /** The proposals whose footprints it covers, most covered first. */
  covers: string[];
  /** How far off the outline may be at its far edge, in metres: a pixel is wider on the ground the farther it is. */
  errorM: number;
}

/** Stage 5's output: what the map should do about it. `ask` waits for one tap, as the voice step does for anything that writes. */
export type MapChange =
  | { kind: "vote"; submissionId: string; dir: 1 | -1 | 0 }
  | { kind: "alternate"; draft: Pick<Submission, "kind" | "typeId" | "widthM" | "coords"> & { note: string; forkedFrom?: string }; ask: string }
  | { kind: "note"; submissionId: string; text: string }
  | { kind: "nothing"; why: string };

/** Every stage file throws this until it is built. */
export function notBuilt(stage: string): never {
  throw new Error(`67-view-a-photo: ${stage} is not built yet`);
}
