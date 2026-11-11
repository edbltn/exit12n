// A flight from one pose to another (the top proposals' list, a shared link, Next and Previous on the card): one
// smooth move that eases in and out, rises over a long hop so the ground it crosses shows (the pitch follows the
// distance, so the view tips down and back up), and turns the short way round to the heading it lands on. The rig
// (35) runs it by the clock and stops it at any touch; under `prefers-reduced-motion` it takes no time at all.
import type { Pose } from "./35-rig-the-camera";

export const FLIGHT = {
  /** A flight never takes longer than this, nor shorter than `minMs` (unless the motion is reduced). */
  maxMs: 2400,
  minMs: 900,
  /** Milliseconds for each doubling of how far it goes, in lengths of the view (a hop of one view-length takes minMs). */
  msPerDoubling: 380,
  /** How high a long hop rises, as a share of the ground it covers. */
  rise: 0.55,
};

/** Cubic ease in and out. */
export function easeInOut(t: number): number {
  const u = Math.min(1, Math.max(0, t));
  return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
}

const wrap180 = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;

/** The pose `t` of the way through (0 to 1) the flight from `a` to `b`. */
export function flightPose(a: Pose, b: Pose, t: number): Pose {
  if (t <= 0) return { ...a };
  const e = easeInOut(t);
  const travel = Math.hypot(b.x - a.x, b.y - a.y);
  // the zoom moves in its log (so a zoom in and a zoom out feel the same), lifted in the middle by a share of the hop
  // beyond what the views already show
  const base = Math.exp(Math.log(a.distance) + (Math.log(b.distance) - Math.log(a.distance)) * e);
  const lift = Math.max(0, FLIGHT.rise * travel - 0.5 * Math.max(a.distance, b.distance)) * Math.sin(Math.PI * e);
  const heading = a.headingDeg + wrap180(b.headingDeg - a.headingDeg) * e;
  return { x: a.x + (b.x - a.x) * e, y: a.y + (b.y - a.y) * e, headingDeg: ((heading % 360) + 360) % 360, distance: base + lift };
}

/** How long the flight from `a` to `b` takes (ms): longer the further it goes in lengths of the view, within
 *  [minMs, maxMs]; none when the motion is reduced. */
export function flightMs(a: Pose, b: Pose, reducedMotion: boolean): number {
  if (reducedMotion) return 0;
  const views = Math.hypot(b.x - a.x, b.y - a.y) / Math.max(1, Math.min(a.distance, b.distance));
  const turn = Math.abs(wrap180(b.headingDeg - a.headingDeg)) / 180;
  const ms = FLIGHT.minMs + FLIGHT.msPerDoubling * Math.log2(1 + views) + 300 * turn;
  return Math.round(Math.min(FLIGHT.maxMs, Math.max(FLIGHT.minMs, ms)));
}

/** Whether the person asked for less motion. */
export function motionReduced(): boolean {
  try { return window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; }
}
