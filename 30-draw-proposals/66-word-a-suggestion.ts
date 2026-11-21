/** One suggested action, in the one format every suggestion shares. */
export interface Suggestion {
  /** Stable id for tests and for "don't suggest this again". */
  id: string;
  kind: "vote-top-visible" | "go-elsewhere" | "vote-identical-instead" | "link-my-vote";
  /** One short line: what to do. */
  title: string;
  /** One or two plain sentences: what happens if you do. */
  body: string;
  /** The button's words. */
  actionLabel: string;
  /** The proposal(s) it is about, to outline on the map while it shows. */
  proposalIds: string[];
  /** Does it. */
  run: () => void | Promise<void>;
}
