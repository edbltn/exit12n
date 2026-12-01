// What stands on the bare-earth ground, from step 15's scan where it has measured it:
// trees from the 2021 LiDAR canopy, buildings from the city's LOD2 model, bridge decks
// and elevated stations from the planimetrics, piers and seawalls. Where the scan has
// nothing (beyond its box, buildings newer than the LOD2 model, bridges it did not
// map) today's heuristics fill in: census trees sized by trunk diameter, footprints
// extruded to their roof heights, decks along OpenStreetMap's bridge ways. Each kind is
// a layer the app toggles; the site's labels go in the scene. Nothing off the board (outside
// the neighbourhood) is raised. This file loads the data (compact web formats first) and
// assembles the layers 56 to 60 raise.
import { Group, InstancedMesh, type Material, type Mesh, type Vector3 } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import type { App, LayerName } from "./05-keep-the-app-state";
import { LocalMetres } from "./10-measure-in-metres";
import { EXIT12N_PROFILE } from "./12-know-the-area";
import {
  GROUND_DATA_URL, SCAN_DATA_URL, buildingsIndexSchema, buildingsWebSchema, decksFileSchema, fetchBinary, fetchOptionalJson, groundViewUrl, piersFileSchema,
  scanSummarySchema, siteSchema, treesFileSchema, treesTableSchema, type Deck, type Landmark, type Pier, type ShoreLine, type Site, type SiteFeature, type TreeRow, type XY,
} from "./15-read-the-data-files";
import { EXAGGERATION } from "./19-exaggerate-the-heights";
import type { GroundGrids } from "./20-load-the-ground";
import type { Overlay } from "./45-paint-the-overlay";
import { TREE_LOD, type PlacedTree, canopyOf, isConifer, modelledTrees, treeMeshes, treeVariant, treesFromTable, type TreeChunks, type TreeLevels } from "./56-raise-the-trees";
import { buildingsMesh, lod2FromWeb, type Lod2 } from "./57-raise-the-buildings";
import { bridgeWayTouchesBoard, deckMeshes, deckTouchesBoard } from "./58-raise-the-decks";
import { pierMesh } from "./59-raise-the-piers";
import { digitisedFeatures, outlineTheSite } from "./60-outline-the-site";

export type StructureLayer = "trees" | "buildings" | "bridges" | "piers" | "features";
export const RAISED: readonly StructureLayer[] = ["trees", "buildings", "bridges", "piers"];
/** By zoom distance (m): the tree models (chunk by chunk at the level their distance from the camera calls for, and
 *  the conifers' trunks and crowns) nearer than TREES_FULL_M, crowns alone out to TREES_HIDDEN_M, no trees beyond;
 *  the place labels go beyond LABELS_HIDDEN_M. */
export const TREES_FULL_M = 300, TREES_HIDDEN_M = 1200, LABELS_HIDDEN_M = 3000; // no trees at all beyond 1.2 km (Eric 2026-10-24)

export interface StructureStats {
  triangles: number;
  drawCalls: number;
  /** What each layer raised from the scan and what fell back to the heuristics. */
  raised: Record<string, number>;
  /** The modelled trees left out now (the first view's roadbed, 36), when any are. */
  treesLeftOut?: number;
}

export interface Structures {
  group: Group;
  site: Site;
  counts: Record<StructureLayer, number>;
  stats: StructureStats;
  /** Fetch the site and the scan again and rebuild every layer, disposing the old meshes. */
  reload(): Promise<void>;
  /** Show what the zoom distance and the camera call for (trees and their chunks' detail, labels); true when anything changed. */
  setZoom(distanceM: number, camera?: Vector3, treeLod?: typeof TREE_LOD): boolean;
  /** Leave out the modelled trees `drop` picks (kept across a rebuild), or put them all back (null); how many are out. */
  leaveOutTrees(drop: ((t: PlacedTree) => boolean) | null): number;
}

