// Stage 1, pose. Where the camera stood and how it was aimed: taken from the hint when the hint is whole, and
// otherwise solved from the photo against the survey (the city's curbs, fences and tree trunks), then checked the same
// way either way. Ports 65-render-the-votes/20-aim-the-camera.py and 35-check-the-camera.py from the renders branch.
import { notBuilt } from "./05-define-the-contract";
import type { Photo, PoseAnswer, PoseHint } from "./05-define-the-contract";

/** The largest error a pose may have and still be used: 0.4% of the photo's width (5 px at 1258 px, where the six
 *  2026-11-10 frames were fitted). A proposed number, to be set from milestone 2's measurements. */
export const MAX_POSE_ERROR_UV = 0.004;

export async function findTheCamera(photo: Photo, hint: PoseHint): Promise<PoseAnswer> {
  return notBuilt("stage 1, pose");
}
