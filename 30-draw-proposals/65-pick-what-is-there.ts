// Pick what is already there, so people can voice their support for it, or propose to move or
// remove it (Eric, 2026-11-01: "select something that is already there in real life and propose
// to move or remove it"; "a similar interface when I select it: −/+ ... just a here today").
// The things: the scanned and census trees step 20 raises, the courts, pitches, playgrounds and
// plazas of play-areas.json, the walk paths (OpenStreetMap's footways) and the roads (its
// driveable ways, the Henry Hudson Parkway and its ramps among them; Eric, 2026-11-02: "Make Exit
// 12N road and henry hudson parkway selectable too (in segments though)") of streets.json, each on
// the board, with a stable id (the data carries no census or OSM ids for trees and areas yet: a
// tree is named by its table coordinates, an area by a hash of its ring, a path or a road by its
// OSM way, and a road longer than SEGMENT_M by its way and the piece of it, cut in equal lengths).
// A small grid index finds the thing under a ground point (a tree by its trunk, a path within 2 m
// of its line, then a tree by its crown, an area by its ring, a road by its strip); a tree
// standing in front of the pointer is picked by a ray against the trees' instanced meshes (the
// instance's matrix says which tree), and a road on a bridge by the ray meeting its deck. A
// thing is unmistakably "here today": a dashed grey-and-white outline on hover (never a proposal
// colour), a "Here today" tag over it, and the here-today card (60: the proposal card's Cast row,
// + to keep it and − to remove it, and nothing else). A vote on a thing is a vote on
// its removal (40's voteOnThing). The proposals this makes are ordinary submissions of the family
// "Changes to what's there" (remove-<kind>, move-<kind>; a road is only closed, remove-road)
// carrying the thing in `existing` and, for a move, `from`; a removal that leads (more for
// removing than for keeping) hatches the thing's footprint grey; a move shows a faint copy at its
// new spot (a tree as a translucent model, a court as the court object the court types stand as)
// and a line from where it stands; the existing courts themselves stand as that same court object,
// so an existing court and a proposed one look alike apart from the "Here today" affordance. 40 holds the state, 50 paints, 00
// wires the pointer; this file knows the things, the picking and the few objects of its own.
import { Box3, Group, InstancedMesh, Material, Matrix4, Mesh, MeshLambertMaterial, type Object3D, Raycaster, Shape, ShapeGeometry, Vector2, Vector3 } from "three";
import { CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import type { Ground } from "@show-the-ground/00-show-the-ground";
import { GROUND_DATA_URL, SCAN_DATA_URL, fetchBinary, fetchOptionalJson, groundViewUrl, scanSummarySchema, siteSchema, treesTableSchema } from "@show-the-ground/15-read-the-data-files";
import { distanceToPolyline, insideRings } from "@show-the-ground/25-mark-the-region";
import { treeForm, treeSize, treesFromTable } from "@show-the-ground/56-raise-the-trees";
import { typeColor } from "@vote-on-proposals/12-group-the-types";
import { COURTS, type CourtKind, type ModelKit, courtKindOfSport, courtObject, pointObject, restyle } from "@vote-on-proposals/15-model-each-proposal";
import { newId, type Existing, type ExistingKind, type Submission, type XY, type XYZ } from "@vote-on-proposals/20-describe-a-submission";
import { z } from "zod";

/** A thing already on the board: what it is, a stable id, where it stands (its centre and the radius of a circle of
 *  its area), and its real outline when it has one (an area's ring, a walk path's line). */
export interface Thing {
  kind: ExistingKind;
  id: string;
  /** What to call it: "tree", "tennis court", "playground", "walk path", "road". */
  label: string;
  x: number;
  y: number;
  radiusM: number;
  ring?: XY[];
  path?: XY[];
  heightM?: number;
  species?: string | null;
  /** A walk path's or a road's name from OpenStreetMap, when it has one ("Exit 12N" for the site's own ramp). */
  name?: string | null;
  /** Which piece of its way a road is, when the way is longer than SEGMENT_M (k from 0 along the way, of how many). */
  part?: { k: number; of: number };
  /** A road on a bridge (OpenStreetMap's bridge ways): a press on its deck takes it. */
  bridge?: boolean;
  /** A park area's facility or building (66): its sport or use, the park it stands in, its surface and year, and where it was found. */
  sport?: string;
  use?: string;
  place?: string;
  surface?: string;
  builtYear?: number;
  sources?: { source: string; ref: string; detail?: string | null }[];
}

/** The play areas' kinds (15-scan-the-structures/data/play-areas.json) as the things they are. */
const AREA_KINDS: Record<string, { kind: ExistingKind; label: string }> = {
  tennis: { kind: "court", label: "tennis court" }, basketball: { kind: "court", label: "basketball court" }, pitch: { kind: "court", label: "sports pitch" },
  playground: { kind: "playground", label: "playground" }, plaza: { kind: "plaza", label: "plaza" },
  // a park area's facilities and buildings (66)
  court: { kind: "court", label: "court" }, building: { kind: "building", label: "building" },
};
/** A walk path's width (15-scan-the-structures/70-lay-the-streets.py draws footways 2.5 m wide). */
export const PATH_WIDTH_M = 2.5;
/** The OpenStreetMap kinds the street tiles draw as walk paths (the same set as 70-lay-the-streets.py's PATH_KINDS). */
const PATH_KINDS = new Set(["footway", "path", "pedestrian", "cycleway", "steps", "bridleway", "track"]);
/** The OpenStreetMap kinds that are roads people could close to cars: every kind 70-lay-the-streets.py draws as a road
 *  (the parkway, a motorway, with its bridges; the ramps, the *_link ways), and the service roads; not the footways. */
const ROAD_KINDS = new Set(["motorway", "trunk", "primary", "secondary", "tertiary", "residential", "unclassified", "service", "living_street",
  "motorway_link", "trunk_link", "primary_link", "secondary_link", "tertiary_link"]);
/** The site's own two ramps, unnamed in OpenStreetMap: the closed off-ramp, Exit 12N itself (the editable area:
 *  10-fetch-the-ground/00-fetch-the-ground.py's header, site.json's `ramp`), and the on-ramp beside it. */
export const EXIT_12N_OFF_RAMP = 5669370;
export const EXIT_12N_ON_RAMP = 5669328;
const RAMP_NAMES = new Map<number, string>([[EXIT_12N_OFF_RAMP, "Exit 12N"], [EXIT_12N_ON_RAMP, "Exit 12N on-ramp"]]);
/** The longest a road thing runs (m): a longer way is cut into pieces of equal length, each a thing of its own, so a
 *  vote closes a stretch of the parkway, not two kilometres of it. A way this long or shorter stays one thing. */
export const SEGMENT_M = 200;
/** What a road of an OpenStreetMap kind is called: the parkway (a motorway or a trunk), a ramp (a *_link), a road. */
export function roadLabel(kind: string): string { return kind === "motorway" || kind === "trunk" ? "parkway" : kind.endsWith("_link") ? "ramp" : "road"; }
/** A lane's width (m): a road's strip is its lanes (two when OSM does not say) times this. */
export const LANE_M = 3.25;
/** Within this of a tree's trunk a press on the ground takes the tree whatever else is there (m). */
export const TRUNK_PICK_M = 1.5;
/** Within this of a walk path's line a press takes the path, under a crown too (m). */
export const PATH_PICK_M = 2;
/** Whether a way of streets.json is a road (a driveable way). */
export function isRoadWay(w: { kind: string }): boolean { return ROAD_KINDS.has(w.kind); }

/** FNV-1a of a string, as 8 hex digits. */
export function fnv1a(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

/** A tree as a thing: named by its table coordinates (0.1 m, the table's own grid), its crown the footprint. */
export function treeThing(x: number, y: number, crownRadiusM: number, heightM: number, species: string | null): Thing {
  return { kind: "tree", id: `tree:${x.toFixed(1)}:${y.toFixed(1)}`, label: "tree", x, y, radiusM: Math.max(0.5, crownRadiusM), heightM, species };
}

/** A play area as a thing: its ring, its centroid, the radius of the circle of its area, an id from the ring (at 1 cm). */
export function areaThing(areaKind: string, ring: XY[]): Thing {
  const { kind, label } = AREA_KINDS[areaKind] ?? { kind: "plaza" as ExistingKind, label: areaKind };
  let a2 = 0, cx = 0, cy = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x0, y0] = ring[i]!, [x1, y1] = ring[(i + 1) % ring.length]!;
    const c = x0 * y1 - x1 * y0;
    a2 += c; cx += (x0 + x1) * c; cy += (y0 + y1) * c;
  }
  const area = Math.abs(a2) / 2;
  const centre: XY = area > 1e-9 ? [cx / (3 * a2), cy / (3 * a2)] : [ring.reduce((s, p) => s + p[0], 0) / ring.length, ring.reduce((s, p) => s + p[1], 0) / ring.length];
  const key = ring.map(([x, y]) => `${Math.round(x * 100)},${Math.round(y * 100)}`).join(";");
  return { kind, id: `area:${kind}:${fnv1a(key)}`, label, x: centre[0], y: centre[1], radiusM: Math.max(0.5, Math.sqrt(area / Math.PI)), ring };
}