/** Riverside's five City Edit models and medium decimations, loaded in matching order (see BORROWED.md).
 *  Exit 12N instead loads only its two lowest-poly distinct designs below. */
const byName = (urls: Record<string, string>) => Object.keys(urls).sort().map((k) => urls[k]!);
const TREE_MODEL_URLS = {
  full: byName(import.meta.glob<string>("./models/trees/tree*_cityedit.glb", { eager: true, query: "?url", import: "default" })),
  medium: byName(import.meta.glob<string>("./models/trees/lod/tree*_cityedit-medium.glb", { eager: true, query: "?url", import: "default" })),
};
// Two distinct lowest-triangle City Edit designs (92 and 240 triangles). Riverside retains its original models.
const EXIT12N_LOW_TREES = byName(import.meta.glob<string>(["./models/trees/lod/tree1_cityedit-low.glb", "./models/trees/lod/tree2_cityedit-low.glb"], { eager: true, query: "?url", import: "default" }));
let treeModels: Promise<TreeLevels> | null = null;
function loadTreeVariants(): Promise<TreeLevels> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const load = (urls: string[]) => Promise.all(urls.map((url) => loader.loadAsync(url).then((g) => treeVariant(g.scene))));
  if (EXIT12N_PROFILE) return (treeModels ??= load(EXIT12N_LOW_TREES).then((full) => ({ full, medium: full })));
  return (treeModels ??= Promise.all([load(TREE_MODEL_URLS.full), load(TREE_MODEL_URLS.medium)]).then(([full, medium]) => ({ full, medium })));
}

/** Start loading the tree models now (once), so they come with the ground's data instead of after it. */
export function startTheTreeModels(): void { loadTreeVariants().catch(() => {}); }

export interface ScanData { box: { south: number; north: number; west: number; east: number } | null; trees: TreeRow[]; lod2: Lod2 | null; decks: Deck[]; piers: Pier[]; lines: ShoreLine[] }

/** The crowns: the binary table when step 15 wrote it, else the readable trees.json. */
async function loadTrees(): Promise<TreeRow[]> {
  const table = await fetchOptionalJson(SCAN_DATA_URL + "trees-web.json", treesTableSchema);
  if (table) return treesFromTable(table, new Int16Array(await fetchBinary(SCAN_DATA_URL + table.file)));
  return (await fetchOptionalJson(SCAN_DATA_URL + "trees.json", treesFileSchema))?.trees ?? [];
}

/** The LOD2 model: the quantised int16 buffer when step 15 wrote it, else the float32 one. */
async function loadLod2(): Promise<Lod2 | null> {
  const web = await fetchOptionalJson(SCAN_DATA_URL + "buildings-web.json", buildingsWebSchema);
  if (web) return lod2FromWeb(web, new Int16Array(await fetchBinary(SCAN_DATA_URL + web.file)));
  const index = await fetchOptionalJson(SCAN_DATA_URL + "buildings.json", buildingsIndexSchema);
  if (!index) return null;
  const xyz = new Float32Array(await fetchBinary(SCAN_DATA_URL + "buildings.f32"));
  if (xyz.length !== index.vertexCount * 3) throw new Error(`buildings.f32 holds ${xyz.length / 3} vertices, buildings.json says ${index.vertexCount}`);
  return { xyz, spans: index.buildings };
}

/** Step 15's outputs; any of them may be missing (no scan yet), and then the heuristics stand in. */
async function loadScan(): Promise<ScanData> {
  const [summary, trees, lod2, decks, piers] = await Promise.all([
    fetchOptionalJson(SCAN_DATA_URL + "scan.json", scanSummarySchema), loadTrees(), loadLod2(),
    fetchOptionalJson(SCAN_DATA_URL + "decks.json", decksFileSchema), fetchOptionalJson(SCAN_DATA_URL + "piers.json", piersFileSchema),
  ]);
  return { box: summary?.box ?? null, trees, lod2, decks: decks?.decks ?? [], piers: piers?.piers ?? [], lines: piers?.lines ?? [] };
}

