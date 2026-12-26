/** The colour that ties a suggestion's box in the strip to what it is about on the map (Eric, 11/23: "a color link so each
 *  suggestion is visually tied to what it suggests"): the page's one accent for the first box, a light grey for a second box
 *  shown with it (a placement's link and downvote), so neither is mistaken for the other. Dotted rings on the map, a rule at
 *  the box's left edge. */
export const TIE_COLOURS = ["#E0A23A", "#d9d9d9"] as const;

/** One suggested action, in the one format every suggestion shares. */
export interface Suggestion {
  /** Stable id for tests and for "don't suggest this again". */
  id: string;
  kind: "vote-in-view" | "go-elsewhere" | "link-my-vote";
  /** The proposal's or the place's own name (Eric, 2026-11-21: "Vote on XYZ", "Move to XYZ"). */
  name: string;
  /** One short line: what to do ("Vote on Tree", "Move to a hotspot 120 m away"). */
  title: string;
  /** One or two plain sentences: what happens if you do. */
  body: string;
  /** A vote's count as the proposal view shows it (the proposal's net votes); none for a suggestion that is no vote. */
  votes?: number;
  /** The button's words. */
  actionLabel: string;
  /** The proposal(s) it is about, to outline on the map while it shows. */
  proposalIds: string[];
  /** A vote's Open proposal button: opens the proposal's view, selects it and takes the camera to it, as a row of the Top list does. */
  open?: () => void | Promise<void>;
  /** Does it (a vote's +; a move's flight). */
  run: () => void | Promise<void>;
  /** A vote's other option, −: the same vote path as `run`, the other way. A suggestion that is no vote has none. */
  against?: () => void | Promise<void>;
  /** A nearby offer's other answer: my − on the proposal I placed on or near, which opens. */
  downvote?: () => void | Promise<void>;
}