/** How far along a line each of its points lies (m). */
function alongOf(pts: XY[]): number[] {
  const along = [0];
  for (let i = 1; i < pts.length; i++) along.push(along[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]));
  return along;
}
/** The point `s` metres along a line (one of its own points when `s` falls on it). */
function pointAlong(pts: XY[], along: number[], s: number): XY {
  const at = along.findIndex((a) => Math.abs(a - s) < 1e-6);
  if (at >= 0) return pts[at]!;
  let i = 0;
  while (i + 2 < along.length && along[i + 1]! < s) i++;
  const a = pts[i]!, b = pts[i + 1] ?? a, span = along[i + 1]! - along[i]!, t = span ? (s - along[i]!) / span : 0;
  return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
}
/** The middle of a line's length. */
function middleOf(pts: XY[]): XY { const along = alongOf(pts); return pointAlong(pts, along, along[along.length - 1]! / 2); }
/** A line cut into `n` pieces of equal length, in its direction: each keeps the line's own points that fall inside it and
 *  ends at the cut point the next one starts from, so together they cover the line end to end. */
export function cutAlong(pts: XY[], n: number): XY[][] {
  const along = alongOf(pts), total = along[along.length - 1]!;
  const cut = (k: number): XY => (k === 0 ? pts[0]! : k === n ? pts[pts.length - 1]! : pointAlong(pts, along, (total * k) / n));
  return Array.from({ length: n }, (_, k) => {
    const s0 = (total * k) / n, s1 = (total * (k + 1)) / n;
    return [cut(k), ...pts.filter((_, j) => along[j]! > s0 + 1e-6 && along[j]! < s1 - 1e-6), cut(k + 1)];
  });
}
/** A walk path as a thing: its OpenStreetMap way id, its line, the middle of its length as its centre, half its width. */
export function pathThing(wayId: number, pts: XY[], name: string | null = null): Thing {
  const [x, y] = middleOf(pts);
  return { kind: "path", id: `way:${wayId}`, label: "walk path", x, y, radiusM: PATH_WIDTH_M / 2, path: pts, name };
}
/** A road as a thing: its OpenStreetMap way id (and, for a piece of a cut way, `:<k>`), its line, the middle of its
 *  length, a strip of its lanes (two when OSM does not say), its name; "road" unless `more` says what it is. */
