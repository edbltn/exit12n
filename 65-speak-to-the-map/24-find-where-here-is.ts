// "Here" in a spoken line is where he stands (Eric, 2026-11-16: "Place a water fountain here" put it where the view was
// centred, not where he stood). This reads the phone's position as a place on the map, without the DOM: the position
// itself when it is on the map, the nearest point of the map's edge when he is just outside it, and nothing (with the
// reason, in the words the Add menu's "Put it where I'm standing" uses) when location is off, too vague, or he is far away.
import type { GeoResult } from "@show-the-ground/39-find-where-you-stand";

/** The worst position error (m) a placement from the phone's position accepts: worse, and the map is for tapping (as the Add menu's). */
export const MAX_FIX_ERROR_M = 50;
/** Farther outside the map than this (m), he is not at the map and nothing is placed. */
export const FAR_OUTSIDE_M = 300;

/** What the ground answers: lat/lon to local metres, whether a point is on the map, the nearest point on it. */
export interface HereBoard {
  toLocal(lat: number, lon: number): readonly number[];
  contains(x: number, y: number): boolean;
  nearestInside(x: number, y: number): { x: number; y: number; outsideM: number } | null;
}

export type Here =
  | { kind: "gps"; at: [number, number] }
  | { kind: "edge"; at: [number, number]; outsideM: number }
  | { kind: "far"; outsideM: number }
  | { kind: "off"; why: "denied" | "unavailable" | "vague"; accuracyM?: number };

export function hereFrom(result: GeoResult, board: HereBoard): Here {
  if ("error" in result) return { kind: "off", why: result.error };
  const { fix } = result;
  if (fix.accuracyM > MAX_FIX_ERROR_M) return { kind: "off", why: "vague", accuracyM: fix.accuracyM };
  const [x = 0, y = 0] = board.toLocal(fix.lat, fix.lon);
  if (board.contains(x, y)) return { kind: "gps", at: [x, y] };
  const near = board.nearestInside(x, y);
  if (!near || near.outsideM > FAR_OUTSIDE_M) return { kind: "far", outsideM: near?.outsideM ?? Infinity };
  return { kind: "edge", at: [near.x, near.y], outsideM: near.outsideM };
}

/** The line to show for a position: why nothing was placed, or that the place is the map's edge; null when it is where he stands. */
export function sayHere(h: Here): string | null {
  switch (h.kind) {
    case "gps": return null;
    case "edge": return "You are just outside the map: placed at its edge";
    case "far": return "You are too far from the map to place anything where you stand: tap the map instead";
    case "off":
      if (h.why === "denied") return "Location is off for this page: tap the map where you are instead";
      if (h.why === "vague") return `Your phone cannot tell where you are to better than ${Math.round(h.accuracyM ?? 0)} m: tap the map where you are instead`;
      return "Could not find where you are: tap the map instead";
  }
}
