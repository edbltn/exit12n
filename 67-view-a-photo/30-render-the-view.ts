// Stage 3, render. The picture for one window of the photo: the photo cut to the window, the proposals drawn over it
// through the pose, and, when one exists and passed its checks, the drawn "after" an image model made. Zooming asks for
// a new window; the overlay is redrawn exactly, the photo is cut from its full-size source, and nothing is generated.
import { notBuilt } from "./05-define-the-contract";
import type { Photo, PhotoWindow, Projection, RenderedView } from "./05-define-the-contract";

/** The most a drawn after may drift from its photo and still be shown: 0.25% of its width (3 px at 1258 px; the
 *  2026-11-10 befores drifted 0.7 to 2.0 px, and 5.2 px on view 6). A proposed number. */
export const MAX_DRAWN_DRIFT_UV = 0.0025;

export async function renderTheView(photo: Photo, projection: Projection, window: PhotoWindow): Promise<RenderedView> {
  return notBuilt("stage 3, render");
}
