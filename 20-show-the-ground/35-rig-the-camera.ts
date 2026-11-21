// The camera rig, as in The Sims and city builders: one focus point on the ground, a
// heading, and a zoom distance; the pitch follows the zoom ("zoom-dependent pitch"):
// top-down from 2 km out, coming down from about 800 m, clearly oblique by 250 m and
// low near the ground. Wheel and pinch zoom about the ground point under the cursor, left-drag pans,
// right-drag turns (and Shift-drag where the caller says Shift is free, `shiftTurns`: an area without the selection of several; elsewhere with Shift or Ctrl held a drag draws a selection box, 30/00), so does a double-click held and dragged (and two fingers twisting); the
// arrows, WASD, Q and E steer, a plain double-click recentres. A flight (37) moves it by the clock instead, until it
// lands or a hand (a press, the wheel, a key) or another move stops it. And a heading can be followed (the phone's
// compass, 39): the view turns to it wherever it is, through a flight too, until a hand turns the view or a move
// asks for a heading of its own.
// Every change is damped toward its target, and `update` says whether the view still
// moves, so the scene renders only while it does.
import { MathUtils, PerspectiveCamera, Plane, Raycaster, Vector2, Vector3 } from "three";
import type { Bounds } from "./25-mark-the-region";
import { flightPose } from "./37-fly-the-camera";

/** The rig's tuning, in one place. The pitch runs through `pitchCurve`'s [distance m, pitch °] knots on a
 *  monotone cubic in ln d, level before the first knot and after the last. */
export const RIG = {
  minDistanceM: 25,
  maxDistanceM: 4000,
  pitchCurve: [[25, 14], [120, 30], [250, 45], [500, 61], [800, 69], [2000, 72]] as [number, number][],
  fovDeg: 50,
  /** The share of the way to the target each 60 Hz frame covers. */
  damping: 0.12,
  /** near = max(minNearM, d / nearDivisor), far = d · farMultiple: the 1 cm heights never z-fight at any zoom. */
  minNearM: 0.5,
  nearDivisor: 200,
  farMultiple: 25,
  /** Zoom per wheel pixel (a line is 16 px; a trackpad pinch arrives as a ctrl-wheel, three times as strong). */
  wheelPerPixel: 0.0015,
  /** Keyboard pan in distances per second, and turn in degrees per second; drag turn in degrees per pixel. */
  keyPanPerSecond: 0.8,
  keyTurnDegPerSecond: 60,
  dragTurnDegPerPixel: 0.25,
  /** A press this soon (ms) after a click and this near it (px) is a double press: held and dragged, it turns. */
  doublePressMs: 350,
  doublePressPx: 8,
  /** A press that moves no further than this (px) is still a click or a hold. */
  pressSlopPx: 5,
  /** A finger held this long (ms) within the slop takes the armed object's ghost; one that moves sooner pans. */
  touchHoldMs: 150,
  /** Two fingers turn the map only once they have turned this far (degrees): a pinch that is a zoom drifts a few
   *  degrees as hands do, and the map should not turn with it. Past it the map follows the fingers one to one. */
  pinchTurnSlopDeg: 8,
  /** A finger's press that moves no further than this (px) is still a tap: a fingertip wanders more than a mouse. */
  touchTapSlopPx: 10,
};
export type RigConfig = typeof RIG;

/** Where the rig looks: the focus in local metres (x east, y north), the bearing from the focus to
 *  the camera (degrees clockwise from north), and the distance from the camera to the focus. */
export interface Pose { x: number; y: number; headingDeg: number; distance: number }

/** What the app state shows of the camera (degrees and metres). */
export interface CameraState { focus: [number, number, number]; heading: number; distance: number; pitch: number }

/** A monotone cubic through knots (Fritsch–Butland tangents, level at both ends): it never overshoots a knot,
 *  so the pitch only ever rises with the distance. */
export function monotoneCubic(knots: readonly [number, number][], x: number): number {
  const n = knots.length, first = knots[0]!, last = knots[n - 1]!;
  if (x <= first[0]) return first[1];
  if (x >= last[0]) return last[1];
  const slope = (i: number) => (knots[i + 1]![1] - knots[i]![1]) / (knots[i + 1]![0] - knots[i]![0]);
  const tangent = (i: number) => {
    if (i === 0 || i === n - 1) return 0;
    const a = slope(i - 1), b = slope(i);
    return a * b <= 0 ? 0 : 2 / (1 / a + 1 / b);
  };
  let i = 0;
  while (x > knots[i + 1]![0]) i++;
  const [x0, y0] = knots[i]!, [x1, y1] = knots[i + 1]!, h = x1 - x0, t = (x - x0) / h;
  const t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * h * tangent(i) + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * h * tangent(i + 1);
}

