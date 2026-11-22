// The angle that shows a proposal best, for a flight to it (the top proposals' list, a shared link, Next and Previous):
// along a path, facing the long side of a court or any oblong place, from the downhill side on a slope, never from
// inside a building or under the viaduct's deck, and otherwise with the least turn from where the camera faces now.
// Pure: the ground's heights and what stands over it come in as functions (00 wires the terrain and the structures).
import { PerspectiveCamera, Vector3 } from "three";
import { RIG, pitchDegFor, placeCamera, type Pose } from "@show-the-ground/35-rig-the-camera";

/** What framing needs of a drawing (a Submission is one). */
export interface Framed {
  kind: "point" | "line";
  coords: readonly (readonly number[])[];
  widthM: number;
  lengthM?: number;
  shape?: "circle" | "square";
  /** Degrees clockwise from north (a place's turned frame: its length runs along this bearing). */
  rotationDeg?: number;
}
export interface FrameContext {
  /** The ground's height at a local point. */
  heightAt(x: number, y: number): number;
  /** The top of whatever stands over a local point (a building's roof, a deck), or null over open ground. */
  topAt?(x: number, y: number): number | null;
  /** The camera's heading now: among equals, the least turn wins. */
  fromHeadingDeg?: number;
}

export const FRAMING = {
  minM: 60, maxM: 450,
  /** A place is never framed nearer than this (m): a fountain or a bench is 1.5 m across, and a view fitted to that stands inside the tree
   *  crowns with a ground label (3 m letters) across the screen; this shows where it is, and its pin marks it (2026-11-16). */
  pointMinM: 140,
  /** A place: this many times its longer side, plus `pointPadM`; a path: `lineShare` of its length plus `linePadM`. */
  pointTimes: 2.6, pointPadM: 45, lineShare: 0.9, linePadM: 40,
  /** How far apart the candidate headings are (degrees). */
  stepDeg: 15,
  /** The camera keeps this far over anything it stands over (m). */
  clearM: 3,
};

const rad = (d: number) => (d * Math.PI) / 180;
const norm = (d: number) => ((d % 360) + 360) % 360;
const bearing = (dx: number, dy: number) => norm((Math.atan2(dx, dy) * 180) / Math.PI);
const sq = (v: number) => v * v;

/** The middle of a path by its length, and its length. */
function middleOf(coords: Framed["coords"]): { at: [number, number]; length: number } {
  let length = 0;
  for (let i = 1; i < coords.length; i++) length += Math.hypot(coords[i]![0]! - coords[i - 1]![0]!, coords[i]![1]! - coords[i - 1]![1]!);
  let left = length / 2;
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1]!, b = coords[i]!, d = Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!);
    if (d >= left && d > 0) return { at: [a[0]! + ((b[0]! - a[0]!) * left) / d, a[1]! + ((b[1]! - a[1]!) * left) / d], length };
    left -= d;
  }
  return { at: [coords[0]![0]!, coords[0]![1]!], length };
}

/** The bearing the camera should look along (either way), or null when no side is better than another. */
function axisOf(s: Framed): number | null {
  if (s.kind === "line") {
    const a = s.coords[0]!, b = s.coords[s.coords.length - 1]!;
    return Math.hypot(b[0]! - a[0]!, b[1]! - a[1]!) > 1 ? bearing(b[0]! - a[0]!, b[1]! - a[1]!) : null;
  }
  if (s.shape !== "square") return null;
  const w = s.widthM, l = s.lengthM ?? s.widthM, rot = s.rotationDeg ?? 0;
  if (Math.max(w, l) < 1.15 * Math.min(w, l)) return null;
  // facing the long side: across the length when it is the longer, else along it
  return l > w ? norm(rot + 90) : norm(rot);
}

