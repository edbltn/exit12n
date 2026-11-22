// The final map (Eric, 11/21): the top map (step 45) at the last phase, every proposal and every vote counted, its ties
// among conflicting proposals searched (the DFS of 45/30: the branch that lets the most votes show, joint votes switched
// on as their members go in), and the rows the results page reads of it. One function for the page at /final/, the
// module beside it (final/top-proposals.js) and the snapshot written when it is published (final/top-proposals.json),
// so the three can never disagree. Pure: no DOM, no clock, no randomness.
//
// Production's API serves no phases and no joint votes: a feed without them reads as phase 1 everywhere (topInputOf),
// which is the last phase, and no joints. The switches are Eric's answers (votes up to the phase, joint votes once a
// fellow member is in, phases pooled: every vote of every phase counts and no phase goes first, Eric 11/22 10:25).
import { OverlapTable, chooseTopMap, topInputOf, type FeedJoint, type FeedSubmission, type TopResult } from "@choose-the-top-map/00-choose-the-top-map";
import { footprintOf, type Footprint } from "@choose-the-top-map/10-measure-the-overlaps";
import { nameOf } from "@vote-on-proposals/10-define-proposal-types";
import { changeOf } from "@vote-on-proposals/20-describe-a-submission";
import { LocalMetres, type LatLon } from "@show-the-ground/10-measure-in-metres";

/** Past every phase there is: chooseTopMap stops at the last one (its maxPhase). */
export const LAST_PHASE = Number.MAX_SAFE_INTEGER;

/** What the final map reads of a drawing: the feed's fields (production's or staging's API). */
export type FinalSubmission = FeedSubmission & { label?: string | null; note?: string | null };

/** The top map at the last phase. `overlaps`: a warm table kept across runs (the page keeps one; each vote then
 *  measures nothing new). */
export function chooseTheFinalMap(subs: readonly FinalSubmission[], joints: readonly FeedJoint[] = [], overlaps: OverlapTable = new OverlapTable()): TopResult {
  const { proposals, votes, ghosts } = topInputOf(subs, joints);
  return chooseTopMap(proposals, votes, ghosts, { phase: LAST_PHASE, phaseVotes: "upto", ghosts: "after", phases: "pool", overlaps });
}

/** The ground the rows are placed on: the project origin (for lat/lon), the ramp's centrelines in local metres (site.json's
 *  `ramp`: way 0 the on-ramp back, way 1 the off-ramp to W 125th St, each from its first point), and the surface classes
 *  (land cover) on a grid. Absent, those fields are null. */
export interface FinalGround {
  origin: LatLon;
  ramp: readonly (readonly (readonly [number, number])[])[];
  cover?: CoverGrid | null;
}

/** The ground's surface class per cell: `cells[row * cols + col]` is an index into `classes`, 255 where nothing is laid
 *  (the park's own ground: grass and leaf litter under the trees). Row 0 is the south edge (minY). */
export interface CoverGrid {
  minX: number;
  minY: number;
  cellM: number;
  cols: number;
  rows: number;
  classes: readonly string[];
  cells: Uint8Array;
}
export const BARE_GROUND = "park ground (grass, leaf litter)";

/** One proposal on the final map, as the results page reads it. */
export interface FinalRow {
  id: string;
  /** What it is called (its own name for create-your-own, else its type's label) and its type id. */
  title: string;
  typeId: string;
  /** "point" (a place: circle or square) or "line" (a path). */
  kind: "point" | "line";
  /** A change to what is there today (remove-road, move-bench…): what it does; null for a new thing. */
  change: "remove" | "move" | null;
  shape: "circle" | "square" | null;
  widthM: number;
  lengthM: number | null;
  rotationDeg: number;
  /** Plan-view coordinates in local metres east and north of the origin: a place's centre, a path's points. */
  coords: [number, number][];
  /** The same as [lat, lon]. */
  latLon: [number, number][];
  /** The footprint's middle (its bounding box's centre) as lat/lon. */
  centre: LatLon;
  /** Plan-view footprint area in m² (the measure the top map's conflicts use). */
  areaM2: number;
  /** Where it sits along the exit: the nearest ramp way, metres along it from its first point, metres off it. */
  alongRamp: { way: number; alongM: number; offM: number } | null;
  /** The surface classes under its footprint, largest share first (shares of the sampled footprint, summing to 1). */
  landCover: { type: string; share: number }[] | null;
  votesFor: number;
  votesAgainst: number;
  /** Its score on the final map: votes for minus against, plus joint votes (none on production). */
  score: number;
  createdAt: number;
}

export interface FinalMap {
  /** The ids shown, in the order placed. */
  selected: string[];
  rows: FinalRow[];
  /** Out of the tie search's budget somewhere (a valid map, its ties then broken by fewest conflicts). */
  approximate: boolean;
  branchPoints: number;
  phase: number;
  proposals: number;
}

