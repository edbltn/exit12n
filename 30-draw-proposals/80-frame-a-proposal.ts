// The angle that shows a proposal best, for a flight to it (the top proposals' list, a shared link, Next and Previous):
// along a path, facing the long side of a court or any oblong place, from the downhill side on a slope, never from
// inside a building or under the viaduct's deck, and otherwise with the least turn from where the camera faces now.
// Pure: the ground's heights and what stands over it come in as functions (00 wires the terrain and the structures).
import { pitchDegFor, type Pose } from "@show-the-ground/35-rig-the-camera";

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
   *  crowns with the hotspot's ground label (3 m letters) across the screen; this shows where it is, and its pin marks it (2026-11-16). */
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

/** The pose that puts the framed thing in the middle of the map that is left over, not under the panel: the focus (the
 *  screen's middle) moves across the screen by half the difference of what is covered at the two sides (away from a
 *  window at the left, Exit 12N's since 2026-11-21, so the thing stands at its right; away from a panel at the right),
 *  and toward the camera by half what is covered at the bottom (the thing then stands above a phone's sheet), in
 *  ground metres at the focus (a screen's pixel
 *  is 2·d·tan(fov/2)/height metres, and a metre up the screen is 1/sin(pitch) metres along the ground). The camera
 *  stands at the heading from the focus (35's placeCamera), so on the ground toward the camera is (sin h, cos h) and
 *  the screen's left is (cos h, -sin h): the
 *  test beside this projects the thing through that camera and says where it lands. */
export function shiftForInset(pose: Pose, inset: ViewInset, fovDeg = 50): Pose {
  const left = inset.left ?? 0;
  if (!left && !inset.right && !inset.bottom) return pose;
  const mpp = (2 * pose.distance * Math.tan((fovDeg * Math.PI) / 360)) / Math.max(1, inset.viewH);
  const h = rad(pose.headingDeg), sin = Math.max(0.2, Math.sin(rad(pitchDegFor(pose.distance))));
  const toLeft = ((left - inset.right) / 2) * mpp, along = ((inset.bottom / 2) * mpp) / sin;
  return { ...pose, x: pose.x + Math.cos(h) * toLeft + Math.sin(h) * along, y: pose.y - Math.sin(h) * toLeft + Math.cos(h) * along };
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
