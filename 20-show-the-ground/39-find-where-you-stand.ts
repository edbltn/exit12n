// Where the visitor stands (Eric, 2026-11-15: ask for the location when the app opens; inside the area, open there;
// declined, unavailable or outside, open on the area's first view; and a button that recentres on the visitor or says
// why it cannot). The same for Exit 12N and every area: only the area's own first view (`Ground.start`, from 36 or the
// area's file) differs.
//
// The page asks once, while the ground loads, so the browser's prompt is up early. A position inside the area, from a
// phone that knows where it is to within VAGUE_FIX_M, flies the camera there, but only while the camera is still where
// the page put it and the address names no view of its own (`?view=`, `?p=`, `?distance=`): a visitor who has already
// pinched or opened a proposal is never moved. Every other answer leaves the first view alone and says nothing. The
// button in the dock asks again (the position may have changed, or the permission been given since) and always says
// what it did or why it could not.
import type { Ground } from "./00-show-the-ground";
import type { App } from "./05-keep-the-app-state";
import type { Pose } from "./35-rig-the-camera";
import { atFirstView } from "./36-open-at-the-ramp";

/** How near the walking view is (m): a first view wider than this (a whole park) comes in to it; a nearer one stays. */
export const STAND_DISTANCE_M = 150;
/** A fix this wide (m) cannot say where in the area the visitor is: the view stays, and the button says so. */
export const VAGUE_FIX_M = 300;

export interface Fix { lat: number; lon: number; accuracyM: number }
export type GeoResult = { fix: Fix } | { error: "denied" | "unavailable" };
export type Standing =
  | { kind: "here"; pose: Pose }
  | { kind: "outside" }
  | { kind: "vague"; accuracyM: number }
  | { kind: "denied" }
  | { kind: "unavailable" };

/** The part of `navigator.geolocation` this uses (so a test can stand in for it). */
export interface GeoLike {
  getCurrentPosition(ok: (p: { coords: { latitude: number; longitude: number; accuracy: number } }) => void, fail: (e: { code: number }) => void, options?: object): void;
}

/** The browser's answer as a fix, a refusal (the visitor or their settings said no) or a failure (no sensor, no
 *  answer in time, no geolocation in this browser). */
export function askWhereYouAre(geo: GeoLike | undefined = typeof navigator === "undefined" ? undefined : navigator.geolocation, options: object = { enableHighAccuracy: true, timeout: 12_000, maximumAge: 30_000 }): Promise<GeoResult> {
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
export function standingFrom(result: GeoResult, toLocal: (lat: number, lon: number) => readonly number[], contains: (x: number, y: number) => boolean, start: Pose): Standing {
  if ("error" in result) return { kind: result.error };
  const { fix } = result;
  if (fix.accuracyM > VAGUE_FIX_M) return { kind: "vague", accuracyM: fix.accuracyM };
  const [x = 0, y = 0] = toLocal(fix.lat, fix.lon);
  if (!contains(x, y)) return { kind: "outside" };
  return { kind: "here", pose: { x, y, headingDeg: start.headingDeg, distance: Math.min(start.distance, STAND_DISTANCE_M) } };
}

/** One line for the status bar: why the view did not move to the visitor. No word in it is about a particular input. */
export function sayWhere(s: Exclude<Standing, { kind: "here" }>, placeName: string): string {
  switch (s.kind) {
    case "outside": return `You are outside ${placeName}, so the map stays on its start view`;
    case "vague": return `Your phone can place you only to within ${Math.round(s.accuracyM)} m, too wide to centre the map on you`;
    case "denied": return "Location is off for this page: allow it in your browser's settings to centre the map on you";
    case "unavailable": return "Could not find where you are";
  }
}

/** Whether the opening position may move the camera: the address names no view, and the camera is still on the start. */
export function willFlyOnOpen(search: string, camera: Pose, start: Pose): boolean {
  const q = new URLSearchParams(search);
  if (q.has("view") || q.has("p") || q.has("distance")) return false;
  return atFirstView(camera, start);
}

/** A crosshair: a ring with four ticks. */
const LOCATE_GLYPH = `<svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true"><circle cx="11" cy="11" r="5" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="11" cy="11" r="1.6" fill="currentColor"/><path d="M11 1.5v4M11 16.5v4M1.5 11h4M16.5 11h4" stroke="currentColor" stroke-width="1.6" fill="none"/></svg>`;

/** The flight to the visitor takes this long (ms). */
const FLIGHT_MS = 1200;

/** Wire the location button into the dock (just before the voice slot, so the microphone sits beside it) and, with
 *  `opening` (the question asked at page open), move to the visitor once the ground shows if they are inside the area.
 *  Returns the button. */
export function standWhereYouStand(app: App, ground: Ground, opening: Promise<GeoResult>, placeName: string): HTMLButtonElement {
  const standing = (r: GeoResult) => standingFrom(r, (lat, lon) => ground.grids.toLocal(lat, lon), (x, y) => ground.region.contains(x, y), ground.start);
  const button = document.createElement("button");
  button.type = "button"; button.className = "dock-button icon"; button.id = "locate";
  button.title = "Show where I am";
  button.setAttribute("aria-label", "Show where I am");
  button.innerHTML = LOCATE_GLYPH;
  const end = ground.controls.dock.end;
  end.insertBefore(button, end.querySelector("#voice-slot"));

  let asking = false;
  button.addEventListener("click", () => {
    if (asking) return;
    asking = true; button.setAttribute("aria-busy", "true");
    app.status("Finding where you are…", "busy");
    void askWhereYouAre(undefined, { enableHighAccuracy: true, timeout: 12_000, maximumAge: 0 }).then((r) => {
      const s = standing(r);
      if (s.kind === "here") { app.status("Showing where you are", "info"); void ground.rig.fly(s.pose, FLIGHT_MS); }
      else app.status(sayWhere(s, placeName), "info");
    }).finally(() => { asking = false; button.removeAttribute("aria-busy"); });
  });

  // Opening: the answer was asked for while the ground loaded; use it if it still helps.
  void opening.then((r) => {
    const s = standing(r);
    if (s.kind === "here" && willFlyOnOpen(location.search, ground.rig.target, ground.start)) void ground.rig.fly(s.pose, FLIGHT_MS);
  });
  return button;
}