/** The pose that shows a drawing best: its centre at the focus, a distance from its size, the heading chosen. */
export function framePose(s: Framed, ctx: FrameContext): Pose {
  const c = FRAMING;
  const mid = s.kind === "line" ? middleOf(s.coords) : { at: [s.coords[0]![0]!, s.coords[0]![1]!] as [number, number], length: 0 };
  const [cx, cy] = mid.at;
  const extent = s.kind === "line" ? mid.length : Math.max(s.widthM, s.lengthM ?? s.widthM);
  const d0 = Math.min(c.maxM, Math.max(c.minM, s.kind === "line" ? c.lineShare * extent + c.linePadM : Math.max(c.pointMinM, c.pointTimes * extent + c.pointPadM)));
  const axis = axisOf(s);
  const ground = ctx.heightAt(cx, cy);
  const headings: number[] = [];
  for (let h = 0; h < 360; h += c.stepDeg) headings.push(h);
  if (axis !== null) headings.push(axis, norm(axis + 180));
  const score = (h: number) => {
    let v = 0;
    // the axis first (sharp: 15° off already costs a third of it), then the slope, then the turn
    if (axis !== null) v += 4 * Math.pow(sq(Math.cos(rad(h - axis))), 6);
    // downhill: the ground under the camera's side lower than the proposal's
    const dz = ground - ctx.heightAt(cx + 30 * Math.sin(rad(h)), cy + 30 * Math.cos(rad(h)));
    v += 1.5 * Math.max(-1, Math.min(1, dz / 6));
    if (ctx.fromHeadingDeg !== undefined) v += 0.5 * Math.cos(rad(h - ctx.fromHeadingDeg));
    return v;
  };
  /** Nothing stands over the camera, nor over the sight line's nearer half, higher than they are. */
  const clear = (h: number, d: number) => {
    if (!ctx.topAt) return true;
    const p = rad(pitchDegFor(d)), flat = d * Math.cos(p), up = d * Math.sin(p);
    for (const f of [1, 0.75, 0.5]) {
      const top = ctx.topAt(cx + f * flat * Math.sin(rad(h)), cy + f * flat * Math.cos(rad(h)));
      if (top !== null && top >= ground + f * up - c.clearM) return false;
    }
    return true;
  };
  const ranked = headings.map((h) => ({ h, v: score(h) })).sort((a, b) => b.v - a.v);
  for (const k of [1, 1.35, 1.8]) {
    const d = Math.min(c.maxM, d0 * k);
    const ok = ranked.find((r) => clear(r.h, d));
    if (ok) return { x: cx, y: cy, headingDeg: ok.h, distance: d };
  }
  return { x: cx, y: cy, headingDeg: ranked[0]!.h, distance: d0 };
}

/** What a panel covers of the map, in CSS px (the panel's `inset()`), and the view's size. */
export interface ViewInset { left?: number; right: number; bottom: number; viewW: number; viewH: number }

/** Where on a screen's axis the framed thing stands: the screen's centre, unless a pane covers it (or comes within
 *  `CLEAR_SHARE` of the size of it), and then the middle of what is left. */
const CLEAR_SHARE = 0.06;
export function standAt(size: number, coveredLow: number, coveredHigh: number): number {
  const centre = size / 2, m = CLEAR_SHARE * size;
  return centre >= coveredLow + m && centre <= size - coveredHigh - m ? centre : (coveredLow + size - coveredHigh) / 2;
}

/** The pose that puts the framed thing at the centre of the screen, or, where a panel covers the centre (a tall sheet,
 *  a wide window), at the middle of the map it leaves (Eric, 2026-11-21: a clicked object comes to the centre, not the
 *  top). The pose's focus is the screen's middle, so the focus moves by where a ray through the wanted pixel meets
 *  the ground at the thing's height, found with the rig's own camera (35's placeCamera, the same fov and pitch): a
 *  rigid move of the camera, so the thing lands exactly there at any heading, tilt and distance, not by an estimate
 *  of metres to a pixel. The test beside this projects the thing through that camera and says where it lands. */