/** The final map and its rows, from the feed (and the joints, where the API has them). */
export function finalMapOf(subs: readonly FinalSubmission[], ground: FinalGround | null = null, joints: readonly FeedJoint[] = [], overlaps: OverlapTable = new OverlapTable()): FinalMap {
  const top = chooseTheFinalMap(subs, joints, overlaps);
  const byId = new Map(subs.map((s) => [s.id, s]));
  const local = ground ? new LocalMetres(ground.origin) : null;
  const rows: FinalRow[] = [];
  for (const id of top.selected) {
    const s = byId.get(id);
    if (!s) continue;
    const foot = footprintOf({ kind: s.kind, shape: s.shape, widthM: s.widthM, lengthM: s.lengthM, rotationDeg: s.rotationDeg, coords: s.coords });
    const coords: [number, number][] = (s.kind === "point" ? s.coords.slice(0, 1) : s.coords).map((c) => [round(c[0], 2), round(c[1], 2)]);
    const mid: [number, number] = foot ? [(foot.minX + foot.maxX) / 2, (foot.minY + foot.maxY) / 2] : coords[0] ?? [0, 0];
    const ll = (x: number, y: number): LatLon => local ? local.toLatLon(x, y) : { lat: NaN, lon: NaN };
    const centre = ll(mid[0], mid[1]);
    rows.push({
      id,
      title: nameOf({ typeId: s.typeId, label: s.label ?? null }),
      typeId: s.typeId,
      kind: s.kind,
      change: changeOf(s.typeId)?.action ?? null,
      shape: s.kind === "point" ? s.shape ?? "circle" : null,
      widthM: s.widthM,
      lengthM: s.lengthM ?? null,
      rotationDeg: s.rotationDeg ?? 0,
      coords,
      latLon: local ? coords.map(([x, y]) => { const p = ll(x, y); return [round(p.lat, 7), round(p.lon, 7)] as [number, number]; }) : [],
      centre: local ? { lat: round(centre.lat, 7), lon: round(centre.lon, 7) } : centre,
      areaM2: round(overlaps.area(id) || foot?.area || 0, 1),
      alongRamp: ground?.ramp.length ? alongTheRamp(ground.ramp, mid) : null,
      landCover: ground?.cover && foot ? coverUnder(foot, ground.cover) : null,
      votesFor: s.votes.filter((v) => v.dir === 1).length,
      votesAgainst: s.votes.filter((v) => v.dir === -1).length,
      score: top.scores[id] ?? 0,
      createdAt: s.createdAt,
    });
  }
  return { selected: top.selected, rows, approximate: top.approximate, branchPoints: top.branchPoints, phase: top.phase, proposals: subs.length };
}

const round = (v: number, d: number) => { const k = 10 ** d; return Math.round(v * k) / k; };

/** The nearest ramp way to a point: how far along it (from its first point) the point's foot falls, and how far off. */
export function alongTheRamp(ramp: FinalGround["ramp"], p: readonly [number, number]): { way: number; alongM: number; offM: number } | null {
  let best: { way: number; alongM: number; offM: number } | null = null;
  ramp.forEach((way, w) => {
    let walked = 0;
    for (let i = 1; i < way.length; i++) {
      const [ax, ay] = way[i - 1]!, [bx, by] = way[i]!;
      const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy);
      if (len === 0) continue;
      const t = Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / (len * len)));
      const off = Math.hypot(p[0] - (ax + t * dx), p[1] - (ay + t * dy));
      if (!best || off < best.offM) best = { way: w, alongM: round(walked + t * len, 1), offM: round(off, 1) };
      walked += len;
    }
  });
  return best;
}

/** Whether a point is inside a polygon under nonzero winding (a path's stroke outline can cross itself). */
function inside(poly: readonly (readonly [number, number])[], x: number, y: number): boolean {
  let wn = 0;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!, [xj, yj] = poly[j]!;
    if (yj <= y) { if (yi > y && (xi - xj) * (y - yj) - (x - xj) * (yi - yj) > 0) wn++; }
    else if (yi <= y && (xi - xj) * (y - yj) - (x - xj) * (yi - yj) < 0) wn--;
  }
  return wn !== 0;
}

/** The surface classes under a footprint: the grid's cells whose centres fall inside it (a footprint smaller than a cell
 *  takes the cell under its middle), as shares, largest first. */
export function coverUnder(foot: Footprint, grid: CoverGrid): { type: string; share: number }[] {
  const counts = new Map<string, number>();
  let n = 0;
  const take = (col: number, row: number) => {
    const k = col >= 0 && row >= 0 && col < grid.cols && row < grid.rows ? grid.cells[row * grid.cols + col]! : 255;
    const name = k === 255 ? BARE_GROUND : grid.classes[k] ?? BARE_GROUND;
    counts.set(name, (counts.get(name) ?? 0) + 1);
    n++;
  };
  const c0 = Math.floor((foot.minX - grid.minX) / grid.cellM), c1 = Math.floor((foot.maxX - grid.minX) / grid.cellM);
  const r0 = Math.floor((foot.minY - grid.minY) / grid.cellM), r1 = Math.floor((foot.maxY - grid.minY) / grid.cellM);
  for (let row = r0; row <= r1; row++) {
    for (let col = c0; col <= c1; col++) {
      const x = grid.minX + (col + 0.5) * grid.cellM, y = grid.minY + (row + 0.5) * grid.cellM;
      if (inside(foot.poly, x, y)) take(col, row);
    }
  }
  if (n === 0) take(Math.floor(((foot.minX + foot.maxX) / 2 - grid.minX) / grid.cellM), Math.floor(((foot.minY + foot.maxY) / 2 - grid.minY) / grid.cellM));
  return [...counts].map(([type, c]) => ({ type, share: round(c / n, 3) })).sort((a, b) => b.share - a.share || (a.type < b.type ? -1 : 1));
}
