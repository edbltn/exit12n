// The public contract of 50-find-hotspots: what the app hands in, what it gets
// back, and every tuning knob with its default. README.md explains each knob.
//
// Coordinates are local east-north-up metres from the project origin
// (20-show-the-ground/local-metres.ts); z is the surface height. Clustering and
// heat work in plan view (x, y); z is carried through and averaged so the
// representative line keeps a sensible height before the lead re-drapes it.

export type Kind = "point" | "line";
export type Shape = "circle" | "square";
export type XYZ = [number, number, number];
export type XY = [number, number];

export interface Vote {
  voterId: string;
  dir: 1 | -1;
}

export interface Submission {
  id: string;
  kind: Kind;
  /** Proposal type, e.g. "bike-lane". */
  typeId: string;
  /** Line width, or point diameter (circle) / side (square), in metres. Clamped to [0.05, 100]: one mistyped width must not set the grid for everyone. */
  widthM: number;
  /** Points only; defaults to "circle". Ignored for lines. */
  shape?: Shape;
  color: string;
  /** Point: one coordinate (extra ones are ignored). Line: the densified surface path, ≥ 2 coordinates. */
  coords: XYZ[];
  /** Line: the clicked dots. Not used by the clustering; carried for the caller. */
  waypoints?: XYZ[];
  authorId: string;
  /** One entry per voter (40-vote-on-proposals keeps it so). If a voter appears more than once their entries are summed and the sign is their vote, so order never matters. The author's own vote is ignored (authoring already counts as support). */
  votes: Vote[];
  createdAt: number;
}

export interface Representative {
  /** Point: one coordinate (robust centre). Line: the averaged path, resampled by arc length, oriented west-to-east (south-to-north on ties). */
  coords: XYZ[];
  /** Weighted median of the members' widths. */
  widthM: number;
  /** Points only: the majority shape (by member weight). */
  shape?: Shape;
}

export interface TypeTally {
  typeId: string;
  /** Member submissions of this type. */
  submissions: number;
  /** Distinct people who authored or voted on a member of this type. */
  people: number;
  /** Distinct people whose every action on this type here was for (authoring counts as for). */
  support: number;
  /** Distinct people whose every action on this type here was against. */
  oppose: number;
  /** Distinct people with some of each. support + oppose + both = people. */
  both: number;
}

export interface Hotspot {
  /** Deterministic: "hs-" + kind initial + FNV-1a of the anchor (the earliest member). Survives members joining or leaving as long as the anchor stays. */
  id: string;
  kind: Kind;
  /** 1-based position in the fair, merged ranking. */
  rank: number;
  /** support − opposeWeight × oppose, floored at 0 (people on both sides move it neither way). */
  score: number;
  /** score / the best score of the same kind, in [0, 1]. */
  kindNormalizedScore: number;
  /** The id of the earliest member (createdAt, then id): the identity the hotspot id hashes. */
  anchorId: string;
  /** The "average" point or line. */
  representative: Representative;
  /** A label/pin spot: the point's centre, or the line's arc-length midpoint. */
  center: XYZ;
  /** Closed-by-convention polygon (first vertex not repeated) in local metres, for highlight and hit tests. */
  footprint: XY[];
  /** Member submission ids, sorted. */
  memberIds: string[];
  /** Sorted by support desc, then people desc, then typeId. */
  typeTally: TypeTally[];
  /** Distinct authors + voters across all members. */
  people: number;
  /** Over the whole hotspot, as City Edit's PlaceSummary counts: all for / all against / some of each. support + oppose + both = people. */
  support: number;
  oppose: number;
  both: number;
}

export interface HeatGrid {
  /** South-west corner of cell (0, 0), in local metres; a multiple of cellM. */
  originX: number;
  originY: number;
  cellM: number;
  /** Columns (east) and rows (north). Row-major, row 0 is the southernmost: index = row * width + col. */
  width: number;
  height: number;
  /** Σ weight × covered fraction × intensity, points only. Intensity = reference brush area / brush area, so every submission adds the same total heat. */
  point: Float32Array;
  /** The same for lines, painted as width-buffered strokes with intensity = reference width / width. */
  line: Float32Array;
  /** Both layers, each exposed against its own busiest cells so neither kind drowns the other, in [0, 1). */
  combined: Float32Array;
  /** How `combined` was made: combined = 1 − exp(−(pointScale·point^exposureGamma + lineScale·line^exposureGamma)). Use the same formula on one layer for a per-kind view. */
  pointScale: number;
  lineScale: number;
  exposureGamma: number;
}