export function roadThing(wayId: number, pts: XY[], name: string | null, lanes: number | null, more: { label?: string; part?: { k: number; of: number }; bridge?: boolean } = {}): Thing {
  const [x, y] = middleOf(pts);
  return { kind: "road", id: more.part ? `way:${wayId}:${more.part.k}` : `way:${wayId}`, label: more.label ?? "road", x, y,
    radiusM: ((lanes && lanes > 0 ? lanes : 2) * LANE_M) / 2, path: pts, name, ...(more.part ? { part: more.part } : {}), ...(more.bridge ? { bridge: true } : {}) };
}
/** A driveable way of streets.json as the road things it makes: one, with the id `way:<id>` it has always had (the
 *  remove-road proposals point at it), when it is SEGMENT_M long or shorter; else n = ceil(length / SEGMENT_M) pieces of
 *  equal length, `way:<id>:<k>`. Called a parkway, a ramp or a road by its kind; the site's ramps by their names. */
export function roadThings(w: { id: number; kind: string; name?: string | null; lanes?: number | null; bridge?: boolean | null; pts: XY[] }): Thing[] {
  const name = RAMP_NAMES.get(w.id) ?? w.name ?? null, lanes = w.lanes ?? null, more = { label: roadLabel(w.kind), bridge: !!w.bridge };
  const along = alongOf(w.pts), n = Math.max(1, Math.ceil(along[along.length - 1]! / SEGMENT_M - 1e-9));
  if (n === 1) return [roadThing(w.id, w.pts, name, lanes, more)];
  return cutAlong(w.pts, n).map((path, k) => roadThing(w.id, path, name, lanes, { ...more, part: { k, of: n } }));
}

/** Metres from a point to a thing's edge (negative inside): a tree's crown, a path's or a road's strip, an area's ring. */
export function distanceToThing(t: Thing, x: number, y: number): number {
  if (t.path) return distanceToPolyline(x, y, t.path) - t.radiusM;
  if (t.ring) { const d = distanceToPolyline(x, y, [...t.ring, t.ring[0]!]); return insideRings(x, y, [t.ring]) ? -d : d; }
  return Math.hypot(x - t.x, y - t.y) - t.radiusM;
}

/** The things on the board in a grid, so the one under a point is found among a few. */
export class WhatIsThere {
  private readonly cells = new Map<string, Thing[]>();
  private readonly ids = new Map<string, Thing>();
  readonly cellM = 50;
  constructor(readonly things: Thing[]) {
    for (const t of things) {
      this.ids.set(t.id, t);
      const pts = t.ring ?? t.path ?? [[t.x, t.y]];
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [x, y] of pts) { x0 = Math.min(x0, x - t.radiusM); y0 = Math.min(y0, y - t.radiusM); x1 = Math.max(x1, x + t.radiusM); y1 = Math.max(y1, y + t.radiusM); }
      for (let cx = Math.floor(x0 / this.cellM); cx <= Math.floor(x1 / this.cellM); cx++) for (let cy = Math.floor(y0 / this.cellM); cy <= Math.floor(y1 / this.cellM); cy++) {
        const key = `${cx},${cy}`;
        (this.cells.get(key) ?? this.cells.set(key, []).get(key)!).push(t);
      }
    }
  }
  byId(id: string): Thing | null { return this.ids.get(id) ?? null; }
  private around(x: number, y: number): Thing[] {
    const cx = Math.floor(x / this.cellM), cy = Math.floor(y / this.cellM);
    const out: Thing[] = [];
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const t of this.cells.get(`${cx + i},${cy + j}`) ?? []) if (!out.includes(t)) out.push(t);
    return out;
  }
  /** The thing under a point. What the point is on comes first: a tree by its trunk (within TRUNK_PICK_M), a walk path
   *  within PATH_PICK_M of its line (under a crown too), a tree by its crown (the nearest trunk), the smallest area
   *  holding it, a road by its strip. Only then a thing whose edge is merely within `toleranceM` (the nearest edge): a
   *  crown that only reaches the tolerance never takes a press on a path (zoomed out, 8 px is metres wide). Null over
   *  open ground. `keep` leaves some out (the trees, while the Trees layer is off). */
  at(x: number, y: number, toleranceM = 0, keep: (t: Thing) => boolean = () => true): Thing | null {
    let best: Thing | null = null, bd = Infinity;
    for (const t of this.around(x, y)) {
      if (!keep(t)) continue;
      const line = t.path ? distanceToPolyline(x, y, t.path) : Infinity, trunk = Math.hypot(x - t.x, y - t.y), edge = distanceToThing(t, x, y);
      let key: number;
      if (t.kind === "tree" && trunk <= TRUNK_PICK_M) key = trunk;
      else if (t.kind === "path" && line <= Math.max(PATH_PICK_M, t.radiusM)) key = 1e6 + line;
      else if (edge > 0) key = edge <= toleranceM ? 5e6 + edge : Infinity;
      else key = t.kind === "tree" ? 2e6 + trunk : t.kind === "road" ? 4e6 + line : t.path ? 1e6 + line : 3e6 + t.radiusM;
      if (key < bd) { bd = key; best = t; }
    }
    return best;
  }
  /** The thing whose centre is within `maxM` of a point (an instance's position names its tree). */
  nearest(x: number, y: number, maxM: number): Thing | null {
    let best: Thing | null = null, bd = maxM;
    for (const t of this.around(x, y)) { const d = Math.hypot(x - t.x, y - t.y); if (d <= bd) { bd = d; best = t; } }
    return best;
  }
}

