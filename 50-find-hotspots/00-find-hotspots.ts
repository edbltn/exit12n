// The front door of 50-find-hotspots: its whole public API.
// Import from "@find-hotspots/00-find-hotspots" (index.ts re-exports this until the lead switches).
export { findHotspots } from "./60-assemble-hotspots";
export { summarizeHotspot, type SummaryOptions } from "./70-summarize-hotspot";
export { DEFAULT_OPTIONS } from "./05-define-the-contract";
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
