// The front door of 50-find-hotspots: its whole public API.
// Import from "@find-hotspots/00-find-hotspots".
export { findHotspots } from "./60-assemble-hotspots";
export { summarizeHotspot, type SummaryOptions } from "./70-summarize-hotspot";
export { CONTRACT_VERSION, DEFAULT_OPTIONS } from "./05-define-the-contract";
export { hotspotAt } from "./65-pick-the-cluster";
export { WIDER_STEP, fadeTheWider, footprintsOverlap, type FootprintRow } from "./49-fade-the-wider";
export { CONSENSUS, activityFloor, scoreTheConsensus, votersOnTheMap, type ConsensusScore, type VotedRow } from "./48-score-the-consensus";
export type {
  HeatGrid,
  Hotspot,
  HotspotOptions,
  HotspotResult,
  HotspotSummary,
  Kind,
  Representative,
  Shape,
  Submission,
  TypeTally,
  Vote,
  XY,
  XYZ,
} from "./05-define-the-contract";