const playAreasSchema = z.object({ areas: z.array(z.object({ kind: z.string(), rings: z.array(z.array(z.tuple([z.number(), z.number()]))) })) });
const streetsSchema = z.object({ ways: z.array(z.object({ id: z.number(), kind: z.string(), name: z.string().nullable().optional(), footway: z.string().nullable().optional(),
  lanes: z.number().nullable().optional(), bridge: z.boolean().nullable().optional(), pts: z.array(z.tuple([z.number(), z.number()])) })) });

/** How long the load took and what it found (the feasibility numbers). */
export interface ThereStats { ms: number; fetchMs: number; trees: number; census: number; areas: number; paths: number; roads: number; bytes: number }

/** Load the things on the board: the scanned trees (trees-web.json, as 55-raise-the-structures raises them) and the
 *  census trees beyond the scan's box (site.json), the play areas (play-areas.json), the walk paths and the roads
 *  (streets.json). A
 *  file that is missing leaves its things out. */
export async function loadWhatIsThere(ground: Ground, park: Promise<Thing[]> = Promise.resolve([])): Promise<{ there: WhatIsThere; stats: ThereStats }> {
  const t0 = performance.now();
  const on = (x: number, y: number) => ground.region.contains(x, y);
  const h = (x: number, y: number) => ground.surfaceHeightAt(x, y);
  let bytes = 0;
  const [table, site, areas, streets, summary] = await Promise.all([
    fetchOptionalJson(SCAN_DATA_URL + "trees-web.json", treesTableSchema),
    fetchOptionalJson(groundViewUrl("site.json"), siteSchema),
    fetchOptionalJson(SCAN_DATA_URL + "play-areas.json", playAreasSchema),
    fetchOptionalJson(groundViewUrl("streets.json"), streetsSchema),
    fetchOptionalJson(SCAN_DATA_URL + "scan.json", scanSummarySchema),
  ]);
  const fetched = performance.now();
  const parkThings = await park;
  const things: Thing[] = [...parkThings];
  const hasFacilities = parkThings.some((t) => t.kind === "court");
  let scanned = 0;
  if (table) {
    const raw = await fetchBinary(SCAN_DATA_URL + table.file);
    bytes += raw.byteLength;
    for (const row of treesFromTable(table, new Int16Array(raw))) {
      if (!on(row[0], row[1])) continue;
      const f = treeForm(row, h);
      things.push(treeThing(row[0], row[1], f.crownR, f.topZ - f.baseZ, row[6]));
      scanned++;
    }
  }
  let census = 0;
  if (site) {
    const box = summary?.box && scanned ? [...ground.grids.toLocal(summary.box.south, summary.box.west).slice(0, 2), ...ground.grids.toLocal(summary.box.north, summary.box.east).slice(0, 2)] as number[] : null;
    const inBox = (x: number, y: number) => !!box && x >= box[0]! && x <= box[2]! && y >= box[1]! && y <= box[3]!;
    for (const [x, y, dbh] of site.trees) {
      if (inBox(x, y) || !on(x, y)) continue;
      const { heightM, crownM } = treeSize(dbh);
      things.push(treeThing(x, y, crownM, heightM, null));
      census++;
    }
  }
  let nAreas = 0;
  for (const a of areas?.areas ?? []) {
    const ring = a.rings[0];
    if (!ring || ring.length < 3) continue;
    // a park area's own list of facilities (66) replaces OpenStreetMap's tennis, basketball and pitch polygons: it is the same sightings, cross-checked
    if (hasFacilities && (a.kind === "tennis" || a.kind === "basketball" || a.kind === "pitch")) continue;
    const t = areaThing(a.kind, ring);
    if (!on(t.x, t.y)) continue;
    things.push(t); nAreas++;
  }
  let nPaths = 0, nRoads = 0;
  for (const w of streets?.ways ?? []) {
    if (w.pts.length < 2) continue;
    if (isRoadWay(w)) {
      // each piece of a long way on the board by its own middle
      for (const t of roadThings(w)) if (on(t.x, t.y)) { things.push(t); nRoads++; }
      continue;
    }
    if (!PATH_KINDS.has(w.kind) || w.footway === "sidewalk" || w.footway === "crossing") continue;
    const t = pathThing(w.id, w.pts, w.name ?? null);
    if (!on(t.x, t.y)) continue;
    things.push(t); nPaths++;
  }
  const there = new WhatIsThere(things);
  return { there, stats: { ms: Math.round(performance.now() - t0), fetchMs: Math.round(fetched - t0), trees: scanned, census, areas: nAreas, paths: nPaths, roads: nRoads, bytes } };
}