/** The pitch above the horizontal (degrees) at a zoom distance, or the override. */
export function pitchDegFor(d: number, c: RigConfig = RIG, overrideDeg?: number | null): number {
  if (overrideDeg !== undefined && overrideDeg !== null) return overrideDeg;
  return monotoneCubic(c.pitchCurve.map(([dk, p]) => [Math.log(dk), p] as [number, number]), Math.log(Math.max(1e-3, d)));
}

/** The share of the way a damped value moves in `dtSec` (frame-rate independent). */
export function dampFactor(perFrame: number, dtSec: number): number {
  return 1 - Math.pow(1 - perFrame, dtSec * 60);
}

/** Put the camera at a pose: looking at the focus (at height focusZ) from the heading, at the pitch,
 *  with near and far following the distance. */
export function placeCamera(camera: PerspectiveCamera, pose: Pose, focusZ: number, pitchDeg: number, c: RigConfig = RIG): void {
  const p = MathUtils.degToRad(Math.min(89.5, pitchDeg)), h = MathUtils.degToRad(pose.headingDeg);
  const flat = pose.distance * Math.cos(p);
  camera.position.set(pose.x + flat * Math.sin(h), focusZ + pose.distance * Math.sin(p), -(pose.y + flat * Math.cos(h)));
  camera.up.set(0, 1, 0);
  camera.lookAt(pose.x, focusZ, -pose.y);
  const near = Math.max(c.minNearM, pose.distance / c.nearDivisor), far = pose.distance * c.farMultiple;
  if (near !== camera.near || far !== camera.far || camera.fov !== c.fovDeg) {
    camera.near = near; camera.far = far; camera.fov = c.fovDeg;
    camera.updateProjectionMatrix();
  }
  camera.updateMatrixWorld();
}

/** A press, and when and where it was (client pixels). */
export interface Press { t: number; x: number; y: number }

/** Whether a press is the second of a double press: soon after a click and near it. */
export function isDoublePress(click: Press | null, now: Press, c: RigConfig = RIG): boolean {
  return !!click && now.t - click.t <= c.doublePressMs && Math.hypot(now.x - click.x, now.y - click.y) <= c.doublePressPx;
}

/** A finger pressed on the map with an object armed, by how far (px) it has moved and how long (ms, by the events'
 *  own time stamps) since it went down: a pan once it moves past the slop before the hold time, a hold (the ghost in
 *  the hand) once it has stayed within the slop that long, undecided before either. */
export function touchPressIs(movedPx: number, elapsedMs: number, c: RigConfig = RIG): "pan" | "hold" | null {
  if (elapsedMs >= c.touchHoldMs) return "hold";
  return movedPx > c.pressSlopPx ? "pan" : null;
}

/** The button a click with a mouse or a finger landed on (`detail` > 0; Enter or Space on a button is 0), to let go
 *  of: Chrome leaves the focus on it, and the map's keys (R, Escape, Delete, the arrows) then went to the button. */
export function buttonToLetGo<T>(ev: { detail: number; target: { closest?(sel: string): T | null } | null }): T | null {
  if (ev.detail <= 0 || !ev.target || typeof ev.target.closest !== "function") return null;
  return ev.target.closest("button");
}

const raycaster = new Raycaster();
const plane = new Plane(new Vector3(0, 1, 0), 0);

/** Where the ray through a screen point (NDC) meets the level plane at `height` (world y), or null above the horizon. */
export function groundUnder(camera: PerspectiveCamera, ndc: Vector2, height: number, out: Vector3): Vector3 | null {
  raycaster.setFromCamera(ndc, camera);
  plane.constant = -height;
  return raycaster.ray.intersectPlane(plane, out);
}

const hit = new Vector3();
/** Move the pose's focus so the world point `anchor` sits under `ndc` with the camera at the pose's
 *  distance and pitch: set the camera, re-project, shift the focus by the error, twice more. */
export function solveAnchor(camera: PerspectiveCamera, pose: Pose, anchor: Vector3, ndc: Vector2, focusZ: number, pitchDeg: number, c: RigConfig = RIG): void {
  for (let i = 0; i < 3; i++) {
    placeCamera(camera, pose, focusZ, pitchDeg, c);
    // a ray at or near the horizon meets the plane past the far plane, or never: leave the focus be
    if (!groundUnder(camera, ndc, anchor.y, hit) || hit.distanceTo(camera.position) > camera.far) return;
    pose.x += anchor.x - hit.x; pose.y += hit.z - anchor.z;
  }
}

