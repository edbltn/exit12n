// The front door of 50-find-areas: its whole public API.
// Import from "@find-areas/00-find-areas".
export { findAreas } from "./60-assemble-areas";
export { CONTRACT_VERSION, DEFAULT_OPTIONS } from "./05-define-the-contract";
export { areaAt } from "./65-pick-the-cluster";
export { WIDER_STEP, fadeTheWider, footprintsOverlap, type FootprintRow } from "./49-fade-the-wider";
export { CONSENSUS, activityFloor, scoreTheConsensus, votersOnTheMap, type ConsensusScore, type VotedRow } from "./48-score-the-consensus";
export type {
  HeatGrid,
  Area,
  AreaOptions,
  AreaResult,
  Kind,
  Representative,
  Shape,
  Submission,
  TypeTally,
  Vote,
  XY,
  XYZ,
} from "./05-define-the-contract";