// ── picking what stands in front of the pointer: a tree, a bridge's deck ──
const ray = new Raycaster(), ndc = new Vector2(), m4 = new Matrix4(), pos = new Vector3();
/** Within this of a bridge road's strip, a press on its deck takes it (m): the scanned deck runs wider than the strip. */
export const DECK_PICK_M = 4;
/** What a ray through a client pixel meets first and how far: a tree among the trees' instanced meshes (its instance's
 *  matrix names it), or a bridge's deck (20's bridges layer: the road on a bridge there, `bridge` true; the ground
 *  terrain the pointer picks lies under the deck, metres off along the ray). Null when the ray meets neither, or a
 *  deck with no bridge road there, or an instance that is no tree the index knows. */
export function pickStanding(ground: Ground, there: WhatIsThere, clientX: number, clientY: number, treesShown = true): { thing: Thing; distance: number } | null {
  // a layer that is off (Layers: Trees, Bridges) is not there to the pointer at all
  const structures = ground.scene.getObjectByName("structures");
  if (!structures?.visible) return null;
  const trees = treesShown ? structures.getObjectByName("trees") : undefined, bridges = structures.getObjectByName("bridges");
  const meshes: Object3D[] = [], decks = new Set<Object3D>();
  if (trees?.visible) trees.traverseVisible((o) => { if ((o as Mesh).isMesh) meshes.push(o); });
  if (bridges?.visible) bridges.traverseVisible((o) => { if ((o as Mesh).isMesh) { meshes.push(o); decks.add(o); } });
  const parkBuildings = structures.getObjectByName("buildings")?.visible === false ? [] : there.things.filter((t) => t.kind === "building" && t.ring);
  if (!meshes.length && !parkBuildings.length) return null;
  const r = ground.canvas.getBoundingClientRect();
  ndc.set(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, ground.camera);
  // a park building stands in front of the ground behind it: the ray against its footprint's box (ten or so of them, so no mesh is cast against)
  const building = parkBuildings.length ? buildingInFront(ground, parkBuildings) : null;
  let found: { thing: Thing; distance: number } | null = null;
  for (const hit of ray.intersectObjects(meshes, false)) {
    if (decks.has(hit.object)) {
      // the deck hides what is behind it: the road on the bridge there, else the ground decides as before
      const thing = there.at(hit.point.x, -hit.point.z, DECK_PICK_M, (t) => !!t.bridge);
      // a park building in front of the deck still takes the pointer; one behind it does not (the deck hides it, as it hides the ground)
      return building && building.distance < hit.distance ? building : thing ? { thing, distance: hit.distance } : null;
    }
    if (!(hit.object instanceof InstancedMesh) || hit.instanceId === undefined) continue;
    hit.object.getMatrixAt(hit.instanceId, m4);
    pos.setFromMatrixPosition(m4);
    const thing = there.nearest(pos.x, -pos.z, 1.0);
    if (thing?.kind === "tree") { found = { thing, distance: hit.distance }; break; }
  }
  return building && (!found || building.distance < found.distance) ? building : found;
}

const box3 = new Box3(), hitAt = new Vector3();
/** The park building the current ray meets first (its footprint's bounding box from the ground to its roof, at least 3 m
 *  tall), with how far along the ray; null when it meets none. The ray is the one `pickStanding` set. */
function buildingInFront(ground: Ground, buildings: readonly Thing[]): { thing: Thing; distance: number } | null {
  let best: { thing: Thing; distance: number } | null = null;
  for (const t of buildings) {
    const xs = t.ring!.map((p) => p[0]), ys = t.ring!.map((p) => p[1]);
    const z0 = ground.surfaceHeightAt(t.x, t.y);
    box3.min.set(Math.min(...xs), z0, -Math.max(...ys));
    box3.max.set(Math.max(...xs), z0 + Math.max(3, t.heightM ?? 0), -Math.min(...ys));
    if (ray.ray.intersectBox(box3, hitAt)) {
      const d = ray.ray.origin.distanceTo(hitAt);
      if (!best || d < best.distance) best = { thing: t, distance: d };
    }
  }
  return best;
}

/** The thing already there a pointer takes, from what is under it: no thing over a drawing (a crown in front never
 *  takes the pointer from it), else a bridge's road whose deck stands in front of the ground (`standing`, by the ray;
 *  `groundM` how far the ground is), else a tree standing in front of the ground unless the ground behind it is on a
 *  walk path's line (the crowns are drawn at half opacity, so the path shows through: a press on it means the path),
 *  else, inside the drawable area, the thing on the ground there. With the Trees layer off no tree at all, by its
 *  crown or its footprint: hidden things are not there to the pointer. */