export interface RigOptions {
  /** Ground height (local, world y) at a local point: the focus sits on it. */
  heightAt(x: number, y: number): number;
  /** Where the focus may go: [west, south, east, north] local metres. */
  bounds: Bounds;
  /** A fixed pitch (the ?pitch= debug param) instead of the curve. */
  pitchOverrideDeg?: number | null;
  config?: RigConfig;
  /** Something moved the targets: the scene should render again. */
  onWake?(): void;
}

/** A move whose heading is within this (degrees) of the view's keeps the heading: it does not end a followed one. */
const KEEPS_HEADING_DEG = 1;
/** The least height the camera keeps above the ground under it (m). */
const CLEARANCE_M = 2;

/** A pointer already down, handed to the rig: which, and where it is now. */
export interface PanStart { pointerId: number; clientX: number; clientY: number; timeStamp: number }

type Steer = "forward" | "back" | "left" | "right" | "turn-left" | "turn-right";

export class CameraRig {
  /** What the camera shows now, and where it is heading. */
  readonly pose: Pose = { x: 0, y: 0, headingDeg: 0, distance: 800 };
  readonly target: Pose = { x: 0, y: 0, headingDeg: 0, distance: 800 };
  focusZ = 0;
  /** Off while something else owns the pointer (a kite being dragged). */
  enabled = true;
  /** Whether a double-click recentres (the line tool takes double-clicks to finish a line). */
  recentreOnDoubleClick: () => boolean = () => true;
  /** Hand the rig a pointer that is already down (a finger the drawing let go of: a press that turned out to be a
   *  pan, or the first of two fingers that went to the camera): it pans from where it is now. Wired by steerTheCamera. */
  beginPan: (ev: PanStart) => void = () => undefined;
  /** Hand the rig a press, or a turn of the wheel, that landed on something floating over the map and is the map's all
   *  the same (a pin over a small drawing, 30-draw-proposals/57): from there it is a press on the map itself, so a drag
   *  pans, a second finger pinches, the wheel zooms. Wired by steerTheCamera. */
  pressFromAbove: (ev: PointerEvent) => void = () => undefined;
  wheelFromAbove: (ev: WheelEvent) => void = () => undefined;
  /** True while the view is still on its way to the targets (or a key is held). */
  moving = false;
  /** True while a hand is on it (a drag or a pinch), moving or not. */
  interacting = false;
  readonly config: RigConfig;
  private anchor: { point: Vector3; ndc: Vector2 } | null = null;
  /** The flight under way (37): from where, to where, when it began and how long it takes, and who hears it end. */
  private flight: { from: Pose; to: Pose; start: number; ms: number; done: (landed: boolean) => void } | null = null;
  private readonly steering = new Set<Steer>();
  private readonly scratch = new PerspectiveCamera();
  /** The heading the view follows (the phone's compass, 39), or null while nothing has it. */
  private followed: number | null = null;
  /** A heading to follow has been promised (`awaitHeading`) and not yet given. */
  private awaited = false;
  /** Told when something else took the heading back: a hand's turn, or a move to a pose with a heading of its own. */
  onHeadingTaken: () => void = () => undefined;

  constructor(readonly camera: PerspectiveCamera, private readonly opts: RigOptions) {
    this.config = opts.config ?? RIG;
    this.scratch.aspect = camera.aspect;
  }

  get pitchDeg(): number { return pitchDegFor(this.pose.distance, this.config, this.opts.pitchOverrideDeg); }

  state(): CameraState {
    const r = (v: number, k = 100) => Math.round(v * k) / k;
    return { focus: [r(this.pose.x), r(this.pose.y), r(this.focusZ)], heading: r(this.pose.headingDeg), distance: r(this.pose.distance), pitch: r(this.pitchDeg) };
  }