export function shiftForInset(pose: Pose, inset: ViewInset, fovDeg = 50): Pose {
  const left = inset.left ?? 0;
  if (!left && !inset.right && !inset.bottom) return pose;
  const W = Math.max(1, inset.viewW), H = Math.max(1, inset.viewH);
  const tx = standAt(W, left, inset.right), ty = standAt(H, 0, inset.bottom);
  const cam = new PerspectiveCamera(fovDeg, W / H, 1, 1e6);
  placeCamera(cam, pose, 0, pitchDegFor(pose.distance), { ...RIG, fovDeg });
  const ray = new Vector3((tx / W) * 2 - 1, 1 - (ty / H) * 2, 0.5).unproject(cam).sub(cam.position);
  if (ray.y >= -1e-6) return pose; // the wanted pixel is at or above the horizon: nothing to land on
  const t = -cam.position.y / ray.y, hitX = cam.position.x + ray.x * t, hitY = -(cam.position.z + ray.z * t);
  const dx = pose.x - hitX, dy = pose.y - hitY, far = 3 * pose.distance, len = Math.hypot(dx, dy), k = len > far ? far / len : 1;
  return { ...pose, x: pose.x + dx * k, y: pose.y + dy * k };
}

/** The point of a path nearest a spot (local metres); of equal stretches the first along the path. */
export function nearestOnPath(coords: Framed["coords"], x: number, y: number): { x: number; y: number } {
  let best = { x: coords[0]![0]!, y: coords[0]![1]! }, bestD = Infinity;
  for (let i = 1; i < coords.length; i++) {
    const a = coords[i - 1]!, b = coords[i]!, dx = b[0]! - a[0]!, dy = b[1]! - a[1]!, len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - a[0]!) * dx + (y - a[1]!) * dy) / len2)) : 0;
    const px = a[0]! + t * dx, py = a[1]! + t * dy, d = Math.hypot(x - px, y - py);
    if (d < bestD - 1e-9) { bestD = d; best = { x: px, y: py }; }
  }
  return best;
}

/** A path is not framed whole (it is long): the camera keeps its zoom and heading and brings the path's point nearest
 *  where it looks now (the focus) to the centre of the screen (or of the map a panel leaves, as `shiftForInset`). Null
 *  when that point already stands in the middle fifth of the screen: the camera does not move. */
export function framePathNearest(s: Framed, view: Pose, inset: ViewInset, fovDeg = 50): Pose | null {
  const at = nearestOnPath(s.coords, view.x, view.y);
  const W = Math.max(1, inset.viewW), H = Math.max(1, inset.viewH);
  const cam = new PerspectiveCamera(fovDeg, W / H, 1, 1e6);
  placeCamera(cam, view, 0, pitchDegFor(view.distance), { ...RIG, fovDeg });
  const v = new Vector3(at.x, 0, -at.y).project(cam);
  const sx = ((v.x + 1) / 2) * W, sy = ((1 - v.y) / 2) * H;
  if (v.z < 1 && Math.abs(sx - W / 2) <= 0.1 * W && Math.abs(sy - H / 2) <= 0.1 * H) return null;
  return shiftForInset({ ...view, x: at.x, y: at.y }, inset, fovDeg);
}

/** The pose that frames several proposals at once (a joint): their centres' middle, far enough to hold their spread. */
export function framePoseAll(all: readonly Framed[], ctx: FrameContext): Pose | null {
  if (!all.length) return null;
  const poses = all.map((s) => framePose(s, ctx));
  const x = poses.reduce((a, p) => a + p.x, 0) / poses.length, y = poses.reduce((a, p) => a + p.y, 0) / poses.length;
  const spread = Math.max(...poses.map((p) => Math.hypot(p.x - x, p.y - y)));
  const own = Math.max(...poses.map((p) => p.distance));
  return { x, y, headingDeg: poses[0]!.headingDeg, distance: Math.min(FRAMING.maxM * 2, Math.max(own, 2.2 * spread + 60)) };
}