/** What the scan measured in absolute heights, moved up by what the exaggeration (19) moved its ground: `lift` is that
 *  at a local point. A tree's foot and a deck's or a pier's every vertex by their own ground's; a building as a whole by
 *  the least under its vertices, so no corner floats over a stretched slope (the uphill side goes a little further into
 *  the ground) and it keeps its true height. In place. */
export function liftTheScan(scan: ScanData, lift: (x: number, y: number) => number): void {
  for (const t of scan.trees) if (t[2] !== null) t[2] += lift(t[0], t[1]);
  if (scan.lod2) {
    const { xyz } = scan.lod2;
    for (const s of scan.lod2.spans) {
      let least = Infinity;
      for (let i = s.offset; i < s.offset + s.count; i++) least = Math.min(least, lift(xyz[3 * i]!, xyz[3 * i + 1]!));
      if (!Number.isFinite(least)) continue;
      for (let i = s.offset; i < s.offset + s.count; i++) xyz[3 * i + 2]! += least;
    }
  }
  for (const d of scan.decks) d.z = d.z.map((z, i) => { const p = d.ring[Math.min(i, d.ring.length - 1)]; return p ? z + lift(p[0], p[1]) : z; });
  for (const p of scan.piers) { const [x, y] = mid(p.ring); p.z += lift(x, y); }
}
const mid = (pts: readonly (readonly number[])[]): [number, number] => {
  let x = 0, y = 0;
  for (const p of pts) { x += p[0]!; y += p[1]!; }
  return [x / Math.max(1, pts.length), y / Math.max(1, pts.length)];
};

/** The middle of an LOD2 building's vertices (local x, y), the test of whether it stands on the board. */
function spanMiddle(xyz: Float32Array, s: { offset: number; count: number }): [number, number] {
  let x = 0, y = 0;
  for (let i = s.offset; i < s.offset + s.count; i++) { x += xyz[3 * i]!; y += xyz[3 * i + 1]!; }
  return [x / Math.max(1, s.count), y / Math.max(1, s.count)];
}

/** The LOD2 model with only the buildings `keep` holds, their vertices packed into a buffer of their own. */
function keepBuildings(lod2: Lod2, keep: (s: Lod2["spans"][number]) => boolean): Lod2 {
  const spans = lod2.spans.filter(keep);
  const xyz = new Float32Array(3 * spans.reduce((n, s) => n + s.count, 0));
  let at = 0;
  const packed = spans.map((s) => {
    xyz.set(lod2.xyz.subarray(3 * s.offset, 3 * (s.offset + s.count)), 3 * at);
    const moved = { ...s, offset: at };
    at += s.count;
    return moved;
  });
  return { xyz, spans: packed };
}

function emptySite(origin: Site["origin"]): Site {
  return { origin, easementBufferM: 0, ramp: [], rampSource: "", trees: [], buildings: [], bridges: [], features: [], sources: {} };
}

function disposeAll(g: Group): void {
  for (const child of [...g.children]) {
    child.traverse((o) => {
      const m = o as Mesh;
      if (m.geometry) m.geometry.dispose();
      if (m.material) for (const mat of ([] as Material[]).concat(m.material)) mat.dispose();
      if (o instanceof InstancedMesh) o.dispose();
    });
    g.remove(child); // a CSS2DObject takes its element out of the page when removed
  }
}

/** What the group draws as it is shown now (hidden levels of detail and layers count for nothing). */
function countTriangles(group: Group): { triangles: number; drawCalls: number } {
  let triangles = 0, drawCalls = 0;
  group.traverseVisible((o) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    const tris = (m.geometry.index ? m.geometry.index.count : m.geometry.getAttribute("position").count) / 3;
    triangles += tris * (o instanceof InstancedMesh ? o.count : 1);
    drawCalls++;
  });
  return { triangles, drawCalls };
}