  /** Follow a heading: the view turns to it, damped, and keeps to it as it changes; the focus and the zoom stay the
   *  hand's and every move's, and a flight under way carries on and lands on it. `null` lets go, leaving the view as
   *  it is. */
  follow(deg: number | null): void {
    this.followed = deg === null ? null : MathUtils.euclideanModulo(deg, 360);
    this.awaited = false;
    if (deg !== null) this.wake();
  }
  /** A heading to follow is on its way (the compass was turned on and has not read yet): a hand's turn or a move with
   *  a heading of its own before it comes takes the heading back just the same, so the first reading does not undo it. */
  awaitHeading(): void { this.awaited = true; }
  get following(): boolean { return this.followed !== null; }
  /** Something else sets the heading: whoever followed one, or waits to, is told, once. */
  private takeHeading(): void {
    if (this.followed === null && !this.awaited) return;
    this.followed = null; this.awaited = false;
    this.onHeadingTaken();
  }
  /** A move to a pose takes the heading back unless it keeps the one the view has (callers that only move the focus
   *  pass the heading they read from the rig, the pose's or the target's). */
  private moveTakesHeading(deg: number): void {
    if (this.followed === null && !this.awaited) return;
    const far = (from: number) => Math.abs(wrap180(deg - from)) > KEEPS_HEADING_DEG;
    if (far(this.pose.headingDeg) && far(this.target.headingDeg)) this.takeHeading();
  }

  /** Go to a pose (animated with the same damping unless `animate` is false). */
  goTo(view: Pose, animate = true): void {
    this.moveTakesHeading(view.headingDeg);
    this.stopFlight();
    this.anchor = null;
    Object.assign(this.target, view);
    this.clampTarget();
    if (!animate) { Object.assign(this.pose, this.target); this.focusZ = this.opts.heightAt(this.pose.x, this.pose.y); }
    this.wake();
  }

  /** Zoom by a factor (< 1 nearer); about a world point held under a screen point when given, else about the focus. */
  zoomBy(factor: number, about?: { point: Vector3; ndc: Vector2 }): void {
    this.stopFlight();
    this.target.distance *= factor;
    this.anchor = about ? { point: about.point.clone(), ndc: about.ndc.clone() } : null;
    this.clampTarget();
    this.wake();
  }

  /** Hold a world point under a screen point while the distance and heading move (a pinch). */
  holdUnder(point: Vector3, ndc: Vector2): void {
    this.stopFlight();
    this.anchor = { point: point.clone(), ndc: ndc.clone() };
    this.wake();
  }
  setDistance(d: number): void { this.stopFlight(); this.target.distance = d; this.clampTarget(); this.wake(); }
  setHeading(deg: number): void { this.takeHeading(); this.stopFlight(); this.target.headingDeg = deg; this.clampTarget(); this.wake(); }

  /** Move the focus target by local metres (east, north). */
  panBy(dx: number, dy: number): void {
    this.stopFlight();
    this.anchor = null;
    this.target.x += dx; this.target.y += dy;
    this.clampTarget();
    this.wake();
  }

  /** Pan so the world point `grab` sits under the screen point `ndc` once the camera reaches its targets
   *  (the drag follows the hand however far the damped view lags behind). */
  dragTo(grab: Vector3, ndc: Vector2): void {
    this.scratch.aspect = this.camera.aspect;
    placeCamera(this.scratch, this.target, this.opts.heightAt(this.target.x, this.target.y), pitchDegFor(this.target.distance, this.config, this.opts.pitchOverrideDeg), this.config);
    if (!groundUnder(this.scratch, ndc, grab.y, hit) || hit.distanceTo(this.scratch.position) > this.scratch.far) return;
    this.panBy(grab.x - hit.x, hit.z - grab.z);
  }

  /** Where the ray through a screen point meets the level plane at `height`, for the camera as it stands now. */
  groundUnder(ndc: Vector2, height: number, out: Vector3): Vector3 | null { return groundUnder(this.camera, ndc, height, out); }

  /** The point a pan grabs: under the screen point for the camera at its targets (where `dragTo` solves), at the focus level. */
  grabAt(ndc: Vector2, out: Vector3): Vector3 | null {
    const zT = this.opts.heightAt(this.target.x, this.target.y);
    this.scratch.aspect = this.camera.aspect;
    placeCamera(this.scratch, this.target, zT, pitchDegFor(this.target.distance, this.config, this.opts.pitchOverrideDeg), this.config);
    return groundUnder(this.scratch, ndc, zT, out);
  }

  turnBy(deg: number): void { this.takeHeading(); this.stopFlight(); this.target.headingDeg += deg; this.clampTarget(); this.wake(); }
  recentre(x: number, y: number): void { this.stopFlight(); this.anchor = null; this.target.x = x; this.target.y = y; this.clampTarget(); this.wake(); }