export function thingUnderPointer(o: { there: WhatIsThere; standing: { thing: Thing; distance: number } | null; groundM: number; drawingUnder: boolean;
  treesShown: boolean; x: number; y: number; toleranceM: number; inRegion: boolean }): Thing | null {
  if (o.drawingUnder) return null;
  const s = o.standing, standing = s && (s.thing.kind === "tree" ? o.treesShown : s.thing.kind === "building" || !!s.thing.bridge) ? s : null;
  if (standing && standing.distance < o.groundM - 0.5) {
    if (standing.thing.kind !== "tree") return standing.thing;
    const ground = o.inRegion ? o.there.at(o.x, o.y, 0) : null;
    return ground?.kind === "path" ? ground : standing.thing;
  }
  return o.inRegion ? o.there.at(o.x, o.y, o.toleranceM, o.treesShown ? undefined : (t) => t.kind !== "tree") : null;
}

// ── the proposals a thing makes ───────────────────────────────────────────
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** A thing as a change proposal carries it. */
export function existingOf(t: Thing): Existing {
  return { kind: t.kind, id: t.id, footprint: { x: t.x, y: t.y, radiusM: t.radiusM, ...(t.ring ? { ring: t.ring } : {}), ...(t.path ? { path: t.path } : {}) } };
}
/** What a removal of a thing is called: a road's is its closing to cars ("Close it to cars" for a parkway or a ramp). */
export function removalLabel(t: Pick<Thing, "kind" | "label">): string {
  return t.kind !== "road" ? `Remove ${t.label}` : t.label === "road" ? "Close the road to cars" : "Close it to cars";
}
/** Propose to take a thing out: a `remove-<kind>` drawing on the thing's own footprint (a walk path or a road as the
 *  line it is), carrying the thing; `z` is the surface height at a point (or one height). */
export function removalOf(t: Thing, authorId: string, z: number | ((x: number, y: number) => number), createdAt = Date.now()): Submission {
  const zAt = typeof z === "number" ? () => z : z;
  const typeId = `remove-${t.kind}`;
  const base = { id: newId(), typeId, color: typeColor(typeId), authorId, votes: [], createdAt, note: null, label: removalLabel(t), existing: existingOf(t) };
  if (t.path) {
    const coords = t.path.map(([x, y]): XYZ => [x, y, zAt(x, y)]);
    return { ...base, kind: "line", widthM: 2 * t.radiusM, coords, waypoints: [coords[0]!, coords[coords.length - 1]!] };
  }
  return { ...base, kind: "point", widthM: 2 * t.radiusM, shape: "circle", coords: [[t.x, t.y, zAt(t.x, t.y)]] };
}
/** A drawing made where the thing would go, as the move of that thing: its type, name, the thing, and where it stands today. */
export function asMove(sub: Submission, t: Thing, fromZ: number): Submission {
  const typeId = `move-${t.kind}`;
  return { ...sub, typeId, color: typeColor(typeId), label: `Move ${t.label}`, existing: existingOf(t), from: [t.x, t.y, fromZ] };
}
/** Propose to move a thing to `to`: a `move-<kind>` drawing of the thing's size there (a walk path is moved by drawing
 *  its new line instead: `asMove` on the drawn line). */
export function moveOf(t: Thing, to: XYZ, fromZ: number, authorId: string, createdAt = Date.now()): Submission {
  const sub: Submission = { id: newId(), kind: "point", typeId: `move-${t.kind}`, widthM: 2 * t.radiusM, shape: "circle", color: "#000000", rotationDeg: 0, coords: [to], authorId, votes: [], createdAt, note: null };
  return asMove(sub, t, fromZ);
}
/** How a removal's votes read: a + on it is against keeping the thing, a − is for keeping it. */
export function keepTally(s: Pick<Submission, "votes">): { againstKeeping: number; forKeeping: number } {
  return { againstKeeping: s.votes.filter((v) => v.dir === 1).length, forKeeping: s.votes.filter((v) => v.dir === -1).length };
}
/** The look of an existing thing's outline: dashed, grey under white, never a proposal colour. */
export const HERE_TODAY = { dark: "rgba(40,44,48,0.9)", light: "rgba(255,255,255,0.95)", hatch: "rgba(70,74,78,0.55)" };

// ── how a thing reads: its name and its tag (the here-today card itself is 60's) ──
/** A thing's name on its card: "Tree", "Tennis court", "Road · Riverside Drive" (a road or a path by its street name
 *  when OpenStreetMap has one), and which piece a segment is: "Parkway · Henry Hudson Parkway · 2 of 7". */
export function thingName(t: Pick<Thing, "label" | "name" | "part">, opts: { part?: boolean } = {}): string {
  return (t.name ? `${cap(t.label)} · ${t.name}` : cap(t.label)) + (t.part && opts.part !== false ? ` · ${t.part.k + 1} of ${t.part.of}` : "");
}
/** A segment's caption on its card, under its name (which the rail may cut short): "Piece 2 of 7 · 200 m"; null for a
 *  thing that is whole. */
export function pieceOf(t: Pick<Thing, "part" | "path">): string | null {
  if (!t.part) return null;
  const p = t.path ?? [], m = p.slice(1).reduce((s, q, i) => s + Math.hypot(q[0] - p[i]![0], q[1] - p[i]![1]), 0);
  return `Piece ${t.part.k + 1} of ${t.part.of} · ${Math.round(m)} m`;
}
/** The tag over a hovered or selected thing: "Here today · road", and, while more people are for removing it than for
 *  keeping it, "· removal leads". */
