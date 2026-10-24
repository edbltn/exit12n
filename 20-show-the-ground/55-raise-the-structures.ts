// What stands on the bare-earth ground, from step 15's scan where it has measured it:
// trees from the 2021 LiDAR canopy, buildings from the city's LOD2 model, bridge decks
// and elevated stations from the planimetrics, piers and seawalls. Where the scan has
// nothing (beyond its box, buildings newer than the LOD2 model, bridges it did not
// map) today's heuristics fill in: census trees sized by trunk diameter, footprints
// extruded to their roof heights, decks along OpenStreetMap's bridge ways. Each kind is
// a layer the app toggles; the site's outlines and labels go on the overlay. This file
// loads the data (compact web formats first) and assembles the layers 56 to 60 raise.
import { Group, InstancedMesh, type Material, type Mesh } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import type { App, LayerName } from "./05-keep-the-app-state";
import { LocalMetres } from "./10-measure-in-metres";
import {
  GROUND_DATA_URL, SCAN_DATA_URL, buildingsIndexSchema, buildingsWebSchema, decksFileSchema, fetchBinary, fetchOptionalJson, piersFileSchema,
  scanSummarySchema, siteSchema, treesFileSchema, treesTableSchema, type Deck, type Landmark, type Pier, type ShoreLine, type Site, type SiteFeature, type TreeRow,
} from "./15-read-the-data-files";
import type { GroundGrids } from "./20-load-the-ground";
import type { Overlay } from "./45-paint-the-overlay";
import { canopyOf, isConifer, modelledTrees, treeMeshes, treeVariant, treesFromTable, type TreeVariant } from "./56-raise-the-trees";
import { buildingsMesh, lod2FromWeb, type Lod2 } from "./57-raise-the-buildings";
import { deckMeshes } from "./58-raise-the-decks";
import { pierMesh } from "./59-raise-the-piers";
import { digitisedFeatures, outlineTheSite } from "./60-outline-the-site";

export type StructureLayer = "trees" | "buildings" | "bridges" | "piers" | "features";
export const RAISED: readonly StructureLayer[] = ["trees", "buildings", "bridges", "piers"];
/** By zoom distance (m): the tree models (and the conifers' trunks and crowns) nearer than TREES_FULL_M, crowns
 *  alone out to TREES_HIDDEN_M, no trees beyond; the place labels go beyond LABELS_HIDDEN_M. */
export const TREES_FULL_M = 400, TREES_HIDDEN_M = 2500, LABELS_HIDDEN_M = 3000;

export interface StructureStats {
  triangles: number;
  drawCalls: number;
  /** What each layer raised from the scan and what fell back to the heuristics. */
  raised: Record<string, number>;
}

export interface Structures {
  group: Group;
  site: Site;
  counts: Record<StructureLayer, number>;
  stats: StructureStats;
  /** Fetch the site and the scan again and rebuild every layer, disposing the old meshes. */
  reload(): Promise<void>;
  /** Show what the zoom distance calls for (trees, labels); true when anything changed. */
  setZoom(distanceM: number): boolean;
}

/** City Edit's five tree models at their low level of detail (about 100 KB in all; ./models/trees, see BORROWED.md),
 *  loaded once, after the ground. */
const TREE_MODEL_URLS = Object.values(import.meta.glob<string>("./models/trees/lod/tree*_cityedit-low.glb", { eager: true, query: "?url", import: "default" }));
let treeModels: Promise<TreeVariant[]> | null = null;
function loadTreeVariants(): Promise<TreeVariant[]> {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  return (treeModels ??= Promise.all(TREE_MODEL_URLS.map((url) => loader.loadAsync(url).then((g) => treeVariant(g.scene)))));
}

interface ScanData { box: { south: number; north: number; west: number; east: number } | null; trees: TreeRow[]; lod2: Lod2 | null; decks: Deck[]; piers: Pier[]; lines: ShoreLine[] }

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