  steer(s: Steer, on: boolean): void {
    if (on === this.steering.has(s)) return;
    if (on && (s === "turn-left" || s === "turn-right")) this.takeHeading();
    if (on) this.stopFlight();
    if (on) this.steering.add(s); else this.steering.delete(s);
    this.wake();
  }
  stopSteering(): void { this.steering.clear(); }
  /** Render once more (a hand let go: the view goes back to full resolution). */
  nudge(): void { this.wake(); }

  /** Fly to a pose over `ms` (37's curve; none: straight there): resolves true when it lands, false when a hand or
   *  another move stops it first (the view stays where the flight had got to). */
  fly(to: Pose, ms: number): Promise<boolean> {
    this.moveTakesHeading(to.headingDeg);
    this.stopFlight();
    const goal = { ...to };
    if (ms <= 0) { this.goTo(goal, false); return Promise.resolve(true); }
    this.anchor = null;
    return new Promise<boolean>((done) => {
      this.flight = { from: { ...this.pose }, to: goal, start: performance.now(), ms, done };
      this.wake();
    });
  }
  /** Stop the flight under way where it has got to (nothing when none is). */
  stopFlight(): void {
    const f = this.flight;
    if (!f) return;
    this.flight = null;
    Object.assign(this.target, this.pose);
    this.clampTarget();
    f.done(false);
  }
  get flying(): boolean { return this.flight !== null; }

  /** One frame: damp toward the targets, place the camera; returns whether the view still moves. */
  update(dtSec: number): boolean {
    if (this.flight) return this.flyFrame();
    const c = this.config, dt = MathUtils.clamp(dtSec, 0, 1), k = dampFactor(c.damping, dt);
    const p = this.pose, t = this.target;
    if (this.followed !== null) t.headingDeg = this.followed;
    if (this.steering.size) {
      const step = c.keyPanPerSecond * t.distance * dt, h = MathUtils.degToRad(t.headingDeg);
      // forward is away from the camera (the bearing opposite the heading); right is a quarter turn clockwise of it
      const fx = -Math.sin(h), fy = -Math.cos(h), rx = fy, ry = -fx;
      const s = this.steering;
      const f = (s.has("forward") ? 1 : 0) - (s.has("back") ? 1 : 0), r = (s.has("right") ? 1 : 0) - (s.has("left") ? 1 : 0);
      if (f || r) { this.anchor = null; t.x += (fx * f + rx * r) * step; t.y += (fy * f + ry * r) * step; }
      const turn = (s.has("turn-right") ? 1 : 0) - (s.has("turn-left") ? 1 : 0);
      t.headingDeg += turn * c.keyTurnDegPerSecond * dt;
      this.clampTarget();
    }
    const dh = wrap180(t.headingDeg - p.headingDeg);
    p.headingDeg = MathUtils.euclideanModulo(p.headingDeg + dh * k, 360);
    const dl = Math.log(t.distance / p.distance);
    p.distance *= Math.exp(dl * k);
    const pitch = this.pitchDeg;
    if (this.anchor) {
      solveAnchor(this.camera, p, this.anchor.point, this.anchor.ndc, this.focusZ, pitch, c);
      this.clampPose();
      t.x = p.x; t.y = p.y;
    } else {
      p.x += (t.x - p.x) * k; p.y += (t.y - p.y) * k;
    }
    const zTarget = this.opts.heightAt(p.x, p.y);
    const dz = zTarget - this.focusZ;
    this.focusZ += dz * k;
    const settled = !this.steering.size && Math.abs(dh) < 0.02 && Math.abs(dl) < 1e-3 && Math.abs(dz) < 1e-3 * p.distance &&
      Math.hypot(t.x - p.x, t.y - p.y) < 1e-3 * p.distance;
    if (settled) {
      Object.assign(p, t);
      this.focusZ = this.opts.heightAt(p.x, p.y);
      this.anchor = null;
    }
    placeCamera(this.camera, p, this.focusZ, this.pitchDeg, c);
    this.clearTheGround();
    this.moving = !settled;
    return this.moving;
  }

  /** A frame of the flight: the pose by the clock, the focus height following, landed at the end. */
  private flyFrame(): boolean {
    const f = this.flight!, t = Math.min(1, (performance.now() - f.start) / f.ms);
    if (this.followed !== null) f.to.headingDeg = this.followed; // the flight lands on the heading being followed
    Object.assign(this.pose, flightPose(f.from, f.to, t));
    this.clampPose();
    Object.assign(this.target, this.pose);
    this.focusZ = this.opts.heightAt(this.pose.x, this.pose.y);
    placeCamera(this.camera, this.pose, this.focusZ, this.pitchDeg, this.config);
    this.clearTheGround();
    if (t >= 1) { this.flight = null; this.clampTarget(); f.done(true); }
    this.moving = true; // one more frame after landing settles it
    return true;
  }