export function tagText(t: Pick<Thing, "label">, removing: boolean): string { return `Here today · ${t.label}${removing ? " · removal leads" : ""}`; }

// ── the few objects of this step: a move's faint copy, the move's ghost, the "Here today" tag, existing courts ──
/** The court kind (15-model-each-proposal's `CourtKind`) an existing court of play-areas.json is drawn as. */
export function courtKindOf(t: Thing): CourtKind { return t.sport ? courtKindOfSport(t.sport, t.surface) : t.label.startsWith("clay") ? "clay" : t.label.startsWith("tennis") ? "tennis" : t.label.startsWith("basketball") ? "basketball" : "pitch"; }
const GHOST = { opacity: 0.45, refused: "#dc343b" };
/** The look of an existing court whose removal is proposed: faded, so the hatch under it shows through. */
const REMOVED = { opacity: 0.55 };
/** Beyond this zoom distance (m) the existing courts' objects hide (the street tiles paint the courts at every zoom; the
 *  court object is some twenty meshes, and 78 courts stand on the board). */
export const COURTS_HIDDEN_M = 400;

export class ChangeObjects {
  readonly group = new Group();
  /** The existing courts' objects, shown only near enough (setZoom). */
  private readonly courtsGroup = new Group();
  /** A park area's facilities as flat colour on the ground, at every zoom (66): the court objects hide beyond COURTS_HIDDEN_M. */
  private readonly marksGroup = new Group();
  private readonly marks = new Map<string, Mesh>();
  private readonly built = new Map<string, { key: string; obj: Object3D }>();
  private ghostObj: { key: string; obj: Object3D } | null = null;
  private tag: CSS2DObject | null = null;
  /** The thing and words the tag shows now ("<id>|<removal leads>"), so an unchanged tag is not rebuilt. */
  private tagKey: string | null = null;
  /** The existing courts, each as the court object, by the thing's id, with whether it is drawn as proposed for removal. */
  private readonly courts = new Map<string, { thing: Thing; removed: boolean; obj: Object3D }>();
  private removed = new Set<string>();

