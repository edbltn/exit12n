// The front door of the photo view: a photo in, the map's proposals on it, and what people do on the photo carried
// back to the map. It only joins the five stages; each is its own file and can be built and checked alone.
import { notBuilt } from "./05-define-the-contract";
import type { MapChange, Photo, PhotoInput, PhotoWindow, PoseHint, RenderedView, Submission } from "./05-define-the-contract";

/** Map to photo: stages 1 to 3. The pose is found once per photo and kept; the window changes with every zoom. */
export async function viewAPhoto(photo: Photo, hint: PoseHint, submissions: readonly Submission[], window: PhotoWindow): Promise<RenderedView> {
  return notBuilt("the front door (map to photo)");
}

/** Photo to map: stage 5 on what stage 4 collected, written through the votes API so every open map updates. */
export async function carryBack(input: PhotoInput, submissions: readonly Submission[]): Promise<MapChange> {
  return notBuilt("the front door (photo to map)");
}
