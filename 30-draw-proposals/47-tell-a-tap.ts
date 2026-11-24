// A tap or a drag on the map, and what a tap does (Eric, 2026-11-23: "a plain tap/click opens the Add menu in place, with
// the keyboard open for search; choosing an option places it right there"). A press that moves past the click's few
// pixels is a drag (the camera pans, as before); one held past the tap's time is a long press; one a second finger joined
// is a pinch; only a short still press is a tap. In Select a tap on empty ground opens Add anchored where it landed, the
// search focused in the same call so a phone's keyboard comes up; a tap on a drawing, a pin or a thing already there
// selects it as before; while something is selected or a menu is open, a tap on empty ground only deselects or closes
// (the next one opens Add). While a path chosen there waits for its second waypoint, the next tap is that waypoint.
// Pure, so the table is a test and not a reading of listeners.

/** The slop a press may wander and still be a tap (the camera's own: 00's DRAG_PX for a mouse, 35's touchTapSlopPx for a
 *  finger), and the longest a tap is held (ms). */
export const TAP = { mouseSlopPx: 5, touchSlopPx: 10, maxMs: 500 };

export interface PressTrace {
  pointer: "mouse" | "touch" | "pen";
  /** The farthest the press got from where it came down (px), not where it was let go: a drag that comes back is a drag. */
  movedPx: number;
  /** From down to up. */
  ms: number;
  /** The most pointers down at once during it. */
  fingers: number;
}

export type PressKind = "tap" | "drag" | "long" | "pinch";

export function pressIs(t: PressTrace, c: typeof TAP = TAP): PressKind {
  if (t.fingers > 1) return "pinch";
  if (t.movedPx > (t.pointer === "mouse" ? c.mouseSlopPx : c.touchSlopPx)) return "drag";
  if (t.ms > c.maxMs) return "long";
  return "tap";
}

export interface TapFacts {
  mode: "select" | "place" | "path";
  /** Select several is on. */
  groupMode: boolean;
  /** What the tap landed on: no drawing on the ground, a drawing, a pin, a thing already there, or no ground at all. */
  on: "nothing" | "drawing" | "pin" | "thing" | "sky";
  /** A drawing or a thing already there was selected when the press came down. */
  selected: boolean;
  /** A menu or the list of what lies here was open when the press came down (the press closed it). */
  openBefore: boolean;
  /** The ground there may be drawn on. */
  inRegion: boolean;
  /** A path chosen from a tap's Add waits for its second waypoint. */
  awaitingSecond: boolean;
}

export type TapDoes = "open-add" | "deselect" | "close" | "select" | "refuse" | "toggle" | "place" | "second-waypoint" | "none";

export function tapDoes(f: TapFacts): TapDoes {
  if (f.awaitingSecond) return f.on === "sky" ? "none" : f.inRegion ? "second-waypoint" : "refuse";
  if (f.mode === "place") return "place";
  if (f.mode === "path") return "none";
  if (f.groupMode) return "toggle";
  if (f.on === "drawing" || f.on === "pin" || f.on === "thing") return "select";
  if (f.openBefore) return "close";
  if (f.on === "sky" || f.selected) return "deselect";
  return f.inRegion ? "open-add" : "refuse";
}

/** Open Add at a client point and focus its search in the same call: on iOS the keyboard comes up only for a focus made
 *  inside the user's gesture (the pointerup that was the tap), never one made after an await or a timer. */
export function openAddAt(at: { x: number; y: number }, menu: { open(at: { x: number; y: number }): void; focusSearch(): void }): void {
  menu.open(at);
  menu.focusSearch();
}
