// The view a visitor opens on when the address names no proposal: standing where the QR poster hangs, at the north end
// of the Exit 12N off-ramp, looking down the ramp as it runs away to the south-west, tilted and close, so the screen
// matches what the person sees when they look up from the phone (Eric, 2026-11-10). One constant: changing the view is
// a one-line change. `?view=` keeps its named views (`?view=default` is still the old overview).
import type { Pose } from "./35-rig-the-camera";

/** Where the poster hangs: the off-ramp's north end, beside the Street View pano qdLcPfeoDJjI5efeJRr23g (local metres,
 *  x east, y north). */
export const POSTER_AT: readonly [number, number] = [-60, -47];

/** The first view. The off-ramp in 10-fetch-the-ground/data/region.json (`easement.ramp[1]`) leaves its north end at
 *  a bearing of 214° (from (-56, -48) to (-193, -247)), so the camera stands behind the poster at heading 34° (the
 *  bearing from the focus back to the camera) and looks along it; the focus is 47 m down the ramp, so the poster's
 *  spot sits near the bottom of a phone's screen and the ramp runs up it to the horizon; 100 m out, the pitch is
 *  about 27° (125 m and 31° looked down on the canopy; 80 m and 24° lost the far end). */
export const FIRST_VIEW: Pose = { x: -86, y: -86, headingDeg: 34, distance: 100 };
