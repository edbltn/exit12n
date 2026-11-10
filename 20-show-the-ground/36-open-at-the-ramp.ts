// The view a visitor opens on when the address names no proposal: standing where the QR poster hangs, at the north end
// of the Exit 12N off-ramp, looking down the ramp as it runs away to the south-west, tilted and close, so the screen
// matches what the person sees when they look up from the phone (Eric, 2026-11-10). One constant: changing the view is
// a one-line change. `?view=` keeps its named views (`?view=default` is still the old overview).
// Looking down the ramp to the horizon costs more than the old overview did (516 k terrain vertices and 3.4 M
// triangles against 118 k and 1.3 M, the ground 4.7 s on an emulated phone against 2.1 s), so while the camera still
// sits on the first view it draws lighter (`FIRST_VIEW_DETAIL`: a smaller terrain budget, the trees' medium models
// up close instead of the originals), and the full detail comes back for good the moment it moves away.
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

/** The first view's lighter detail: the terrain's level of detail (30's LodOptions) and the trees' (56's TREE_LOD). */
export const FIRST_VIEW_DETAIL = {
  terrain: { targetPx: 10, budget: 150_000 },
  trees: { fullM: 0, mediumM: 300, hysteresis: 0.1 },
};

/** Whether a pose is still the first view: within 2 m, 1° and 3 % of its distance. */
export function atFirstView(p: Pose, v: Pose = FIRST_VIEW): boolean {
  const turn = Math.abs(((((p.headingDeg - v.headingDeg) % 360) + 540) % 360) - 180);
  return Math.hypot(p.x - v.x, p.y - v.y) < 2 && turn < 1 && Math.abs(Math.log(p.distance / v.distance)) < 0.03;
}

/** Light while the camera has not left the first view since the page opened on it; full for good after. */
export class FirstViewDetail {
  constructor(private on: boolean) {}
  light(p: Pose): boolean {
    if (this.on && !atFirstView(p)) this.on = false;
    return this.on;
  }
}
