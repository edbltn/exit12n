// "Here" in a spoken line is where the blue figure stands (Eric, 2026-11-16: "Place a water fountain here" put it where
// the view was centred, not where he stood; 2026-11-21: "don't require location for it, just put it where the blue guy
// is", and a spoken "place a basketball court here" on a laptop with no location was refused and went unnoticed). The
// figure stands at the view's focus (20/73), so "here" needs no phone, no permission and no wait: it is that spot when
// the editable board holds it, and, when it does not, a line that says what to do.

/** What the ground answers: whether a local point is on the editable board (its rim counts, as for a tap). */
export interface HereBoard {
  contains(x: number, y: number): boolean;
}

export type Here =
  | { kind: "figure"; at: [number, number] }
  | { kind: "outside" }
  | { kind: "off"; why: "unavailable" };

/** Where "here" is, given the figure's spot (local metres). */
export function hereAtTheFigure(figure: { x: number; y: number }, board: HereBoard): Here {
  return board.contains(figure.x, figure.y) ? { kind: "figure", at: [figure.x, figure.y] } : { kind: "outside" };
}

/** The line to show for a position: why nothing was placed; null when it is the figure's spot. */
export function sayHere(h: Here): string | null {
  switch (h.kind) {
    case "figure": return null;
    case "outside": return "The blue figure is outside the editable area: move the map onto the park, then say it again";
    case "off": return "Could not find where you are: tap the map instead";
  }
}