export interface HotspotOptions {
  /** Heat cell size in metres. Grows automatically when the extent would exceed maxGridSide. */
  cellM: number;
  /** Every submission adds the heat of a brush this wide (a line of this width, a circle of this diameter), spread over its own brush: wider brushes paint thinner. */
  heatReferenceWidthM: number;
  /** Largest number of cells along either side of the heat grid. */
  maxGridSide: number;
  /** Fix the heat grid to this box (e.g. the project extent) instead of the data's extent. */
  bounds?: { minX: number; minY: number; maxX: number; maxY: number };
  /** Point clustering: largest edge-to-edge gap (after the size and shape terms) between a point and its hotspot's seed. */
  pointRadiusM: number;
  /** Point clustering: metres of separation per e-fold difference in brush width. */
  pointSizeScaleM: number;
  /** Point clustering: metres of separation between a circle and a square. */
  pointShapeSeparationM: number;
  /** Line resampling step for similarity and averaging. */
  lineSampleM: number;
  /** Line matching tolerance beyond B's half-width: a sample of A "runs along" B when within wB/2 + lineMatchM of it (one-sided; Dice makes the pair symmetric). */
  lineMatchM: number;
  /** Coverage is measured at no more than this many evenly spaced samples per line. */
  lineMatchProbes: number;
  /** Two lines share a hotspot when the Dice overlap of their run-along lengths reaches this. */
  lineLinkDice: number;
  /** Refinement passes of the line average. */
  lineAverageIterations: number;
  /** The line average reads at most this many members (the heaviest). */
  lineAverageMaxMembers: number;
  /** Heat and seeding weight of one submission: max(heatFloor, 1 + voteWeight · (up − down)). */
  voteWeight: number;
  heatFloor: number;
  /** In the hotspot score, each distinct opposing person cancels this many supporters. */
  opposeWeight: number;
  /** "quota": interleave kinds in proportion to their submission share (fair); "score": merge by raw score. */
  fairness: "quota" | "score";
  /** Hotspots with fewer distinct people are dropped. */
  minPeople: number;
  /** Return at most this many hotspots (after ranking). */
  limit: number;
  /** combined heat: a layer's `exposurePercentile` busiest cell maps to this darkness. */
  exposure: number;
  exposurePercentile: number;
  /** combined heat: cell values are raised to this power first, so one submission still shows beside a crowd of 60. */
  exposureGamma: number;
}

export const DEFAULT_OPTIONS: HotspotOptions = {
  cellM: 1,
  heatReferenceWidthM: 2,
  maxGridSide: 2048,
  pointRadiusM: 15,
  pointSizeScaleM: 4,
  pointShapeSeparationM: 8,
  lineSampleM: 4,
  lineMatchM: 6,
  lineLinkDice: 0.5,
  lineMatchProbes: 24,
  lineAverageIterations: 2,
  lineAverageMaxMembers: 64,
  voteWeight: 1,
  heatFloor: 0.25,
  opposeWeight: 1,
  fairness: "quota",
  minPeople: 1,
  limit: Infinity,
  exposure: 0.6,
  exposurePercentile: 0.99,
  exposureGamma: 0.5,
};

export interface HotspotResult {
  hotspots: Hotspot[];
  heat: HeatGrid;
  /** Ids of submissions that could not be used at all (no finite coordinates, a line with < 2 distinct points, an unknown kind). */
  skippedIds: string[];
  /** Ids that arrived more than once; the newest copy (createdAt) was used, the others dropped. */
  duplicateIds: string[];
}

export interface HotspotSummary {
  hotspotId: string;
  kind: Kind;
  rank: number;
  /** Member submissions (n) out of every submission, of either kind, that touches the footprint (N). */
  submissionsHere: number;
  submissionsInArea: number;
  /** Distinct people across the members (authors + voters). PlaceSummary.voters. */
  people: number;
  /** PlaceSummary.support / oppose / both: people whose every action here was for / against / some of each. They add up to `people`. */
  support: number;
  oppose: number;
  both: number;
  /** Same rows as Hotspot.typeTally (leading type first). */
  types: TypeTally[];
  /** The leading type (types[0]), labelled: what the hotspot is about. */
  leadingType: string;
  /** PlaceSummary.other_types: (label, distinct people) for every type after the leading one, people > 0. */
  otherTypes: [string, number][];
  /** The representative, described in numbers for a panel or prompt. */
  shape: {
    kind: Kind;
    widthM: number;
    shape?: Shape;
    /** Lines: representative length in metres (plan view). */
    lengthM?: number;
    center: XYZ;
  };
  /** One plain-language line: "12 people: bike lane 7 for, 1 against; trees 3 for". */
  votesLine: string;
}