  private wake(): void { this.moving = true; this.opts.onWake?.(); }

  /** Low over a slope the camera can stand behind ground that rises above it: lift it clear and look at the focus again. */
  private clearTheGround(): void {
    const cam = this.camera.position, floor = this.opts.heightAt(cam.x, -cam.z) + CLEARANCE_M;
    if (cam.y >= floor) return;
    cam.y = floor;
    this.camera.lookAt(this.pose.x, this.focusZ, -this.pose.y);
    this.camera.updateMatrixWorld();
  }

  private clampTarget(): void {
    const t = this.target, [w, s, e, n] = this.opts.bounds, c = this.config;
    t.x = MathUtils.clamp(t.x, w, e); t.y = MathUtils.clamp(t.y, s, n);
    t.distance = MathUtils.clamp(t.distance, c.minDistanceM, c.maxDistanceM);
    // the heading lives in [0, 360); the damping takes the short way round (wrap180)
    t.headingDeg = MathUtils.euclideanModulo(t.headingDeg, 360);
  }
  private clampPose(): void {
    const p = this.pose, [w, s, e, n] = this.opts.bounds;
    p.x = MathUtils.clamp(p.x, w, e); p.y = MathUtils.clamp(p.y, s, n);
  }
}

/** An angle in radians as the turn from 0 by the short way, in (-π, π]. */
function wrapRad(r: number): number { return r - 2 * Math.PI * Math.round(r / (2 * Math.PI)); }

function wrap180(deg: number): number { return MathUtils.euclideanModulo(deg + 180, 360) - 180; }

export interface SteerOptions {
  /** The visible surface under a client pixel (world metres), or null where the ray misses. */
  pick(clientX: number, clientY: number): Vector3 | null;
  /** Whether a drag with Shift held turns the view: where no selection box takes the Shift press (an area without the
   *  selection of several, Riverside). Unsaid, it does not, and the press is the drawing step's (30/00). */
  shiftTurns?: boolean;
}

/** Whether a press starts a turn of the view: the right button always; Shift with any button only where Shift is free. */
export function pressTurns(ev: { button: number; shiftKey?: boolean }, shiftTurns: boolean): boolean {
  return ev.button === 2 || (shiftTurns && !!ev.shiftKey);
}

const STEER_KEYS: Record<string, Steer> = {
  ArrowUp: "forward", w: "forward", ArrowDown: "back", s: "back", ArrowLeft: "left", a: "left", ArrowRight: "right", d: "right", q: "turn-left", e: "turn-right",
};

