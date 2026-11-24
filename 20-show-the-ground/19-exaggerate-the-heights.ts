// The ground's heights stretched a little, so the slopes read on a screen (workshop proposal 42; Eric, 2026-11-23: "yeah
// exaggerate a bit"). Every height is DATUM_M + k · (true − DATUM_M), the datum the river's level, so the water stays where
// it is and the bluff above the ramp stands half as high again. The stretch happens once, to the grids' heights as they
// load (20-load-the-ground): everything that stands on the ground reads it from there (the terrain, the drawings, the
// placed objects, the labels, the camera's floor), so all of it stays on the ground. What the scan measured in absolute
// heights (the streets' surfaces, the trees' feet, the LOD2 buildings, the decks, the piers) moves up by what its ground
// moved, so a building, a tree or the clearance under a deck keeps its true height: only the land is stretched.
// A per-area setting (an area's `verticalExaggeration`); absent, an area is drawn as measured (Riverside). The contour
// lines that go with it (40-drape-the-ortho's contoursAt) are an area's `contours`; absent, an area has none.
import { AREA } from "./12-know-the-area";

/** Exit 12N's stretch. */
export const EXIT12N_EXAGGERATION = 1.5;
/** The height that stays put (m, NAVD88): about the Hudson's level. */
export const DATUM_M = 0;

export class Exaggeration {
  constructor(readonly k: number, readonly datum = DATUM_M) {}
  /** The drawn height of a true one. */
  shown(trueM: number): number { return this.datum + this.k * (trueM - this.datum); }
  /** The true height of a drawn one. */
  trueOf(shownM: number): number { return this.datum + (shownM - this.datum) / this.k; }
  /** How far a thing standing on ground drawn at `shownM` moves up from where it was measured. */
  liftOnShown(shownM: number): number { return shownM - this.trueOf(shownM); }
  /** Stretch a grid's heights in place (a no-data NaN stays NaN); returns them. */
  stretch<T extends Float32Array>(heights: T): T {
    if (this.k === 1) return heights;
    for (let i = 0; i < heights.length; i++) heights[i] = this.shown(heights[i]!);
    return heights;
  }
}

/** An area's stretch: its own `verticalExaggeration`, else none; Exit 12N's when there is no area. */
export function exaggerationOf(area: { verticalExaggeration?: number } | null): number {
  if (!area) return EXIT12N_EXAGGERATION;
  return area.verticalExaggeration ?? 1;
}

/** This page's stretch. */
export const EXAGGERATION = new Exaggeration(exaggerationOf(AREA as { verticalExaggeration?: number } | null));

/** Whether an area's ground carries contour lines: Exit 12N's does; an area's only when its file says so. */
export function contoursOf(area: { contours?: boolean } | null): boolean {
  return area ? area.contours === true : true;
}

/** Whether this page's ground carries contour lines. */
export const CONTOURS = contoursOf(AREA as { contours?: boolean } | null);