/** Raise every layer and keep each one's visibility in step with the app's layer toggles
 *  (the raised layers hide while Google's tiles show); `onBuilt` hears of every (re)build. */
export async function raiseStructures(app: App, grids: GroundGrids, overlay: Overlay, landmarks: Landmark[] = [], onBuilt: () => void = () => {},
  onBoard: (x: number, y: number) => boolean = () => true, boardOutlines?: readonly XY[][]): Promise<Structures> {
  const group = new Group();
  group.name = "structures";
  const layers: Record<StructureLayer, Group> = { trees: new Group(), buildings: new Group(), bridges: new Group(), piers: new Group(), features: new Group() };
  for (const [k, g] of Object.entries(layers)) { g.name = k; group.add(g); }
  const h = (x: number, y: number) => grids.heightAtLocal(x, y);
  const out: Structures = {
    group, site: emptySite(grids.inner.meta.origin),
    counts: { trees: 0, buildings: 0, bridges: 0, piers: 0, features: 0 },
    stats: { triangles: 0, drawCalls: 0, raised: {} },
    reload: build,
    setZoom,
    leaveOutTrees(drop) { leftOut = drop; return chunks?.leaveOut(drop) ?? 0; },
  };
  /** What leaveOutTrees asked for, applied again to every rebuild's trees. */
  let leftOut: ((t: PlacedTree) => boolean) | null = null;
  // what the zoom shows: 2 = trunks and crowns, 1 = crowns, 0 = none; and the labels
  let shown = { trees: -1, labels: true }, zoomM = 0;
  let chunks: TreeChunks | null = null;
  function applyZoom(force: boolean): boolean {
    const trees = zoomM < TREES_FULL_M ? 2 : zoomM < TREES_HIDDEN_M ? 1 : 0, labels = zoomM < LABELS_HIDDEN_M;
    if (!force && trees === shown.trees && labels === shown.labels) return false;
    shown = { trees, labels };
    // Riverside changes from models to crowns; Exit 12N keeps its two low-poly models at all visible distances.
    // If model loading failed, fall back to the simple trunks and crowns.
    const models = layers.trees.getObjectByName("near");
    for (const m of layers.trees.children) {
      if (m.name === "near") m.visible = EXIT12N_PROFILE ? trees > 0 : trees === 2;
      else if (m.name === "trunks") m.visible = trees === 2 && !models;
      else m.visible = EXIT12N_PROFILE ? trees > 0 && !models : trees === 1 || (trees === 2 && !models);
    }
    for (const l of layers.features.children) l.visible = labels;
    return true;
  }
  function setZoom(distanceM: number, camera?: Vector3, treeLod = TREE_LOD): boolean {
    zoomM = distanceM;
    const changed = (shown.trees === 2 || zoomM < TREES_FULL_M) && !!camera && !!chunks?.update(camera, treeLod);
    if (!applyZoom(false) && !changed) return false;
    Object.assign(out.stats, countTriangles(group)); // what draws now, with the chunks at their levels
    return true;
  }
  const show = () => {
    for (const l of RAISED) layers[l].visible = app.state.layers[l];
    layers.features.visible = app.state.layers.features;
  };
  app.on("layer", ({ layer }: { layer: LayerName }) => { if (layer in layers) { show(); Object.assign(out.stats, countTriangles(group)); } });

  async function build(): Promise<void> {
    const [site, scan] = await Promise.all([
      fetchOptionalJson(groundViewUrl("site.json"), siteSchema).then((s) => s ?? emptySite(grids.inner.meta.origin)),
      loadScan(),
    ]);
    if (EXAGGERATION.k !== 1) liftTheScan(scan, (x, y) => EXAGGERATION.liftOnShown(h(x, y)));
    const local = new LocalMetres(site.origin);
    const digitised: SiteFeature[] = await digitisedFeatures(local);
    for (const g of Object.values(layers)) disposeAll(g);
    // The scan's box in local metres: beyond it only the heuristics have anything.
    const box = scan.box ? [...local.toLocal(scan.box.south, scan.box.west).slice(0, 2), ...local.toLocal(scan.box.north, scan.box.east).slice(0, 2)] as [number, number, number, number] : null;
    const inBox = (x: number, y: number) => !!box && x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3];

    // only what stands on the board: each thing by its middle
    const mid = (pts: readonly (readonly number[])[]) => pts.reduce((a, p) => [a[0]! + p[0]! / pts.length, a[1]! + p[1]! / pts.length], [0, 0]);
    const on = (pts: readonly (readonly number[])[]) => { const [x, y] = mid(pts); return onBoard(x!, y!); };
    const trees = scan.trees.filter((t) => onBoard(t[0], t[1]));
    const census = site.trees.filter(([x, y]) => !(scan.trees.length && inBox(x, y)) && onBoard(x, y));
    const lod2 = scan.lod2 && keepBuildings(scan.lod2, (sp) => onBoard(...spanMiddle(scan.lod2!.xyz, sp)));
    const decksOn = scan.decks.filter((d) => boardOutlines ? deckTouchesBoard(d.ring, boardOutlines) : on(d.ring)), piersOn = scan.piers.filter((p) => on(p.ring));
    const levels = await loadTreeVariants().catch((e: unknown) => { app.report(e, "The tree models"); return null; });
    // the far crowns in the models' canopy green, so the switch at TREES_FULL_M changes the detail, not the colour
    const canopy = levels?.full.length ? canopyOf(levels.full) : undefined;
    if (!EXIT12N_PROFILE || !levels?.full.length) layers.trees.add(...treeMeshes(trees, census, h, canopy));
    chunks = null;
    if (levels?.full.length) {
      const near = new Group();
      near.name = "near";
      const conifers = !EXIT12N_PROFILE ? treeMeshes(trees.filter((t) => isConifer(t[6])), [], h) : [];
      for (const m of conifers) m.name = `conifer-${m.name}`;
      chunks = modelledTrees(trees, census, h, levels, 150, canopy, { allModels: EXIT12N_PROFILE });
      if (leftOut) chunks.leaveOut(leftOut);
      near.add(chunks, ...conifers);
      layers.trees.add(near);
    }
    const buildings = buildingsMesh(lod2, site.buildings.filter((b) => on(b.rings[0] ?? [])), h, inBox);
    if (buildings.mesh) layers.buildings.add(buildings.mesh);
    const decks = deckMeshes(decksOn, piersOn, site.bridges.filter((b) => boardOutlines ? bridgeWayTouchesBoard(b.pts, b.widthM, boardOutlines) : on(b.pts)), h);
    if (decks.meshes.length) layers.bridges.add(...decks.meshes);
    const piers = pierMesh(piersOn, h);
    if (piers.mesh) layers.piers.add(piers.mesh);
    const features = [...site.features, ...digitised];
    // the features layer is made only for a digitisation to stroke (none on Exit 12N: 14 MB of a phone's memory, empty)
    if (digitised.length || overlay.layers.has("features")) outlineTheSite(overlay.layer("features"), layers.features, features, landmarks, h, new Set(digitised));

    out.site = site;
    out.counts = {
      trees: trees.length + census.length, buildings: buildings.lod2 + buildings.extruded, bridges: decks.scanned + decks.osm,
      piers: piersOn.length, features: features.length,
    };
    out.stats = {
      ...countTriangles(group),
      raised: {
        treesScanned: trees.length, treesCensus: census.length, treesOffTheBoard: scan.trees.length - trees.length,
        buildingsLod2: buildings.lod2, buildingsExtruded: buildings.extruded, buildingsExtrudedInBox: buildings.extrudedInBox,
        decksScanned: decks.scanned, decksOsm: decks.osm, decksOsmDropped: decks.osmDropped, piers: piers.piers, seawalls: piers.seawalls,
      },
    };
    show();
    applyZoom(true);
    console.info("structures", out.stats);
    onBuilt();
  }

  await build();
  return out;
}