  constructor(private readonly ground: Ground, private readonly kit: ModelKit) {
    this.group.name = "changes";
    this.courtsGroup.name = "existing-courts";
    this.marksGroup.name = "existing-facility-marks";
    this.group.add(this.courtsGroup, this.marksGroup);
    ground.scene.add(this.group);
  }
  /** Show the existing courts' objects only when the camera is nearer than COURTS_HIDDEN_M; true when that changed. */
  setZoom(distanceM: number): boolean {
    const show = distanceM < COURTS_HIDDEN_M;
    if (this.courtsGroup.visible === show) return false;
    this.courtsGroup.visible = show;
    return true;
  }
  /** A faint copy of a thing of a kind: a tree as the tree model of its crown, a court as the court pad of its ring (turned
   *  as the thing stands), nothing for the rest (the painter's footprint says where it goes). */
  private copyOf(s: { kind: ExistingKind; widthM: number; existing?: Existing; thing?: Thing }, ok = true): Object3D | null {
    let obj: Object3D;
    if (s.kind === "tree") obj = pointObject(this.kit, "add-tree", s.widthM, "circle");
    else if (s.kind === "court" && (s.thing?.ring ?? s.existing?.footprint.ring)) {
      const ring = (s.thing?.ring ?? s.existing!.footprint.ring)!;
      const label = s.thing?.label ?? "", kind: CourtKind = s.thing ? courtKindOf(s.thing) : this.courtKindFor(s.existing!.id);
      // the pad at the origin: the caller puts it where the copy goes (the ring says only its shape and turn)
      const c = s.existing?.footprint ?? s.thing!;
      obj = courtObject(kind, ring.map(([x, y]) => [x - c.x, y - c.y] as [number, number]), this.kit);
    } else return null;
    restyle(obj, ok ? { opacity: GHOST.opacity } : { opacity: GHOST.opacity, tint: GHOST.refused });
    return obj;
  }
  /** An existing court's kind by its id (its thing, when the index holds it; a pitch otherwise). */
  private courtKindFor(id: string): CourtKind { const t = this.courts.get(id)?.thing; return t ? courtKindOf(t) : "pitch"; }
  /** Bring the faint copies in step with the change proposals shown: a move's copy at its new spot, and an existing court
   *  faded while its removal is proposed. */
  render(changes: readonly Submission[]): void {
    const removed = new Set(changes.filter((s) => s.existing && s.typeId.startsWith("remove-")).map((s) => s.existing!.id));
    if ([...removed].some((id) => !this.removed.has(id)) || [...this.removed].some((id) => !removed.has(id))) {
      this.removed = removed;
      for (const c of this.courts.values()) if (c.removed !== removed.has(c.thing.id)) this.placeCourt(c.thing, removed.has(c.thing.id));
      for (const [id, m] of this.marks) m.visible = !removed.has(id);
    }
    const shown = new Map(changes.filter((s) => s.kind === "point" && s.existing && s.typeId.startsWith("move-")).map((s) => [s.id, s]));
    for (const [id, b] of this.built) if (!shown.has(id)) { this.group.remove(b.obj); this.built.delete(id); }
    for (const s of shown.values()) {
      const [x, y] = s.coords[0]!;
      const key = `${s.existing!.kind}|${s.widthM}|${x}|${y}|${s.rotationDeg ?? 0}`;
      let b = this.built.get(s.id);
      if (b && b.key === key) continue;
      if (b) this.group.remove(b.obj);
      const obj = this.copyOf({ kind: s.existing!.kind, widthM: s.widthM, existing: s.existing });
      if (!obj) continue;
      obj.position.set(x, this.ground.surfaceHeightAt(x, y), -y);
      obj.rotation.y = -((s.rotationDeg ?? 0) * Math.PI) / 180;
      b = { key, obj };
      this.built.set(s.id, b);
      this.group.add(obj);
    }
    this.ground.requestRender();
  }
  /** The thing being moved, under the cursor (translucent; red where it may not go), or none. */
  setGhost(g: { thing: Thing; x: number; y: number; ok: boolean } | null): void {
    const key = g ? `${g.thing.id}|${g.ok}` : null;
    if (this.ghostObj && this.ghostObj.key !== key) { this.group.remove(this.ghostObj.obj); this.ghostObj = null; }
    if (!g) { this.ground.requestRender(); return; }
    if (!this.ghostObj) {
      const obj = this.copyOf({ kind: g.thing.kind, widthM: 2 * g.thing.radiusM, thing: g.thing }, g.ok);
      if (!obj) return;
      this.ghostObj = { key: key!, obj };
      this.group.add(obj);
    }
    this.ghostObj.obj.position.set(g.x, this.ground.surfaceHeightAt(g.x, g.y) + 0.3, -g.y);
    this.ground.requestRender();
  }
  /** The "Here today" tag over a hovered or selected thing (saying so while its removal leads), or none. */
  setTag(t: Thing | null, removing = false): void {
    const key = t ? `${t.id}|${removing}` : null;
    if (key === this.tagKey) return;
    this.tagKey = key;
    if (this.tag) { this.ground.scene.remove(this.tag); this.tag.element.remove(); this.tag = null; }
    if (t) {
      const el = document.createElement("div");
      el.className = "object-label here-today";
      el.textContent = tagText(t, removing);
      el.setAttribute("aria-hidden", "true");
      this.tag = new CSS2DObject(el);
      const top = t.kind === "tree" ? (t.heightM ?? 6) + 1 : 2.5;
      this.tag.position.set(t.x, this.ground.surfaceHeightAt(t.x, t.y) + top, -t.y);
      this.ground.scene.add(this.tag);
    }
    this.ground.requestRender();
  }
  /** Stand the existing courts as the court object the court proposal types stand as (same pad, lines, net or hoops),
   *  so an existing court and a proposed one look alike apart from the "Here today" affordance. */
  setThings(there: WhatIsThere): void {
    for (const c of this.courts.values()) this.courtsGroup.remove(c.obj);
    this.courts.clear();
    for (const t of there.things) if (t.kind === "court" && t.ring) this.placeCourt(t, this.removed.has(t.id));
    this.markTheFacilities(there);
    this.ground.requestRender();
  }
  /** Each facility of a park area (a thing with a sport) as its surface colour laid flat on the ring, so every court, field and
   *  track shows from above and from the street whatever the street tiles painted; the court object stands on it up close. */
  private markTheFacilities(there: WhatIsThere): void {
    for (const m of this.marks.values()) { this.marksGroup.remove(m); m.geometry.dispose(); (m.material as Material).dispose(); }
    this.marks.clear();
    for (const t of there.things) {
      if (t.kind !== "court" || !t.sport || !t.ring) continue;
      const shape = new Shape(t.ring.map(([x, y]) => new Vector2(x, y)));
      // its own material: the shared ones of `matte` are cached by colour, and a depth bias set on one would move every pad of that colour
      // translucent, so the ground's own grain (the hex-tiled textures of 41-hide-the-tiling, which paint the street tiles' courts and lawns) shows through the colour
      // clay covers the hard courts' blue the ground layer has under it, so it is nearly opaque
      const mat = new MeshLambertMaterial({ color: COURTS[courtKindOf(t)].surface, transparent: true, opacity: courtKindOf(t) === "clay" ? 0.92 : 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      const mesh = new Mesh(new ShapeGeometry(shape), mat);
      mesh.rotation.x = -Math.PI / 2; // the ring is (x east, y north); the scene has north at −z
      const z = t.ring.reduce((m, [x, y]) => m + this.ground.surfaceHeightAt(x, y), 0) / t.ring.length;
      mesh.position.y = z + 0.04;
      mesh.visible = !this.removed.has(t.id); // a facility whose removal is proposed shows as the faded court object over its hatch, not as flat colour
      this.ground.shadeByTier(mesh);
      this.marks.set(t.id, mesh);
      this.marksGroup.add(mesh);
    }
  }
  private placeCourt(t: Thing, removed: boolean): void {
    const had = this.courts.get(t.id);
    if (had) this.courtsGroup.remove(had.obj);
    const obj = courtObject(courtKindOf(t), t.ring!, this.kit);
    obj.position.y = this.ground.surfaceHeightAt(obj.position.x, -obj.position.z) + 0.02;
    if (removed) restyle(obj, REMOVED); else this.ground.shadeByTier(obj);
    this.courtsGroup.add(obj);
    this.courts.set(t.id, { thing: t, removed, obj });
  }
  /** How many objects this step holds (the feasibility numbers). */
  get counts(): { courts: number; copies: number } { return { courts: this.courts.size, copies: this.built.size }; }
}