function countTriangles(group: Group): { triangles: number; drawCalls: number } {
  let triangles = 0, drawCalls = 0;
  group.traverse((o) => {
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
export async function raiseStructures(app: App, grids: GroundGrids, overlay: Overlay, landmarks: Landmark[] = [], onBuilt: () => void = () => {}): Promise<Structures> {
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
  };
  // what the zoom shows: 2 = trunks and crowns, 1 = crowns, 0 = none; and the labels
  let shown = { trees: -1, labels: true }, zoomM = 0;
  function applyZoom(force: boolean): boolean {
    const trees = zoomM < TREES_FULL_M ? 2 : zoomM < TREES_HIDDEN_M ? 1 : 0, labels = zoomM < LABELS_HIDDEN_M;
    if (!force && trees === shown.trees && labels === shown.labels) return false;
    shown = { trees, labels };
    // near: the tree models and the conifers; further: every crown; far: none (the far trunks never show
    // when the models load; without them, near falls back to trunks and crowns)
    const models = layers.trees.getObjectByName("near");
    for (const m of layers.trees.children) {
      if (m.name === "near") m.visible = trees === 2;
      else if (m.name === "trunks") m.visible = trees === 2 && !models;
      else m.visible = trees === 1 || (trees === 2 && !models);
    }
    for (const l of layers.features.children) l.visible = labels;
    return true;
  }
  function setZoom(distanceM: number): boolean { zoomM = distanceM; return applyZoom(false); }
  const show = () => {
    const google = app.state.googleShown;
    for (const l of RAISED) layers[l].visible = app.state.layers[l] && !google;
    layers.features.visible = app.state.layers.features;
  };
  app.on("layer", ({ layer }: { layer: LayerName }) => { if (layer === "google" || layer in layers) show(); });

  async function build(): Promise<void> {
    const [site, scan] = await Promise.all([
      fetchOptionalJson(GROUND_DATA_URL + "site.json", siteSchema).then((s) => s ?? emptySite(grids.inner.meta.origin)),
      loadScan(),
    ]);
    const local = new LocalMetres(site.origin);
    const digitised: SiteFeature[] = await digitisedFeatures(local);
    for (const g of Object.values(layers)) disposeAll(g);
    // The scan's box in local metres: beyond it only the heuristics have anything.
    const box = scan.box ? [...local.toLocal(scan.box.south, scan.box.west).slice(0, 2), ...local.toLocal(scan.box.north, scan.box.east).slice(0, 2)] as [number, number, number, number] : null;
    const inBox = (x: number, y: number) => !!box && x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3];

    const census = site.trees.filter(([x, y]) => !(scan.trees.length && inBox(x, y)));
    const variants = await loadTreeVariants().catch((e: unknown) => { app.report(e, "The tree models"); return []; });
    // the far crowns in the models' canopy green, so the switch at TREES_FULL_M changes the detail, not the colour
    layers.trees.add(...treeMeshes(scan.trees, census, h, variants.length ? canopyOf(variants) : undefined));
    if (variants.length) {
      const near = new Group();
      near.name = "near";
      const conifers = treeMeshes(scan.trees.filter((t) => isConifer(t[6])), [], h);
      for (const m of conifers) m.name = `conifer-${m.name}`;
      near.add(modelledTrees(scan.trees, census, h, variants), ...conifers);
      layers.trees.add(near);
    }
    const buildings = buildingsMesh(scan.lod2, site.buildings, h, inBox);
    if (buildings.mesh) layers.buildings.add(buildings.mesh);
    const decks = deckMeshes(scan.decks, scan.piers, site.bridges, h);
    if (decks.meshes.length) layers.bridges.add(...decks.meshes);
    const piers = pierMesh(scan.piers, h);
    if (piers.mesh) layers.piers.add(piers.mesh);
    const features = [...site.features, ...digitised];
    outlineTheSite(overlay.layer("features"), layers.features, features, landmarks, h);

    out.site = site;
    out.counts = {
      trees: scan.trees.length + census.length, buildings: buildings.lod2 + buildings.extruded, bridges: decks.scanned + decks.osm,
      piers: scan.piers.length, features: features.length,
    };
    out.stats = {
      ...countTriangles(group),
      raised: {
        treesScanned: scan.trees.length, treesCensus: census.length,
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
