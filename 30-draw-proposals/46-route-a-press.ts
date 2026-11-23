// Who has a press on the map: the selection, the box's handles, a path's waypoints or the camera. One pure decision, so the
// table of what a press does in each mode, on a mouse and on a finger, is a test and not a reading of listeners.
//
// In Select (the grab button, the default): a press on a placed object of mine takes it, selected or not, and a
// drag carries it from where it was grabbed (a press let go without a drag only selects); a press on a waypoint of a
// path I may reshape (an end or a bend, within a fingertip of its dot on a touch screen, a node circle's with a mouse)
// takes that waypoint, selected or not, before anything else there: a pin, an object, the ground (Eric, 11/23:
// "dragging a path waypoint is interpreted as panning the map ... waypoint drags take priority"); a press on the
// selected path's body bends it there, as its "Drag to bend" cue says; a press on empty ground, on someone else's
// object, on a thing already there or on the body of a path not selected is the camera's, with or without a
// selection, so the map always scrolls the same way (Eric, 11/21: "click and drag on the placed object to move the
// object in select and move mode"). A press on a box handle belongs to that handle: the corners and edges resize, the
// stem turns, and nothing else does. In Select several (or with Shift, Ctrl or Cmd held) any press draws the white
// box, and its tap toggles one drawing, objects and paths alike, an object before a path where both lie under it
// (toggledByATap). A second finger is the camera's whatever it lands on; the gesture code lets the first go, so it is
// not asked here.
import type { ReshapeKind } from "./40-keep-the-drawing-state";

/** What lies under a press: one of my placed objects (the selected one or another), someone else's (a selected
 *  one of theirs is still theirs to look at), a waypoint of a path I may reshape, the selected path's body (one I may
 *  reshape), any other line's body, one of the selection box's handles, or nothing. */
export type PressOn = "empty" | "mine" | "mine-selected" | "theirs" | "theirs-selected" | "waypoint" | "line-selected" | "line" | "handle";

export interface PressFacts {
  mode: "select" | "place" | "path";
  /** "Select several" is on (the pointer button). */
  severalMode: boolean;
  /** Shift, Ctrl or Cmd is held. */
  modifier: boolean;
  /** The mouse and a finger route alike; kept so the table is stated for both. */
  pointer: "mouse" | "touch" | "pen";
  on: PressOn;
}

export type PressGoesTo = "move" | "reshape" | "handle" | "box" | "camera";

export function routeAPress(f: PressFacts): PressGoesTo {
  if (f.mode !== "select") return "camera";
  if (f.severalMode || f.modifier) return "box";
  if (f.on === "handle") return "handle";
  if (f.on === "waypoint" || f.on === "line-selected") return "reshape";
  if (f.on === "mine" || f.on === "mine-selected") return "move";
  return "camera";
}

/** What a press found under it: a proposal (its id and kind) and whether it is mine to change (a path: mine to reshape,
 *  which someone else's selected one is on a desk, saved as a fork of mine). */
export interface PressUnder { id: string; kind: "point" | "line"; mine: boolean }

/** Name what a press is on. A waypoint of a path I may reshape comes first (`waypointOf`: that path's id, from
 *  waypointUnder), as its kite and end circle already stand over everything; then a pin, which stands above its object,
 *  as it does for a click (Eric, 11/21: "click and drag on the pin icon for an object should also move it"); else the
 *  body under the press. */
export function pressOnOf(pin: PressUnder | null, body: PressUnder | null, selectedId: string | null, waypointOf: string | null = null): PressOn {
  if (waypointOf) return "waypoint";
  const under = pin ?? body;
  if (!under) return "empty";
  if (under.kind === "line") return under.mine && under.id === selectedId ? "line-selected" : "line";
  return under.mine ? (under.id === selectedId ? "mine-selected" : "mine") : under.id === selectedId ? "theirs-selected" : "theirs";
}

/** What a tap in Select several (or a click with a modifier held) toggles, from every drawing that lies where it landed,
 *  in the order they are offered: a crowd's pin stands for several (its lead first, and the lead alone is what the pin
 *  names), and an object may stand on a path. The next one not yet selected is taken, so tapping the one pin twice takes
 *  the path and then the bench beside it, as a click in single Select takes another drawing than the selected one; when
 *  every one there is in, the first is taken out (a selected pin stands alone, so a pin never has all of them in).
 *  One drawing alone is simply toggled. The rest of the selection is never touched. */
export function toggledByATap(there: readonly string[], selected: readonly string[]): string[] {
  const first = there.find((id) => !selected.includes(id)) ?? there[0];
  return first === undefined ? [] : [first];
}

/** How far from a waypoint's dot a press still takes it (client px): a finger, half the 44 px hit area of a selected
 *  path's end circle (50's handleSizes); a mouse or a pen, half the 18 px node circle and a pixel. */
export const WAYPOINT_GRAB_PX = { touch: 22, mouse: 10, pen: 10 } as const;

/** A path I may reshape as the screen shows it: its waypoints in client pixels (null: behind the camera). */
export interface PathOnScreen { id: string; selected: boolean; waypoints: readonly ({ x: number; y: number } | null)[] }

/** The waypoint a press lands on: the nearest within reach (`WAYPOINT_GRAB_PX` for the pointer), a waypoint of the
 *  selected path before any other path's (it is the one being shaped). None when no waypoint is in reach. */
export function waypointUnder(at: { x: number; y: number }, paths: readonly PathOnScreen[], pointer: "mouse" | "touch" | "pen"): { id: string; index: number } | null {
  const reach = WAYPOINT_GRAB_PX[pointer];
  let best: { id: string; index: number; d: number; selected: boolean } | null = null;
  for (const p of paths) {
    for (const [index, w] of p.waypoints.entries()) {
      const d = w ? Math.hypot(w.x - at.x, w.y - at.y) : Infinity;
      if (d > reach) continue;
      if (!best || (p.selected && !best.selected) || (p.selected === best.selected && d < best.d)) best = { id: p.id, index, d, selected: p.selected };
    }
  }
  return best ? { id: best.id, index: best.index } : null;
}

/** A press on a path let go without a drag: on a path that was not selected it is a click (it selects the path; a tap
 *  on its bend does not remove the bend); on the selected path a press on its body is a click too, and one on a
 *  waypoint ends the reshape as it stands (a bend is removed, an end stays). */
export function releasedWithoutADrag(kind: ReshapeKind, wasSelected: boolean): "click" | "reshape-ends" {
  if (!wasSelected || kind === "bend") return "click";
  return "reshape-ends";
}
