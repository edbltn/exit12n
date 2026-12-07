// Where the visitor stands (Eric, 2026-11-15: ask for the location when the app opens; inside the area, open there;
// declined, unavailable or outside, open on the area's first view; and a button that recentres on the visitor or says
// why it cannot). The same for Exit 12N and every area: only the area's own first view (`Ground.start`, from 36 or the
// area's file) differs.
//
// The page asks once, while the ground loads, so the browser's prompt is up early. A position inside the area, from a
// phone that knows where it is to within APPROXIMATE_FIX_M, flies the camera there, but only while the camera is still where
// the page put it and the address names no view of its own (`?view=`, `?p=`, `?distance=`): a visitor who has already
// pinched or opened a proposal is never moved. Every other answer leaves the first view alone and says nothing. The
// button in the dock asks again (the position may have changed, or the permission been given since) and says why when
// it could not; when it could, the map goes there and a small standing figure marks the spot (Eric, 2026-11-16: no
// "Showing where you are" line; a person on the map, pulsing once on the tap), and the figure follows the phone as it
// moves. Where the camera's own figure stands on the map (73: Exit 12N from 2026-11-20) this mark is a pin, so that
// there is one person on the map and not two; an area without that figure keeps the standing person.
//
// A wide fix (Eric, 2026-11-22: "always go to his location"; an iPad without GPS often answers to within a kilometre):
// the button centres the map on it all the same and says the position is approximate; only past VAGUE_FIX_M (2 km) does
// it say the fix is too wide. A fix whose centre falls just off the drawn area but whose circle reaches it (Eric, 11/22,
// refused at W 116th St and Riverside Drive, 70 m inside the edge) is centred on the nearest point inside, also said to
// be approximate. The page's own question at opening still moves nothing on such a fix.
//
// And which way the visitor faces (Eric, 2026-11-16): a double tap on the same button turns the compass on. The map
// then turns so that what is ahead of the phone is up, and keeps turning with the phone, until the button is tapped
// again or a hand turns the view (the rig's `follow`, 35). The first tap of a double tap acts at once like any single
// tap, so nothing waits to see whether a second one comes.
import { MathUtils, CircleGeometry, Mesh, MeshBasicMaterial } from "three";
import { CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import type { Ground } from "./00-show-the-ground";
import type { App } from "./05-keep-the-app-state";
import type { CameraRig, Pose } from "./35-rig-the-camera";
import { atFirstView } from "./36-open-at-the-ramp";

/** How far out the view over the visitor stands (m): a first view wider than this (a whole park) comes in to it; a
 *  nearer one stays. 300 m shows a block or so of park around them on a phone (150 until 2026-11-16: "a bit too far in"). */
export const STAND_DISTANCE_M = 300;
/** A fix wider than this (m) is approximate (Eric, 11/22: the location button always goes to him; an iPad without GPS
 *  often answers wider): the map is centred on it all the same, and the status line says it is approximate. */
export const APPROXIMATE_FIX_M = 300;
/** A fix this wide (m) cannot say where in the area the visitor is: the view stays, and the button says so (300 until
 *  11/22; a large finite bound now, so a wide fix is centred on with a notice). */
export const VAGUE_FIX_M = 2000;

export interface Fix { lat: number; lon: number; accuracyM: number }
export type GeoResult = { fix: Fix } | { error: "denied" | "unavailable" };
export type Standing =
  | { kind: "here"; pose: Pose; approximateM?: number }
  | { kind: "outside" }
  | { kind: "vague"; accuracyM: number }
  | { kind: "denied" }
  | { kind: "unavailable" };

/** Discard readings wider than 100 metres; weight by inverse variance. */
export function averageFixes(readings: Fix[]): Fix | null {
  const good = readings.filter(f => Number.isFinite(f.lat) && Number.isFinite(f.lon) && Number.isFinite(f.accuracyM) && f.accuracyM > 0 && f.accuracyM <= 100);
  if (!good.length) return null;
  const weights = good.map(f => 1 / f.accuracyM ** 2);
  const total = weights.reduce((a, b) => a + b, 0);
  return { lat: good.reduce((a, f, i) => a + f.lat * weights[i]!, 0) / total, lon: good.reduce((a, f, i) => a + f.lon * weights[i]!, 0) / total, accuracyM: Math.min(...good.map(f => f.accuracyM)) };
}

/** The part of `navigator.geolocation` this uses (so a test can stand in for it). */
export interface GeoLike {
  getCurrentPosition(ok: (p: { coords: { latitude: number; longitude: number; accuracy: number } }) => void, fail: (e: { code: number }) => void, options?: object): void;
}

/** The browser's answer as a fix, a refusal (the visitor or their settings said no) or a failure (no sensor, no
 *  answer in time, no geolocation in this browser). */
export function askWhereYouAre(geo: GeoLike | undefined = typeof navigator === "undefined" ? undefined : navigator.geolocation, options: object = { enableHighAccuracy: true, timeout: 12_000, maximumAge: 0 }): Promise<GeoResult> {
  return new Promise<GeoResult>((resolve) => {
    if (!geo) { resolve({ error: "unavailable" }); return; }
    try {
      geo.getCurrentPosition(
        (p) => resolve({ fix: { lat: p.coords.latitude, lon: p.coords.longitude, accuracyM: p.coords.accuracy } }),
        (e) => resolve({ error: e.code === 1 ? "denied" : "unavailable" }),
        options,
      );
    } catch { resolve({ error: "unavailable" }); }
  });
}

/** What the answer means for the view: over the visitor inside the area (the area's first-view heading, at a walking
 *  distance), or why not. `toLocal` and `contains` are the ground's (lat/lon to local metres; whether a local point is on the board). */
export function standingFrom(result: GeoResult, toLocal: (lat: number, lon: number) => readonly number[], contains: (x: number, y: number) => boolean, start: Pose,
  _nearestInside?: (x: number, y: number) => { x: number; y: number; outsideM: number } | null): Standing {
  if ("error" in result) return { kind: result.error };
  const { fix } = result;
  if (fix.accuracyM > VAGUE_FIX_M) return { kind: "vague", accuracyM: fix.accuracyM };
  const [x = 0, y = 0] = toLocal(fix.lat, fix.lon);
  if (!contains(x, y)) return { kind: "outside" };
  const pose = { x, y, headingDeg: start.headingDeg, distance: Math.min(start.distance, STAND_DISTANCE_M) };
  return fix.accuracyM > APPROXIMATE_FIX_M ? { kind: "here", pose, approximateM: fix.accuracyM } : { kind: "here", pose };
}

/** The status line for a fix the map was centred on although it is wide. */
export function sayApproximate(accuracyM: number): string {
  return `Your position is approximate, to within ${Math.round(accuracyM)} m: the map is centred on it`;
}

/** Said when the browser's location is off for this page, and nothing after it (Eric, 11/21): the location button comes with it. */
export const LOCATION_OFF = "Location is off for this page";

/** One line for the status bar: why the view did not move to the visitor. No word in it is about a particular input. */
export function sayWhere(s: Exclude<Standing, { kind: "here" }>, placeName: string): string {
  switch (s.kind) {
    case "outside": return `You are outside ${placeName}, so the map stays on its start view`;
    case "vague": return `Your phone can place you only to within ${Math.round(s.accuracyM)} m, too wide to centre the map on you`;
    case "denied": return LOCATION_OFF;
    case "unavailable": return "Could not find where you are";
  }
}

/** The status line for an answer that did not move the view: its words, and, where location is off, the location button
 *  (the cluster's icon and action: `find`) so it can be turned on from there. */
export function tellWhere(s: Exclude<Standing, { kind: "here" }>, placeName: string, find: () => void): { text: string; action?: { label: string; icon: string; run(): void } } {
  const text = sayWhere(s, placeName);
  return s.kind === "denied" ? { text, action: { label: SHOW_WHERE_I_AM, icon: LOCATE_GLYPH, run: find } } : { text };
}

/** Moves the figure to the visitor: the blue figure stands at the rig's focus (73), so the view goes over the phone's
 *  position (with the compass on or asked for, it keeps the heading the view has). */
export function moveTheFigureTo(rig: CameraRig, pose: Pose, compassOn: boolean, ms: number = FLIGHT_MS): Promise<boolean> {
  return rig.fly(compassOn ? { ...pose, headingDeg: rig.target.headingDeg } : pose, ms);
}

/** Whether the opening position may move the camera: the address names no view, and the camera is still on the start. */
export function willFlyOnOpen(search: string, camera: Pose, start: Pose): boolean {
  const q = new URLSearchParams(search);
  if (q.has("view") || q.has("p") || q.has("distance")) return false;
  return atFirstView(camera, start);
}

// ── which way the phone faces ─────────────────────────────────────────────────────────────────────────────────────
/** Magnetic north from true north here, degrees east (west is negative). Both areas are in Manhattan: −12.49° at
 *  40.80 N 73.97 W for November 2026, moving +0.04° a year (NOAA's WMM-2025). A phone's compass reads from magnetic
 *  north (Safari's `webkitCompassHeading` is CoreLocation's magneticHeading); the map is drawn to true north. */
export const MAGNETIC_DECLINATION_DEG = -12.5;
/** A second tap on the location button this soon (ms) after the first is a double tap. Nothing waits this long: the
 *  first tap has already acted. */
export const DOUBLE_TAP_MS = 400;
/** A reading must move this far (degrees) to turn the map: a compass at rest wanders by less. */
export const COMPASS_JITTER_DEG = 1;
/** With no reading this long (ms) after the compass is turned on, the device has none. */
const NO_READING_MS = 3000;
export const NO_COMPASS = "This device has no compass, so the map does not turn with it";
export const COMPASS_UNSURE = "The compass has no reading yet: move the phone in a figure of eight";
export const COMPASS_REFUSED = "The compass is not allowed for this page, so the map does not turn with the phone";

/** Whether a tap on the location button is a first tap or the second of a double tap. */
export function tapIs(lastTapMs: number | null, nowMs: number): "first" | "second" {
  return lastTapMs !== null && nowMs - lastTapMs <= DOUBLE_TAP_MS ? "second" : "first";
}

const mod360 = (deg: number) => MathUtils.euclideanModulo(deg, 360);
const turn180 = (deg: number) => mod360(deg + 180) - 180;

/** The part of a DeviceOrientationEvent this reads (Safari adds the two webkit fields). */
export interface OrientationLike { alpha?: number | null; absolute?: boolean; webkitCompassHeading?: number; webkitCompassAccuracy?: number }

/** What is up on the screen, in degrees clockwise from magnetic north, or null when the reading says nothing about
 *  north: Safari's `webkitCompassHeading` (unless its accuracy is negative: no reading yet), elsewhere 360 − alpha of
 *  an absolute reading (alpha turns anticlockwise). Both are for the top of the phone, whatever its tilt; a screen
 *  turned on its side adds its angle. */
export function compassHeading(e: OrientationLike, screenAngleDeg: number): number | null {
  let top: number;
  if (typeof e.webkitCompassHeading === "number" && Number.isFinite(e.webkitCompassHeading)) {
    if ((e.webkitCompassAccuracy ?? 0) < 0) return null;
    top = e.webkitCompassHeading;
  } else if (e.absolute === true && typeof e.alpha === "number" && Number.isFinite(e.alpha)) top = 360 - e.alpha;
  else return null;
  return mod360(top + screenAngleDeg);
}

/** The rig's heading that puts a compass heading up on the screen: the rig's is the bearing from the focus to the
 *  camera (35), so the camera stands behind the visitor, opposite the way they face. */
export function mapHeadingFor(compassDeg: number, declinationDeg: number = MAGNETIC_DECLINATION_DEG): number {
  return mod360(compassDeg + declinationDeg + 180);
}

/** The next heading to turn to: the reading, once it has moved past the jitter from the last one used (the short way
 *  round), else null. */
export function headingStep(last: number | null, next: number, jitterDeg: number = COMPASS_JITTER_DEG): number | null {
  return last === null || Math.abs(turn180(next - last)) >= jitterDeg ? next : null;
}

export interface Compass {
  /** On, or asking the phone for it. */
  readonly on: boolean;
  /** Turn it on. Call it from the tap itself: Safari shows its one question only then. */
  start(): void;
  stop(): void;
}

/** The compass: once started the rig follows the phone's heading until `stop`, or until something else takes the
 *  heading back (the rig says so, from the moment it is started). `onChange` hears it go on and off; `say` gets one
 *  plain line when the phone refuses or has no compass, or has one that cannot find north yet (it then keeps waiting). */
export function followTheCompass(rig: CameraRig, say: (line: string) => void, onChange: (on: boolean) => void): Compass {
  let state: "off" | "asking" | "on" = "off", last: number | null = null, timer: ReturnType<typeof setTimeout> | null = null;
  /** The phone has a compass that answers, but with no north in it yet (Safari's accuracy below zero: it needs calibrating). */
  let unsure = false;
  const screenAngle = (): number => {
    const w = window as Window & { orientation?: number };
    return (typeof screen !== "undefined" && screen.orientation ? screen.orientation.angle : w.orientation) ?? 0;
  };
  const hear = (e: Event): void => {
    if (state === "off") return;
    const heading = compassHeading(e as OrientationLike, screenAngle());
    if (heading === null) { unsure ||= typeof (e as OrientationLike).webkitCompassHeading === "number"; return; }
    if (timer) { clearTimeout(timer); timer = null; }
    state = "on";
    const step = headingStep(last, heading);
    if (step === null) return;
    last = step;
    rig.follow(mapHeadingFor(step));
  };
  const listen = (on: boolean): void => {
    for (const type of ["deviceorientationabsolute", "deviceorientation"]) { if (on) window.addEventListener(type, hear); else window.removeEventListener(type, hear); }
  };
  const end = (line?: string): void => {
    if (state === "off") return;
    state = "off"; last = null; unsure = false;
    if (timer) { clearTimeout(timer); timer = null; }
    listen(false);
    rig.follow(null); // following or still waiting for a heading: either way it is let go
    onChange(false);
    if (line) say(line);
  };
  rig.onHeadingTaken = () => end();
  return {
    get on() { return state !== "off"; },
    start() {
      if (state !== "off") return;
      const Orientation = (window as Window & { DeviceOrientationEvent?: { requestPermission?: () => Promise<string> } }).DeviceOrientationEvent;
      if (!Orientation) { say(NO_COMPASS); return; }
      state = "asking"; onChange(true);
      rig.awaitHeading(); // a hand's turn before the first reading ends it too
      const begin = (): void => {
        if (state !== "asking") return;
        listen(true);
        // no reading in time: no compass, unless one is answering without a north (it is said, and waited for)
        timer = setTimeout(() => { timer = null; if (unsure) say(COMPASS_UNSURE); else end(NO_COMPASS); }, NO_READING_MS);
      };
      if (typeof Orientation.requestPermission !== "function") { begin(); return; }
      // Safari on a phone: one system question, asked from this tap, answered once per visit
      let answer: Promise<string>;
      try { answer = Orientation.requestPermission(); } catch { answer = Promise.resolve("denied"); }
      answer.then((a) => { if (a === "granted") begin(); else end(COMPASS_REFUSED); }, () => end(COMPASS_REFUSED));
    },
    stop: () => end(),
  };
}

// ── the figure where the visitor stands ───────────────────────────────────────────────────────────────────────────
/** A small standing person, drawn here: a head over a tapered coat, on the spot's ring. */
const PERSON_SHAPES = `<path d="M13 13.5c-5 0-8 2.6-8 7 0 1.4.8 2.4 1.9 2.8L8.6 35h8.8l1.7-11.7c1.1-.4 1.9-1.4 1.9-2.8 0-4.4-3-7-8-7z"/><circle cx="13" cy="6.5" r="5"/>`;
/** A map pin in the same box: a drop with its tip on the spot (the bottom middle), and a hole in its head. */
const PIN_SHAPES = `<path d="M13 37C10 30 3.5 21 3.5 13a9.5 9.5 0 0 1 19 0c0 8-6.5 17-9.5 24z"/>`;
const PIN_HOLE = `<circle cx="13" cy="13" r="3.4" fill="#fff"/>`;
/** The mark where the visitor stands: the shapes twice, a white edge under them (so it reads on grass and on paving),
 *  then the mark itself; a person, or a pin where the camera's figure is the person on the map (73). */
export function hereGlyph(kind: "person" | "pin"): string {
  const shapes = kind === "pin" ? PIN_SHAPES : PERSON_SHAPES;
  return `<span class="ring" aria-hidden="true"></span><svg width="26" height="40" viewBox="0 0 26 40" aria-hidden="true"><ellipse cx="13" cy="36.5" rx="6.5" ry="2.5" class="spot"/><g class="edge">${shapes}</g><g class="body">${shapes}</g>${kind === "pin" ? PIN_HOLE : ""}</svg>`;
}

interface Figure { put(x: number, y: number, pulse: boolean): void; hide(): void }

/** The mark on the map, its foot on the spot, the same size at every zoom and in front of the trees. */
function standAFigure(ground: Ground, mark: "person" | "pin"): Figure {
  const el = document.createElement("div");
  el.className = "you-are-here"; el.id = "you-are-here";
  el.setAttribute("role", "img");
  el.setAttribute("aria-label", "You are here");
  el.innerHTML = hereGlyph(mark);
  const obj = new CSS2DObject(el);
  obj.center.set(0.5, 1); // the element's bottom middle sits on the point
  let shown = false;
  return {
    put(x, y, pulse) {
      obj.position.set(x, ground.surfaceHeightAt(x, y), -y);
      if (!shown) { ground.scene.add(obj); shown = true; }
      if (pulse) { el.classList.remove("pulse"); void el.offsetWidth; el.classList.add("pulse"); } // once on the tap, then still
      ground.requestRender();
    },
    hide() { if (shown) { ground.scene.remove(obj); shown = false; ground.requestRender(); } },
  };
}

/** A crosshair: a ring with four ticks. */
/** The map's locate glyph. */
export const LOCATE_GLYPH = `<svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true"><circle cx="11" cy="11" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="11" cy="11" r="1.6" fill="currentColor"/><path d="M11 1.5v4M11 16.5v4M1.5 11h4M16.5 11h4" stroke="currentColor" stroke-width="1.6" fill="none"/></svg>`;

/** The flight to the visitor takes this long (ms). */
const FLIGHT_MS = 1200;
/** The location button's name (and the status line's copy of it). */
const SHOW_WHERE_I_AM = "Show where I am";
/** How often the figure asks where the phone is (ms), while the page is in sight. */
const FOLLOW_EVERY_MS = 4000;
const FINDING = "Finding where you are…";

/** Wire the location button into the dock (between the trees-and-buildings switch and Add) and, with
 *  `opening` (the question asked at page open), move to the visitor once the ground shows if they are inside the area.
 *  One tap finds the visitor; two turn the compass on (see the head of this file). `mark` is what stands where the
 *  visitor is: a person, or a pin where the camera's figure is the person on the map (73). Returns the button. */
export function standWhereYouStand(app: App, ground: Ground, opening: Promise<GeoResult>, placeName: string, mark: "person" | "pin" = "person"): HTMLButtonElement {
  const standing = (r: GeoResult) => standingFrom(r, (lat, lon) => ground.grids.toLocal(lat, lon), (x, y) => ground.region.contains(x, y), ground.start, (x, y) => ground.region.nearestInside(x, y));
  const button = document.createElement("button");
  const bar = ground.controls.bar; // the one bar: the button is the last of the map's cluster
  button.type = "button"; button.className = bar ? "map-button" : "dock-button icon"; button.id = "locate";
  button.title = `${SHOW_WHERE_I_AM}. Tap twice to turn the map the way you face`;
  button.setAttribute("aria-label", SHOW_WHERE_I_AM);
  button.setAttribute("aria-pressed", "false"); // pressed while the compass turns the map
  button.innerHTML = LOCATE_GLYPH;
  const end = ground.controls.dock?.end;
  if (bar) bar.cluster.appendChild(button);
  else if (end) end.insertBefore(button, end.querySelector("#dock-add"));

  const rig = ground.rig;
  const compass = followTheCompass(rig, (line) => app.status(line, "info"), (on) => button.setAttribute("aria-pressed", String(on)));
  const figure = standAFigure(ground, mark);
  const circle = new Mesh(new CircleGeometry(1, 64), new MeshBasicMaterial({ color: 0x2878be, transparent: true, opacity: 0.18, depthWrite: false }));
  circle.rotation.x = -Math.PI / 2;
  circle.visible = false;
  ground.scene.add(circle);
  const showAccuracy = (fix: Fix, x: number, y: number): void => {
    circle.position.set(x, ground.surfaceHeightAt(x, y) + 0.3, -y);
    circle.scale.setScalar(fix.accuracyM); circle.visible = true; ground.requestRender();
  };
  /** The figure follows the phone from the first position inside the area on (the camera does not: the view is the
   *  visitor's). It asks where the phone is every few seconds while the page is in sight, one question at a time,
   *  and never keeps a standing watch: a browser that is watching keeps every other question (a tap here, "put it
   *  here" by voice) waiting for a position newer than the one it has, and one that does not come fails them. */
  let following = false, asked = false, next: ReturnType<typeof setTimeout> | null = null;
  const follow = (): void => {
    next = null;
    if (!following || asked || document.hidden) return;
    asked = true;
    void askWhereYouAre(undefined, { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 }).then((r) => {
      if ("error" in r) return; // no answer this time: the figure stays where it was last seen
      const s = standing(r);
      if (s.kind === "here") { figure.put(s.pose.x, s.pose.y, false); showAccuracy(r.fix, s.pose.x, s.pose.y); } else { figure.hide(); circle.visible = false; }
    }).finally(() => { asked = false; if (following && !document.hidden && next === null) next = setTimeout(follow, FOLLOW_EVERY_MS); });
  };
  const watch = (): void => { if (following) return; following = true; next = setTimeout(follow, FOLLOW_EVERY_MS); };
  // the phone's position is not asked for while the page is out of sight (its battery); back in sight, it is again
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { if (next !== null) { clearTimeout(next); next = null; } }
    else if (following && next === null) follow();
  });
  /** The view over the visitor; with the compass on (or asked for) it keeps the heading the view has. */
  const flyTo = (pose: Pose): void => { void moveTheFigureTo(rig, pose, compass.on); };

  /** The line now in the status bar, and the last one this button put there: found, its own line goes (an earlier
   *  "you are outside …" as much as "Finding …"), and nobody else's does. */
  let shownLine = "", mine = "";
  app.on("status", (s) => { shownLine = s.text; });
  const tell = (line: string, level: "info" | "busy", action?: { label: string; icon: string; run(): void }): void => { mine = line; app.status(line, level, action); };
  let asking = false;
  const show = (r: GeoResult): void => {
    const s = standing(r);
    if (s.kind !== "here") { const t = tellWhere(s, placeName, find); tell(t.text, "info", t.action); return; }
    if (s.approximateM !== undefined) tell(sayApproximate(s.approximateM), "info");   // centred on all the same, and said so
    else { if (mine && shownLine === mine) app.clearStatus(); mine = ""; } // found: the map and the figure say it
    figure.put(s.pose.x, s.pose.y, true);
    if ("fix" in r) showAccuracy(r.fix, s.pose.x, s.pose.y);
    watch();
    flyTo(s.pose);
  };
  const find = (): void => {
    if (asking) return;
    asking = true; button.setAttribute("aria-busy", "true");
    tell(FINDING, "busy");
    const geo = navigator.geolocation;
    if (!geo) { show({ error: "unavailable" }); asking = false; button.removeAttribute("aria-busy"); return; }
    const readings: Fix[] = [];
    if (next !== null) { clearTimeout(next); next = null; }
    let watchId: number | undefined, timer: ReturnType<typeof setTimeout> | undefined, got = false;
    const finish = (): void => { if (watchId !== undefined) geo.clearWatch(watchId); if (timer) clearTimeout(timer); asking = false; button.removeAttribute("aria-busy"); if (following && !document.hidden && next === null) next = setTimeout(follow, FOLLOW_EVERY_MS); };
    try {
      watchId = geo.watchPosition(p => {
        const fix = { lat: p.coords.latitude, lon: p.coords.longitude, accuracyM: p.coords.accuracy };
        if (fix.accuracyM > 100 || fix.accuracyM <= 0 || !Number.isFinite(fix.accuracyM)) return;
        readings.push(fix);
        const average = averageFixes(readings);
        if (!average) return;
        show({ fix: average });
        if (!got) { got = true; if (timer) clearTimeout(timer); timer = setTimeout(finish, 4000); }
      }, e => { if (!got) show({ error: e.code === 1 ? "denied" : "unavailable" }); finish(); }, { enableHighAccuracy: true, maximumAge: 0, timeout: 12000 });
      timer = setTimeout(() => { if (!got) show({ error: "unavailable" }); finish(); }, 12000);
    } catch { show({ error: "unavailable" }); finish(); }
  };

  let lastTap: number | null = null, tapEndedCompass = false;
  button.addEventListener("click", (ev) => {
    if (tapIs(lastTap, ev.timeStamp) === "second") {
      // the double tap: on, unless its first tap has just turned the compass off
      lastTap = null;
      if (!tapEndedCompass) compass.start();
      return;
    }
    lastTap = ev.timeStamp;
    tapEndedCompass = compass.on;
    compass.stop();
    find();
  });

  // Opening: the answer was asked for while the ground loaded; use it if it still helps.
  void opening.then((r) => {
    if (asking) return;
    const s = standing(r);
    if (s.kind !== "here" || s.approximateM !== undefined) return;   // a wide fix moves nothing by itself: the button, asked, does
    figure.put(s.pose.x, s.pose.y, false);
    if ("fix" in r) showAccuracy(r.fix, s.pose.x, s.pose.y);
    watch();
    if (willFlyOnOpen(location.search, rig.target, ground.start)) flyTo(s.pose);
  });
  return button;
}
