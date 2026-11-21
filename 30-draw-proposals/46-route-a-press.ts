// Who has a press on the map: the selection, the box's handles or the camera. One pure decision, so the table
// of what a press does in each mode, on a mouse and on a finger, is a test and not a reading of listeners.
//
// In Select (the grab button, the default): a press on a placed object of mine takes it, selected or not, and a
// drag carries it from where it was grabbed (a press let go without a drag only selects); a press on empty
// ground, on someone else's object, on a thing already there or on a line's body is the camera's, with or
// without a selection, so the map always scrolls the same way (Eric, 11/21: "click and drag on the placed
// object to move the object in select and move mode"). A press on a box handle belongs to that handle: the
// corners and edges resize, the stem turns, and nothing else does. In Select several (or with Shift, Ctrl or
// Cmd held) any press draws the white box. A second finger is the camera's whatever it lands on; the gesture
// code lets the first go, so it is not asked here.

/** What lies under a press: one of my placed objects (the selected one or another), someone else's (a selected
 *  one of theirs is still theirs to look at), a line's body, one of the selection box's handles, or nothing. */
export type PressOn = "empty" | "mine" | "mine-selected" | "theirs" | "theirs-selected" | "line" | "handle";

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

export type PressGoesTo = "move" | "handle" | "box" | "camera";

export function routeAPress(f: PressFacts): PressGoesTo {
  if (f.mode !== "select") return "camera";
  if (f.severalMode || f.modifier) return "box";
  if (f.on === "handle") return "handle";
  if (f.on === "mine" || f.on === "mine-selected") return "move";
  return "camera";
}

/** What a press found under it: a proposal (its id and kind) and whether it is mine to change. */
export interface PressUnder { id: string; kind: "point" | "line"; mine: boolean }

/** Name what a press is on. A pin stands above its object, so the pin's proposal comes first, as it does for a click
 *  (Eric, 11/21: "click and drag on the pin icon for an object should also move it"); else the body under the press. */
export function pressOnOf(pin: PressUnder | null, body: PressUnder | null, selectedId: string | null): PressOn {
  const under = pin ?? body;
  if (!under) return "empty";
  if (under.kind === "line") return "line";
  return under.mine ? (under.id === selectedId ? "mine-selected" : "mine") : under.id === selectedId ? "theirs-selected" : "theirs";
}