/** Wire the pointer, wheel, touch and keyboard to the rig. */
export function steerTheCamera(rig: CameraRig, element: HTMLElement, opts: SteerOptions): void {
  element.style.touchAction = "none";
  // iOS Safari still offers page-scale gestures despite a capped viewport and touch-action. Let pointer events
  // reach the canvas rig, but refuse WebKit's later gesture default everywhere so a pinch or twist can only be the map.
  const refusePageGesture = (ev: Event) => ev.preventDefault();
  for (const type of ["gesturestart", "gesturechange", "gestureend"]) document.addEventListener(type, refusePageGesture, { passive: false });
  const ndcOf = (clientX: number, clientY: number, out: Vector2) => {
    const r = element.getBoundingClientRect();
    return out.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  };
  /** The ground under a client point: the visible surface, else the plane at the focus height. */
  const groundAt = (clientX: number, clientY: number): Vector3 | null =>
    opts.pick(clientX, clientY) ?? rig.groundUnder(ndcOf(clientX, clientY, new Vector2()), rig.focusZ, new Vector3());

  const pointers = new Map<number, { x: number; y: number }>();
  let gesture:
    | { kind: "pan"; grab: Vector3 }
    | { kind: "turn"; lastX: number; double?: boolean }
    | { kind: "pinch"; grab: Vector3; sep: number; angle: number; distance: number; heading: number; turning: boolean }
    | null = null;
  const ndc = new Vector2();
  /** The last click (a press let go where it went down), and whether a double press has turned the view since
   *  (then its dblclick does not recentre). */
  let lastClick: Press | null = null, pressedAt: Press | null = null, doubleTurned = false;
  /** A finger's pan holds until the finger has left the tap's slop (a tap wanders; the camera should not wander with it). */
  let panStarted = true;

  const two = () => { const [a, b] = [...pointers.values()] as [{ x: number; y: number }, { x: number; y: number }]; return { mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, sep: Math.hypot(b.x - a.x, b.y - a.y), angle: Math.atan2(b.y - a.y, b.x - a.x) }; };
  const begin = (ev: { button: number; shiftKey?: boolean; timeStamp: number; pointerType?: string }) => {
    if (pointers.size >= 2) {
      const g = two(), grab = groundAt(g.mx, g.my);
      gesture = grab ? { kind: "pinch", grab, sep: Math.max(1, g.sep), angle: g.angle, distance: rig.target.distance, heading: rig.target.headingDeg, turning: false } : null;
      return;
    }
    const [only] = [...pointers.values()];
    if (!only) { gesture = null; return; }
    if (pressTurns(ev, !!opts.shiftTurns)) { gesture = { kind: "turn", lastX: only.x }; return; }
    // the second press of a double-click, held: dragging it turns the view (let go at once, it recentres)
    if (isDoublePress(lastClick, { t: ev.timeStamp, x: only.x, y: only.y }, rig.config)) { gesture = { kind: "turn", lastX: only.x, double: true }; doubleTurned = false; return; }
    // the hand grabs the ground at the focus height, so the focus slides along that level
    const grab = rig.grabAt(ndcOf(only.x, only.y, ndc), new Vector3());
    gesture = grab ? { kind: "pan", grab } : null;
    panStarted = ev.pointerType !== "touch" || !pressedAt;
  };

  const press = (ev: PointerEvent) => {
    rig.stopFlight(); // a touch stops a flight where it is
    if (!rig.enabled || (ev.pointerType === "mouse" && ev.button !== 0 && ev.button !== 2)) return;
    try { element.setPointerCapture(ev.pointerId); } catch { /* the pointer has already gone */ }
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    pressedAt = pointers.size === 1 ? { t: ev.timeStamp, x: ev.clientX, y: ev.clientY } : null;
    doubleTurned = false; // only the press under way can have turned the view
    begin(ev);
  };
  element.addEventListener("pointerdown", press);
  rig.pressFromAbove = press;
  rig.beginPan = (ev) => {
    if (!rig.enabled || pointers.has(ev.pointerId)) return;
    try { element.setPointerCapture(ev.pointerId); } catch { /* the pointer has already gone */ }
    pointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    pressedAt = null; lastClick = null; doubleTurned = false;
    begin({ button: 0, timeStamp: ev.timeStamp });
  };
  element.addEventListener("pointermove", (ev) => {
    const p = pointers.get(ev.pointerId);
    if (!p || !gesture) return;
    if (!rig.enabled) { release(); return; }
    p.x = ev.clientX; p.y = ev.clientY;
    if (gesture.kind === "pan" && !panStarted && pressedAt) {
      if (Math.hypot(p.x - pressedAt.x, p.y - pressedAt.y) <= rig.config.touchTapSlopPx) return;
      panStarted = true; // the ground the finger first touched is still the one it holds: the view catches up, eased by the damping
    }
    // a hand on the view (lighter frames) only once it moves it: a click does not change the resolution
    rig.interacting = true;
    if (gesture.kind === "pan") rig.dragTo(gesture.grab, ndcOf(p.x, p.y, ndc));
    else if (gesture.kind === "turn") {
      if (gesture.double && pressedAt && Math.hypot(p.x - pressedAt.x, p.y - pressedAt.y) > rig.config.doublePressPx) doubleTurned = true;
      // while the compass has the heading, a double tap's wobble is not a turn: only a press that has moved as one takes it back
      if (rig.following && gesture.double && !doubleTurned) { gesture.lastX = p.x; return; }
      rig.turnBy(-(p.x - gesture.lastX) * rig.config.dragTurnDegPerPixel); gesture.lastX = p.x;
    }
    else if (pointers.size >= 2) {
      const g = two();
      const want = gesture.distance * gesture.sep / Math.max(1, g.sep);
      rig.setDistance(want);
      // at a zoom limit the camera stops but the fingers go on: measure the way back from here, not from where the
      // fingers would have taken it, or closing them again does nothing until they are back where the limit was
      if (rig.target.distance !== want) { gesture.distance = rig.target.distance; gesture.sep = Math.max(1, g.sep); }
      // the turn starts once the fingers have turned past the slop, then follows them
      const turned = wrapRad(g.angle - gesture.angle), slop = MathUtils.degToRad(rig.config.pinchTurnSlopDeg);
      // (from the heading the view has now: a followed one may have moved it since the fingers went down)
      if (!gesture.turning && Math.abs(turned) > slop) { gesture.turning = true; gesture.angle += Math.sign(turned) * slop; gesture.heading = rig.target.headingDeg; }
      if (gesture.turning) rig.setHeading(gesture.heading - MathUtils.radToDeg(wrapRad(g.angle - gesture.angle)));
      rig.holdUnder(gesture.grab, ndcOf(g.mx, g.my, ndc));
    }
  });
  /** Let go of every pointer; if a hand was moving the view, draw once more at full resolution. */
  const release = () => {
    for (const id of pointers.keys()) if (element.hasPointerCapture(id)) element.releasePointerCapture(id);
    pointers.clear(); gesture = null;
    if (rig.interacting) { rig.interacting = false; rig.nudge(); }
  };
  const end = (ev: PointerEvent) => {
    if (!pointers.has(ev.pointerId)) return;
    // a left click (a pan let go near where it went down; not a right-drag turn, nor the end of a double press)
    // can start a double press
    lastClick = pointers.size === 1 && pressedAt && gesture?.kind === "pan" && ev.type === "pointerup" && Math.hypot(ev.clientX - pressedAt.x, ev.clientY - pressedAt.y) <= rig.config.doublePressPx
      ? { t: ev.timeStamp, x: ev.clientX, y: ev.clientY } : null;
    if (pointers.size === 1) { release(); return; }
    pointers.delete(ev.pointerId);
    if (element.hasPointerCapture(ev.pointerId)) element.releasePointerCapture(ev.pointerId);
    begin(ev); // a pinch that loses a finger carries on as a pan with the other
  };
  element.addEventListener("pointerup", end);
  element.addEventListener("pointercancel", end);
  element.addEventListener("contextmenu", (ev) => ev.preventDefault());

  const wheel = (ev: WheelEvent) => {
    rig.stopFlight();
    if (!rig.enabled) return;
    ev.preventDefault();
    const px = ev.deltaY * (ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? 400 : 1);
    const factor = Math.exp(px * rig.config.wheelPerPixel * (ev.ctrlKey ? 3 : 1));
    const point = groundAt(ev.clientX, ev.clientY);
    rig.zoomBy(factor, point ? { point, ndc: ndcOf(ev.clientX, ev.clientY, ndc) } : undefined);
  };
  element.addEventListener("wheel", wheel, { passive: false });
  rig.wheelFromAbove = wheel;

  element.addEventListener("dblclick", (ev) => {
    if (doubleTurned) { doubleTurned = false; return; } // the double press turned the view: no recentring
    if (!rig.enabled || !rig.recentreOnDoubleClick()) return;
    const p = opts.pick(ev.clientX, ev.clientY);
    if (p) rig.recentre(p.x, -p.z);
  });

  // The keyboard steers only when nothing else has the focus (a note, a search box, the picker).
  const free = (ev: KeyboardEvent) => {
    const t = ev.target as HTMLElement | null;
    return !(t && t !== document.body && !(t instanceof HTMLCanvasElement)) && !ev.ctrlKey && !ev.metaKey && !ev.altKey;
  };
  window.addEventListener("keydown", (ev) => {
    const s = STEER_KEYS[ev.key.length === 1 ? ev.key.toLowerCase() : ev.key];
    if (!s || !free(ev) || !rig.enabled) return;
    ev.preventDefault();
    rig.steer(s, true);
  });
  window.addEventListener("keyup", (ev) => { const s = STEER_KEYS[ev.key.length === 1 ? ev.key.toLowerCase() : ev.key]; if (s) rig.steer(s, false); });
  window.addEventListener("blur", () => rig.stopSteering());
  // A button clicked with a mouse or a finger lets go of the focus (Chrome keeps it there, and the keys above and the
  // drawing's R, Escape and Delete then went to the button); one reached by the keyboard keeps it.
  window.addEventListener("click", (ev) => {
    const b = buttonToLetGo({ detail: ev.detail, target: ev.target as Element | null });
    // the button itself, or the one a re-render put in its place (the toolbar keeps the focus on the same id)
    const a = document.activeElement;
    if (b instanceof HTMLElement && a instanceof HTMLButtonElement && (a === b || !b.isConnected)) a.blur();
  });
}
