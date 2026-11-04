// The public contract of 50-find-hotspots: what the app hands in, what it gets
// back, and every tuning knob with its default. README.md explains each knob.
//
// Version 2 (2026-10-24): hotspots are clusters carved out of the stamped footprints
// (one per type within each connected patch of drawings), not point and line groups; the
// heat is consensus (agreement within a family), with a family and a cluster per cell.
// The version 1 fields are all still here; the point and line grouping knobs are gone.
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
  /** The type's family, e.g. "cycling" (40-vote-on-proposals/12-group-the-types.ts). Missing: the type is its own family. */
  familyId?: string;
  /** Line width, or point diameter (circle) / side (square), in metres. Clamped to [0.05, 100]: one mistyped width must not set the grid for everyone. */
  widthM: number;
  /** A rectangle: a square's length along its turned Y axis (widthM is then its X extent), clamped as widthM is.
   *  Absent: a square. Ignored for circles and lines. */
  lengthM?: number;
  /** Points only; defaults to "circle". Ignored for lines. */
  shape?: Shape;
  /** Squares: how far the square (or rectangle) is turned, degrees clockwise from north. */
  rotationDeg?: number;
  color: string;
  /** Point: one coordinate (extra ones are ignored). Line: the densified surface path, ≥ 2 coordinates. */
  coords: XYZ[];
  /** Line: the clicked dots. Not used by the clustering; carried for the caller. */
  waypoints?: XYZ[];
  authorId: string;
  /** One entry per voter (40-vote-on-proposals keeps it so). If a voter appears more than once their entries are summed and the sign is their vote, so order never matters. The author's own vote is ignored (authoring already counts as support). */
  votes: Vote[];
  /** A vote against something that is there (a removal: + is for removing it, − for keeping it). It weighs by its net
   *  lead, voteWeight × (removes − keeps) over every voter, the author's vote counted, and is never lifted by heatFloor;
   *  while that lead is not positive it is skipped (listed in skippedIds): no heat, no cluster, no label. */
  removal?: boolean;
  createdAt: number;
}

export interface Representative {
  /** The cluster's top drawing (its type's most voted member): a point's one coordinate, or a line's path resampled by arc length. */
  coords: XYZ[];
  widthM: number;
  /** Points only. */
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
  /** Deterministic: "hs-c-" + FNV-1a of the anchor (the earliest member). Survives members joining or leaving as long as the anchor stays. */
  id: string;
  /** The top drawing's kind (points and lines are one code path; the kind only steers the fair ranking). */
  kind: Kind;
  /** 1-based position in the ranking. */
  rank: number;
  /** The cluster's type and its family: the most voted type of the patch of drawings it was carved from. */
  typeId: string;
  familyId: string;
  /** The members' people: support − opposeWeight × oppose, floored at 0. */
  score: number;
  /** score × the cluster's agreement (Σ consensus / Σ heat over its cells: family share² × type bonus): what the ranking sorts by. */
  consensus: number;
  /** consensus / the best consensus of the same kind, in [0, 1]. */
  kindNormalizedScore: number;
  /** The id of the earliest member (createdAt, then id): the identity the hotspot id hashes. */
  anchorId: string;
  /** The label: the member with the most net votes (authoring counts as +1), and that net. */
  topId: string;
  topNet: number;
  /** The top drawing's shape. */
  representative: Representative;
  /** A label spot: the top drawing's centre, or its line's arc-length midpoint. */
  center: XYZ;
  /** The cluster's outline rings (marching squares on the cluster grid), local metres, first vertex not repeated. */
  outline: XY[][];
  /** The largest outline ring, for highlight and hit tests. */
  footprint: XY[];
  /** Cells of the cluster grid that are this cluster's. */
  cells: number;
  /** The drawings of the cluster's type in its patch (they carved it), sorted. */
  memberIds: string[];
  /** Every drawing whose footprint reaches into the cluster (the members and the others under it), sorted: the votes allocated to it. */
  allocatedIds: string[];
  /** Over the allocated drawings: the cluster's type first, then by support desc, people desc, typeId. */
  typeTally: TypeTally[];
  /** Distinct authors + voters across the allocated drawings. */
  people: number;
  /** Over the allocated drawings, as City Edit's PlaceSummary counts: all for / all against / some of each. support + oppose + both = people. */
  support: number;
  oppose: number;
  both: number;
  /** Emerging consensus (48-score-the-consensus): distinct voters across the allocated drawings, the share of their
   *  votes not for the cluster's type, and whether the cluster passes `CONSENSUS`'s thresholds. */
  activity: number;
  conflict: number;
  emerging: boolean;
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
  /** The consensus layer exposed against its own busiest cells, in [0, 1): what the map shows. */
  combined: Float32Array;
  /** How `combined` was made: combined = 1 − exp(−consensusScale · consensus^exposureGamma). pointScale and lineScale expose the
   *  point and line layers the same way, for a per-kind view. */
  pointScale: number;
  lineScale: number;
  consensusScale: number;
  exposureGamma: number;
  /** Per cell: dominant family share² × total heat × (1 + typeBonus × q²), q the leading type's share of that family. */
  consensus: Float32Array;
  /** Per cell: the dominant family's share of the heat, in [0, 1] (1 = everyone here asked for the same family). */
  agreement: Float32Array;
  /** Per cell: the index into familyIds of the cell's cluster's family, 255 where no cluster is. */
  family: Uint8Array;
  familyIds: string[];
  /** Per cell: the dominant proposal there (the most votes among the drawings covering it; ties to the cell's cluster
   *  type, then the earliest), as an index into typeIds, and its votes (net with authoring as +1, times its fade). −1 / 0 where none. */
  dominant: Int32Array;
  dominantVotes: Float32Array;
  /** Per cell: the strongest width fade (49-fade-the-wider) among the drawings of the dominant proposal's type covering it, 1 where nothing is wider; the painter multiplies its opacity by it. */
  dominantFade: Float32Array;
  typeIds: string[];
  /** The largest dominantVotes: what the painter normalises the opacity by. */
  maxVotes: number;
  /** Per cell: the index into HotspotResult.hotspots of the cell's cluster, −1 where none is (the label grid; O(1) picking). */
  cluster: Int32Array;
}

