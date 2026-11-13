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
  /** `view`: the first view this page opens on (an area has its own; Exit 12N's is FIRST_VIEW). */
  constructor(private on: boolean, private view: Pose = FIRST_VIEW) {}
  light(p: Pose): boolean {
    if (this.on && !atFirstView(p, this.view)) this.on = false;
    return this.on;
  }
}

// ── the roadbed seen through the trees (the shepherd, 2026-11-10: "the ramp must be readable in the first view with
// trees on") ──
// On the first view the off-ramp runs under the park's crowns. While the camera has not left the first view, the
// crowns that stand between it and the roadbed are left out (55's TreeChunks), so the roadbed and its markings read as
// one strip up the screen; the trees to either side stay. The roadbed is the off-ramp's centreline (region.json's
// `easement.ramp`) and `ROADBED.halfWidthM` either side: the region's own ring is the editable area, slopes and all,
// tens of metres wider than the road, and would clear half the park.
type XY = readonly [number, number];
type XYZ = readonly [number, number, number];

/** How the roadbed is sampled: this far ahead of the poster, this often, this far either side of the centreline (a
 *  one-lane ramp with its shoulders, about 8 m, and a couple of metres more). */
export const ROADBED = { aheadM: 450, stepM: 6, halfWidthM: 6 };

/** The off-ramp among the region's ramp centrelines: the one that passes within 30 m of the poster, or null. */
export function offRampOf<T extends readonly XY[]>(ramps: readonly T[], at: XY = POSTER_AT): T | null {
  return ramps.find((l) => l.some(([x, y]) => Math.hypot(x - at[0], y - at[1]) < 30)) ?? null;
}

/** Points on the roadbed from the ramp's point nearest `from`, down the ramp (away from its north end) `aheadM`, every
 *  `stepM`: for each, the left edge, the centreline and the right edge. */
export function roadbedSamples(ramp: readonly XY[], from: XY, o = ROADBED): [number, number][] {
  const pts = ramp[0]![1] > ramp[ramp.length - 1]![1] ? [...ramp] : [...ramp].reverse();
  // the nearest point on the polyline to `from`, as a segment index and a point on it
  let seg = 0, at: [number, number] = [pts[0]![0], pts[0]![1]], best = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i]!, [bx, by] = pts[i + 1]!, dx = bx - ax, dy = by - ay;
    const t = Math.max(0, Math.min(1, ((from[0] - ax) * dx + (from[1] - ay) * dy) / (dx * dx + dy * dy || 1)));
    const p: [number, number] = [ax + t * dx, ay + t * dy], d = Math.hypot(p[0] - from[0], p[1] - from[1]);
    if (d < best) { best = d; seg = i; at = p; }
  }
  const out: [number, number][] = [];
  let walked = 0, next = 0;
  for (let i = seg; i < pts.length - 1 && next <= o.aheadM; i++) {
    const b = pts[i + 1]!, dx = b[0] - at[0], dy = b[1] - at[1], len = Math.hypot(dx, dy);
    const ux = len ? dx / len : 0, uy = len ? dy / len : 0;
    while (next <= o.aheadM && next <= walked + len + 1e-9) {
      const k = next - walked, cx = at[0] + ux * k, cy = at[1] + uy * k;
      // left and right of the way down the ramp
      out.push([cx - uy * o.halfWidthM, cy + ux * o.halfWidthM], [cx, cy], [cx + uy * o.halfWidthM, cy - ux * o.halfWidthM]);
      next += o.stepM;
    }
    walked += len; at = [b[0], b[1]];
  }
  return out;
}

/** A tree's crown as an ellipsoid: its centre (local metres, height in world metres) and its radii. */
export interface Crown { x: number; y: number; midZ: number; rXY: number; rZ: number }

/** Whether the crown stands in the way of the sight line from the camera to any of the targets (all local metres:
 *  x east, y north, z up). */
export function crownInTheWay(camera: XYZ, targets: readonly XYZ[], c: Crown): boolean {
  // in the crown's own frame, where it is the unit sphere
  const ax = (camera[0] - c.x) / c.rXY, ay = (camera[1] - c.y) / c.rXY, az = (camera[2] - c.midZ) / c.rZ;
  for (const t of targets) {
    const bx = (t[0] - c.x) / c.rXY - ax, by = (t[1] - c.y) / c.rXY - ay, bz = (t[2] - c.midZ) / c.rZ - az;
    const len2 = bx * bx + by * by + bz * bz;
    const k = Math.max(0, Math.min(1, -(ax * bx + ay * by + az * bz) / (len2 || 1)));
    const px = ax + k * bx, py = ay + k * by, pz = az + k * bz;
    if (k > 0 && k < 1 && px * px + py * py + pz * pz <= 1) return true;
  }
  return false;
}