export interface HotspotOptions {
  /** Heat cell size in metres (the stamp and cluster grid). Grows automatically when the extent would exceed maxGridSide. */
  cellM: number;
  /** Every submission adds the heat of a brush this wide (a line of this width, a circle of this diameter), spread over its own brush: wider brushes paint thinner. */
  heatReferenceWidthM: number;
  /** Largest number of cells along either side of the grid. */
  maxGridSide: number;
  /** Fix the grid to this box (e.g. the project extent) instead of the data's extent. */
  bounds?: { minX: number; minY: number; maxX: number; maxY: number };
  /** Line resampling step for the representative line. */
  lineSampleM: number;
  /** Heat and carving weight of one submission: max(heatFloor, 1 + voteWeight · (up − down)); a removal's is voteWeight · its lead, unfloored. */
  voteWeight: number;
  heatFloor: number;
  /** Consensus: a cell whose dominant family is all one type is worth (1 + typeBonus) × the family-only figure. */
  typeBonus: number;
  /** Per submission id, a factor in [0, 1] on its weight (a drawing being ramped in: 55-show-hotspots' pulseIn). */
  fade?: Readonly<Record<string, number>>;
  /** In the hotspot score, each distinct opposing person cancels this many supporters. */
  opposeWeight: number;
  /** "quota": interleave the top drawings' kinds in proportion to their submission share (fair); "score": merge by consensus. */
  fairness: "quota" | "score";
  /** Hotspots with fewer distinct people are dropped (their cells stay unlabelled). */
  minPeople: number;
  /** Return at most this many hotspots (after ranking). */
  limit: number;
  /** combined heat: the `exposurePercentile` busiest cell maps to this darkness. */
  exposure: number;
  exposurePercentile: number;
  /** combined heat: cell values are raised to this power first, so one submission still shows beside a crowd of 60. */
  exposureGamma: number;
}

export const CONTRACT_VERSION = 2;

export const DEFAULT_OPTIONS: HotspotOptions = {
  cellM: 1,
  heatReferenceWidthM: 2,
  maxGridSide: 2048,
  lineSampleM: 4,
  voteWeight: 1,
  heatFloor: 0.25,
  typeBonus: 0.25,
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
  /** Ids of submissions that could not be used at all (no finite coordinates, a line with < 2 distinct points, an unknown kind), and removals whose lead is not positive. */
  skippedIds: string[];
  /** Ids that arrived more than once; the newest copy (createdAt) was used, the others dropped. */
  duplicateIds: string[];
}

export interface HotspotSummary {
  hotspotId: string;
  /** The cluster's family, as an id and as the caller labels it. */
  familyId: string;
  family: string;
  /** The label on the map: the top drawing's type and net, "Add tree +5". */
  headline: string;
  kind: Kind;
  rank: number;
  /** Member submissions (n, the cluster's type) out of every submission allocated to the cluster (N). */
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
