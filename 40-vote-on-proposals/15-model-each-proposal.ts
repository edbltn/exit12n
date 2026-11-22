// What each proposal looks like on the map: a low-poly object standing on the ground,
// in the city-builder look the 2026-10-23 meeting asked for, instead of a 2D pin. A
// type gets one of the street-furniture models built in Blender by 35-model-the-furniture
// (./models: low-poly, in metres, flat muted colours; a tree is one of City Edit's own tree
// models, the ones the map's trees are drawn with), an arrangement of them on a paved slab
// (seating, a skate park, a playground, a row of market stalls), or a parametric shape
// built here (an elevator head house, a footbridge); a line type gets a lane strip draped
// along its path. Models load on first use; until one
// has loaded, and for any type without one, the parametric shape stands in, never an icon.
// A soft area (a meadow, a lawn, a dog run's gravel: DRAPED) is no slab: its ground is a
// surface cut into about 1 m cells that 30-draw-proposals drapes on the hill, and what stands
// on it settles at its own feet; a court, a pad or a stage stays flat on its skirt.
// Objects are built in metres about their own centre: x east, y up, z south.
import {
  BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, Color, CylinderGeometry, DoubleSide, Group, InstancedMesh, LOD, type Material, Mesh, MeshLambertMaterial,
  type Object3D, RepeatWrapping, SRGBColorSpace, type Side, SphereGeometry, type Texture, TorusGeometry, Vector3,
} from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import type { XYZ } from "@show-the-ground/10-measure-in-metres";
import { drapeCellM, footprintGrid } from "@show-the-ground/54-shape-the-slabs";
// the median of City Edit's five tree models by size (the map's trees are all five; 20-show-the-ground/models/trees)
import cityTreeUrl from "@show-the-ground/models/trees/tree5_cityedit.glb?url";
import cityTreeMediumUrl from "@show-the-ground/models/trees/lod/tree5_cityedit-medium.glb?url";
import cityTreeLowUrl from "@show-the-ground/models/trees/lod/tree5_cityedit-low.glb?url";
import { TREE_LOD, windWithTheNormals } from "@show-the-ground/56-raise-the-trees";
import { AREA_TYPES, TYPES_BY_ID, sizeLimitsOf, type Shape } from "./10-define-proposal-types";

/** The models (./models/*.glb, built in metres by 35-model-the-furniture), each with the real size it stands for:
 *  its longest side, or its height. */
export const MODELS = {
  bench: { sizeM: 1.8, along: "length" },
  "seating-set": { sizeM: 1.76, along: "length" },
  "food-truck": { sizeM: 6.62, along: "length" },
  planter: { sizeM: 1.26, along: "length" },
  lamp: { sizeM: 7, along: "height" },
  "bus-shelter": { sizeM: 4.3, along: "length" },
  "bike-rack": { sizeM: 1.85, along: "length" },
  "bike-dock": { sizeM: 7.5, along: "length" },
  "ping-pong": { sizeM: 2.74, along: "length" },
  "quarter-pipe": { sizeM: 2.4, along: "length" },
  "skate-ledge": { sizeM: 3, along: "length" },
  "skate-rail": { sizeM: 3, along: "length" },
  playground: { sizeM: 8, along: "length" },
  "picnic-table": { sizeM: 1.8, along: "length" },
  "market-stall": { sizeM: 2.8, along: "length" },
  "trash-can": { sizeM: 0.9, along: "height" },
  bollard: { sizeM: 0.92, along: "height" },
  parasol: { sizeM: 2.63, along: "height" },
  cone: { sizeM: 0.7, along: "height" },
  barrier: { sizeM: 1.2, along: "length" },
  "traffic-light": { sizeM: 4, along: "height" },
  // the NYC parkitecture of 2026-11-01 (see ../35-model-the-furniture and parkitecture-research.md)
  "ring-trek": { sizeM: 5, along: "length" },
  "fitness-rig": { sizeM: 5.93, along: "length" },
  boulder: { sizeM: 2.68, along: "length" },
  "chess-table": { sizeM: 1.64, along: "length" },
  "raised-bed": { sizeM: 2.4, along: "length" },
  grill: { sizeM: 1.04, along: "height" },
  kiosk: { sizeM: 4.04, along: "length" },
  "repair-stand": { sizeM: 1.5, along: "height" },
  "drinking-fountain": { sizeM: 1.1, along: "height" },
  "wayfinding-sign": { sizeM: 2.5, along: "height" },
  "comfort-station": { sizeM: 8.8, along: "length" },
  swings: { sizeM: 6.2, along: "length" },
  "pickleball-net": { sizeM: 6.78, along: "length" },
  "volleyball-net": { sizeM: 9.6, along: "length" },
  // the bandshell of 2026-11-03
  "performance-stage": { sizeM: 10, along: "length" },
  // City Edit's tree, normalised to a crown 1 m across: a placed tree is scaled to the drawing's width
  "city-tree": { sizeM: 1, along: "length" },
  // its medium and low models (the map's own levels of detail, 20/56), the same crown
  "city-tree-medium": { sizeM: 1, along: "length" },
  "city-tree-low": { sizeM: 1, along: "length" },
} as const satisfies Record<string, { sizeM: number; along: "length" | "height" }>;
export type ModelName = keyof typeof MODELS;

// The models as bundled URLs (fetched only when a proposal of their type is shown).
const MODEL_URLS: Record<string, string> = {
  ...Object.fromEntries(
    Object.entries(import.meta.glob<string>("./models/*.glb", { eager: true, query: "?url", import: "default" }))
      .map(([path, url]) => [path.replace(/^.*\/(.+)\.glb$/, "$1"), url]),
  ),
  "city-tree": cityTreeUrl,
  "city-tree-medium": cityTreeMediumUrl,
  "city-tree-low": cityTreeLowUrl,
};

/** City Edit's tree at the map's own levels of detail (20/56's TREE_LOD, Eric 2026-10-24: "lower fidelity sooner"): the
 *  original nearer than 100 m, the medium model to 300 m, the low one beyond. A tree-lined street's 1,540-triangle trees
 *  were drawn whole from anywhere (226,000 triangles for production's three streets). Null while any of the three loads. */
export function cityTree(kit: ModelKit): Object3D | null {
  const full = kit.get("city-tree");
  const levels: [Object3D, number][] = [];
  for (const [name, at] of [["city-tree-medium", TREE_LOD.fullM], ["city-tree-low", TREE_LOD.mediumM]] as const) {
    const m = kit.get(name);
    if (m) levels.push([m, at]);
    else if (!kit.failed(name)) return null; // still coming: the stand-in meanwhile (a level that failed is left out)
  }
  if (!full) return null;
  const lod = new LOD();
  lod.addLevel(full, 0, TREE_LOD.hysteresis);
  for (const [m, at] of levels) lod.addLevel(m, at, TREE_LOD.hysteresis);
  return lod;
}

/** A tree-lined street's trees the way the map draws its own (20/56): instanced in chunks of TREE_CHUNK_M, each chunk a
 *  level-of-detail object at TREE_LOD's distances from its middle, each level one instanced mesh per part of the model.
 *  Each tree stands where it stood as an object of its own, at `crownM`; a street's trees were each model part's own draw
 *  call (1,045 of the whole board's 1,640 calls for production's three streets). Null while a level still loads. */
export function streetTrees(kit: ModelKit, at: readonly XYZ[], crownM: number): Object3D[] | null {
  const levels: [Object3D, number][] = [];
  for (const [name, d] of [["city-tree", 0], ["city-tree-medium", TREE_LOD.fullM], ["city-tree-low", TREE_LOD.mediumM]] as const) {
    const m = kit.get(name);
    if (m) levels.push([m, d]);
    else if (name === "city-tree" || !kit.failed(name)) return null;
  }
  const chunks = new Map<string, XYZ[]>();
  for (const p of at) {
    const key = `${Math.floor(p[0] / TREE_CHUNK_M)},${Math.floor(p[1] / TREE_CHUNK_M)}`;
    const list = chunks.get(key) ?? [];
    list.push(p);
    chunks.set(key, list);
  }
  const out: Object3D[] = [];
  for (const pts of chunks.values()) {
    const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length, cy = pts.reduce((a, p) => a + p[1], 0) / pts.length, cz = pts.reduce((a, p) => a + p[2], 0) / pts.length;
    const lod = new LOD();
    lod.position.set(cx, cz, -cy);
    for (const [model, d] of levels) {
      const meshes: Mesh[] = [];
      model.traverse((o) => { if ((o as Mesh).isMesh) meshes.push(o as Mesh); });
      const parts = meshes.map((m) => { const inst = new InstancedMesh(m.geometry, m.material, pts.length); inst.name = m.name; inst.userData.shared = true; return inst; });
      model.scale.setScalar(crownM);
      pts.forEach((p, i) => {
        model.position.set(p[0] - cx, p[2] - cz, -(p[1] - cy));
        model.updateMatrixWorld(true);
        meshes.forEach((m, k) => parts[k]!.setMatrixAt(i, m.matrixWorld));
      });
      // parts that stand alike in the model (most do) share one matrix buffer: one upload for the level, not one per part
      const same = (a: Float32Array, b: Float32Array) => a.every((v, i) => Math.abs(v - b[i]!) < 1e-6);
      for (let k = 1; k < parts.length; k++) {
        const first = parts.slice(0, k).find((q) => same(q.instanceMatrix.array as Float32Array, parts[k]!.instanceMatrix.array as Float32Array));
        if (first) parts[k]!.instanceMatrix = first.instanceMatrix;
      }
      const level = new Group();
      for (const inst of parts) { inst.instanceMatrix.needsUpdate = true; inst.computeBoundingBox(); inst.computeBoundingSphere(); level.add(inst); }
      lod.addLevel(level, d, TREE_LOD.hysteresis);
    }
    out.push(lod);
  }
  return out;
}
/** The side of a chunk of a street's trees (m): the map's own (20/56). */
export const TREE_CHUNK_M = 150;

/** City Edit's decimated levels wind about a third of their faces inside out (the map's 56 found it): each face is
 *  wound the way its normals point and drawn from both sides, as the map's own trees are. */
export function prepareTreeLevel(root: Object3D): Object3D {
  root.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    windWithTheNormals(m.geometry);
    for (const mat of Array.isArray(m.material) ? m.material : [m.material]) mat.side = DoubleSide;
  });
  return root;
}
/** A rain garden's and a meadow's tufts and blooms: one unit sphere, scaled to each (so a garden's tufts are one draw, 30/55's
 *  instanceRepeats; a sphere of radius r and the unit one scaled by r are the same triangles). */
const TUFT = new SphereGeometry(1, 6, 4);

/** A tree-lined street's trees: crowns this wide (m). */
const STREET_TREE_CROWN_M = 5;

/** Matte materials, one per colour, shared by every object. */
const MATTE = new Map<string, MeshLambertMaterial>();
export function matte(color: string | Color, opts: { side?: typeof DoubleSide } = {}): MeshLambertMaterial {
  const key = (typeof color === "string" ? color : `#${color.getHexString()}`) + (opts.side ? "-2" : "");
  let m = MATTE.get(key);
  if (!m) { m = new MeshLambertMaterial({ color, ...opts }); MATTE.set(key, m); }
  return m;
}

/** Another person's placement under way (30-draw-proposals' live ghosts): the object in one translucent white, its
 *  type's colours, map and vertex colours dropped (Eric, 2026-11-01: "color should only denote the type of object, and
 *  only once it is placed"). */
export const WHITE_GHOST = { tint: "#ffffff", opacity: 0.45 } as const;

/** The soft, flat, ground-coloured areas (Eric, 2026-11-01: the meadow "should be warped to fit", not cut the hill):
 *  their ground drapes the terrain and what stands on them settles at its own feet (30-draw-proposals/55). The courts,
 *  pads, stages, decks and paving are not here: they stay flat on a skirt. A plaza's paving stays flat until Eric says
 *  paving should follow the ground too. */
export const DRAPED: ReadonlySet<string> = new Set(["lawn", "pollinator-meadow", "community-garden", "rain-garden", "picnic-area", "barbecue-area", "dog-run"]);

/** The arrangements of separate things that stand on the ground as it is, with no slab under them (a row of market
 *  stalls, café sets, chess tables, bins, granite blocks, a ring of cones or bollards): each thing stands at its own
 *  feet (30-draw-proposals/55), as the things on a soft area do. Taken together they are wider than a pad, and were
 *  stood as one: level on a grey wedge, the uphill ones in the hill (Morwenna, 2026-11-20). */
export const ARRANGED: ReadonlySet<string> = new Set(["add-seating", "market-stalls", "chess-tables", "litter-and-recycling-bins", "granite-blocks", "fix-dangerous-intersection", "daylight-this-corner"]);

/** How far a draped surface (a soft area's ground, a line's strip) lies over the terrain (m): over everything the
 *  streets lay on it there, so a proposal's surface is never under an existing one (Brook, 2026-11-19: "if you create
 *  a turn in the widen sidewalk the shaders bug out"; Eric, 2026-11-21): the sidewalks' and the medians' tops stand
 *  18 cm up, a curb's 15 cm, the lane markings 8 (15-scan-the-structures/70-lay-the-streets.py). At 8 cm the strip
 *  of a widened sidewalk lay under the sidewalk it widens, was cut by the curbs' tops and was crossed by the
 *  markings, in patches that changed with the angle. Rails stand 23 cm up, over a proposal. What stands on a soft
 *  area stands on this surface (30-draw-proposals/55's layOnGround). */
export const DRAPE_LIFT_M = 0.2;

/** The draped surfaces (a line's strip, a soft area's ground) all lie one lift over the terrain. Two of them at one
 *  depth fought for it, in patches that moved with the camera (Brook, 2026-11-20: a fenced dog run over a widened
 *  sidewalk; a strip folded over itself at a turn). So none of them writes depth (the terrain and everything standing
 *  on it still hide them, being drawn first), and they are drawn in one fixed order, each wholly over the ones before:
 *  after the streets' surfaces and markings (20-show-the-ground/44's STREETS_ORDER, 1 and 2), before the highlights
 *  (30-draw-proposals/50, 3); the areas first, then the lines (a path shows across a lawn); within each the wider
 *  first, so the narrower one is never hidden; the same size to a centimetre in the order of their ids. */
/** Where a pad (a court, a plaza, a stage: what stands on a slab) is drawn: after every draped surface, which write no
 *  depth, so a pad shows over a lawn or a path whatever their heights (the slabs' tops stand 3 to 6 cm up, a draped
 *  surface 20), and before the highlights (3). The pad's own overlaps are settled by its small lift (55's padLiftOf). */
export const PAD_ORDER = 2.95;
const DRAPE_ORDERS = { area: { from: 2.2, capM: 100 }, line: { from: 2.6, capM: 30 }, span: 0.3 } as const;
export type DrapedKind = "area" | "line";
/** Where a draped surface stands in its kind's order: normally by size, but the one selected, and the one under the
 *  pointer, lie over every other of their kind (Morwenna, 2026-11-20: "hard to decipher what's being proposed when they
 *  overlap too much"), the selected over the hovered. Still under the other kind (a path shows across a selected lawn)
 *  and the highlights, and still by id when two are selected, so no two tie. */
export type Front = "hovered" | "selected";
export function drapeOrder(kind: DrapedKind, sizeM: number, id = "", front?: Front): number {
  const { from, capM } = DRAPE_ORDERS[kind], steps = capM * 100, step = DRAPE_ORDERS.span / steps;
  const narrower = steps - Math.round(Math.min(capM, Math.max(0, sizeM)) * 100);
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  const unit = (h >>> 0) / 4294967296;
  if (front) return from + DRAPE_ORDERS.span + (front === "selected" ? 0.004 : 0.002) + unit * 0.0009;
  return from + narrower * step + unit * step * 0.9;
}
/** Mark a mesh as a draped surface of this kind and size, in its place in the order (until its drawing's id is known). */
function draped<T extends Mesh>(m: T, kind: DrapedKind, sizeM: number): T {
  m.userData.draped = { kind, sizeM };
  m.renderOrder = drapeOrder(kind, sizeM);
  return m;
}
/** Give an object's draped surfaces their place in the order among others of their size: by the drawing's id, and in
 *  front when its drawing is the selected one or the one under the pointer. */
export function stackDraped<T extends Object3D>(obj: T, id: string, front?: Front): T {
  obj.traverse((o) => { const d = o.userData.draped as { kind: DrapedKind; sizeM: number } | undefined; if (d) o.renderOrder = drapeOrder(d.kind, d.sizeM, id, front); });
  return obj;
}

const SOFT = new Map<string, MeshLambertMaterial>();
/** A soft area's ground: a flat footprint `widthM` across on about 1 m cells, `DRAPE_LIFT_M` up until it is draped
 *  where it stands (marked `drape`; its geometry is its own). */
export function softGround(widthM: number, shape: Shape, color: string): Mesh {
  let mat = SOFT.get(color);
  if (!mat) { mat = new MeshLambertMaterial({ color, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }); SOFT.set(color, mat); }
  const m = draped(new Mesh(footprintGrid(shape, widthM, drapeCellM(widthM)).translate(0, DRAPE_LIFT_M, 0), mat), "area", widthM);
  m.geometry.computeVertexNormals();
  m.name = "soft-ground";
  m.userData.drape = true;
  return m;
}

/** Plain copies of the catalogue's materials, one per colour, map, side and look. */
const COPIES = new Map<string, MeshLambertMaterial>();
/** An object with its materials swapped for plain copies: translucent for a ghost (a placement to come, a drawing
 *  waiting for its author's +), all one tint for a refused one, and never patched by the scene (the tier shading
 *  leaves meshes marked `ghost` alone; the preset pictures render them in a renderer of their own). */
export function restyle(obj: Object3D, look: { opacity?: number; tint?: string } = {}): Object3D {
  const opacity = look.opacity ?? 1;
  obj.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    const swap = (src: Material): Material => {
      const s = src as Material & { color?: Color; map?: Texture | null; side: Side };
      const color = look.tint ? new Color(look.tint) : s.color?.clone() ?? new Color("#cccccc");
      const map = look.tint ? null : s.map ?? null;
      const vertexColors = !look.tint && src.vertexColors;
      const offset = src.polygonOffset;
      const depthWrite = opacity >= 1 && src.depthWrite; // a draped surface's copy writes no depth either
      const key = `${color.getHexString()}|${map?.uuid ?? ""}|${s.side}|${opacity}|${vertexColors}|${offset}|${depthWrite}`;
      let c = COPIES.get(key);
      if (!c) {
        c = new MeshLambertMaterial({ color, map, vertexColors, side: s.side, transparent: opacity < 1, opacity, depthWrite, polygonOffset: offset, polygonOffsetFactor: src.polygonOffsetFactor, polygonOffsetUnits: src.polygonOffsetUnits });
        COPIES.set(key, c);
      }
      if (m.userData.ownMaterial) src.dispose(); // a strip's own material: the copy replaces it
      return c;
    };
    m.material = Array.isArray(m.material) ? m.material.map(swap) : swap(m.material);
    m.userData.ghost = true;
    m.userData.ownMaterial = false; // the copies are shared through the cache
  });
  return obj;
}

/** A footprint of the drawing's size and shape, a few centimetres thick, to stand under a ghost (and to show
 *  create-your-own, which has no object of its own). */
export function footprint(widthM: number, shape: Shape, color: string): Mesh {
  const geo = shape === "square" ? new BoxGeometry(widthM, 0.06, widthM) : new CylinderGeometry(widthM / 2, widthM / 2, 0.06, 40);
  const m = new Mesh(geo, matte(color));
  m.position.y = 0.03;
  return m;
}

/** The vendored models, loaded once each on first use, normalised to stand on y = 0 about their centre, scaled to metres. */
export class ModelKit {
  private readonly loaded = new Map<ModelName, Object3D>();
  private readonly loading = new Map<ModelName, Promise<void>>();
  private readonly failedNames = new Set<ModelName>();
  private readonly loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  /** Told whenever a model arrives (the objects that stood in for it are rebuilt). */
  onLoad: (name: ModelName) => void = () => {};
  onError: (e: unknown, name: ModelName) => void = () => {};

  /** A copy of the model in metres, or null while it loads (asked for on the first call). */
  get(name: ModelName): Object3D | null {
    const have = this.loaded.get(name);
    if (have) return have.clone();
    if (!this.loading.has(name)) this.loading.set(name, this.load(name));
    return null;
  }
  /** Whether a model failed to load (it will not come this session). */
  failed(name: ModelName): boolean { return this.failedNames.has(name); }
  /** Every model asked for so far has arrived (or failed). */
  async settled(): Promise<void> { await Promise.all(this.loading.values()); }

  private async load(name: ModelName): Promise<void> {
    const url = MODEL_URLS[name];
    try {
      if (!url) throw new Error(`no ${name}.glb in 40-vote-on-proposals/models`);
      const gltf = await this.loader.loadAsync(url);
      const root = normalise(gltf.scene, MODELS[name]);
      this.loaded.set(name, name === "city-tree-medium" || name === "city-tree-low" ? prepareTreeLevel(root) : root);
      this.onLoad(name);
    } catch (e) {
      this.failedNames.add(name);
      this.onError(e, name);
      // a tree's level that failed: the trees standing in for it are built again without that level
      if (name === "city-tree-medium" || name === "city-tree-low") this.onLoad(name);
    }
  }
}

/** Centre a model on its footprint, stand it on y = 0, scale it to its real size (the built models are already in
 *  metres, so only City Edit's tree changes), and make its materials matte, keeping its colours per vertex. */
export function normalise(root: Object3D, { sizeM, along }: { sizeM: number; along: "length" | "height" }): Object3D {
  root.updateMatrixWorld(true);
  const min = new Vector3(Infinity, Infinity, Infinity), max = new Vector3(-Infinity, -Infinity, -Infinity), v = new Vector3();
  root.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    const pos = m.geometry.getAttribute("position");
    for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld); min.min(v); max.max(v); }
    const vertexColors = !!m.geometry.getAttribute("color");
    const swap = (mat: Material) => {
      const src = mat as Material & { color?: Color; map?: CanvasTexture | null };
      return new MeshLambertMaterial({ color: src.color ?? new Color("#cccccc"), map: src.map ?? null, vertexColors });
    };
    m.material = Array.isArray(m.material) ? m.material.map(swap) : swap(m.material);
    m.userData.shared = true; // every copy shares this geometry and material: never disposed with an object
  });
  const size = max.clone().sub(min);
  const s = sizeM / (along === "height" ? size.y : Math.max(size.x, size.z));
  const out = new Group();
  root.position.set(-(min.x + max.x) / 2, -min.y, -(min.z + max.z) / 2);
  const inner = new Group();
  inner.add(root);
  inner.scale.setScalar(s);
  out.add(inner);
  out.userData.footprintM = [size.x * s, size.z * s];
  return out;
}

// ── parametric pieces ────────────────────────────────────────────────────
function box(w: number, h: number, d: number, color: string, x = 0, y = 0, z = 0): Mesh {
  const m = new Mesh(new BoxGeometry(w, h, d), matte(color));
  m.position.set(x, y + h / 2, z);
  return m;
}
function post(r: number, h: number, color: string, x = 0, z = 0): Mesh {
  const m = new Mesh(new CylinderGeometry(r, r, h, 6), matte(color));
  m.position.set(x, h / 2, z);
  return m;
}
function group(...parts: Object3D[]): Group { const g = new Group(); if (parts.length) g.add(...parts); return g; } // add() with no argument logs an error in three.js (the amphitheater's empty group, 11/4)

/** A slab of the shape's size, its top `h` above the ground, with a skirt down so a slope does not show under it. */
function slab(w: number, d: number, h: number, color: string, shape: Shape): Mesh {
  const skirt = 0.6;
  const geo = shape === "circle" ? new CylinderGeometry(w / 2, w / 2, h + skirt, 24) : new BoxGeometry(w, h + skirt, d);
  const m = new Mesh(geo, matte(color));
  m.position.y = (h - skirt) / 2;
  m.userData.slab = true; // a filled base: what stands on one is a pad (30-draw-proposals/55's footing)
  return m;
}

/** The paving under the arrangements, in the board's colours (cf. 20-show-the-ground/38-choose-the-palette.ts). */
const PAVING = { plaza: "#ded9cf", skate: "#cbc5b9", lip: "#a9a397", play: "#cdb9a3", island: "#d2ccc1", lawn: "#a5b787", meadow: "#a3a86e", rain: "#7f9468", gravel: "#cfc2aa", sand: "#d9c6a0", wet: "#b9c4c9", granite: "#9d9a94", timber: "#b48f6a", line: "#f1efe8" };

/** A rectangular slab, `l` along x and `w` across z, its top `h` up, with the same skirt as `slab`. */
function slabRect(l: number, w: number, h: number, color: string, map?: Texture | null): Mesh {
  const skirt = 0.6;
  const m = new Mesh(new BoxGeometry(l, h + skirt, w), map ? new MeshLambertMaterial({ map }) : matte(color));
  if (map) m.userData.ownMaterial = true;
  m.position.y = (h - skirt) / 2;
  m.userData.slab = true;
  return m;
}

/** The sand's grain: a tiling canvas of speckled buff, one tile 4 m, in the manner of the streets' surface textures
 *  (20-show-the-ground/42-texture-the-surfaces.ts: a mean colour with grain over it). Null where there is no
 *  document (the tests), where a plain buff stands in. */
let SAND: CanvasTexture | null | undefined;
function sandTexture(l: number, w: number): CanvasTexture | null {
  if (typeof document === "undefined") return null;
  if (SAND === undefined) {
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const g = c.getContext("2d")!;
    g.fillStyle = PAVING.sand; g.fillRect(0, 0, 128, 128);
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < 2600; i++) {
      const v = rnd();
      g.fillStyle = v < 0.5 ? "rgba(120,100,70,0.18)" : "rgba(255,250,235,0.22)";
      g.fillRect(Math.floor(rnd() * 128), Math.floor(rnd() * 128), 1 + Math.floor(rnd() * 2), 1 + Math.floor(rnd() * 2));
    }
    SAND = new CanvasTexture(c);
    SAND.colorSpace = SRGBColorSpace;
    SAND.wrapS = SAND.wrapT = RepeatWrapping;
    SAND.anisotropy = 4;
  }
  if (!SAND) return null;
  const t = SAND.clone();
  t.repeat.set(Math.max(1, l / 4), Math.max(1, w / 4));
  t.needsUpdate = true;
  return t;
}

/** A painted line `len` long along x (or across z when `across`), on a surface `y` up. */
function line(len: number, x: number, z: number, y: number, across = false, width = 0.06, color = PAVING.line): Mesh {
  const m = new Mesh(new BoxGeometry(across ? width : len, 0.012, across ? len : width), matte(color));
  m.position.set(x, y + 0.006, z);
  return m;
}
/** A painted ring (a circle or an arc) of radius r on a surface `y` up. */
function arc(r: number, x: number, z: number, y: number, start = 0, length = Math.PI * 2, color = PAVING.line): Mesh {
  const m = new Mesh(new TorusGeometry(r, 0.035, 4, 48, length), matte(color));
  m.rotation.x = -Math.PI / 2;
  m.rotation.z = start;
  m.position.set(x, y + 0.006, z);
  return m;
}
/** Fence posts every `step` metres round an l × w rectangle with two rails, `h` high (a dog run, a garden). */
function fence(l: number, w: number, h: number, color: string, step = 2.5, gap = 0): Group {
  const g = new Group();
  const post = (x: number, z: number) => g.add(box(0.07, h, 0.07, color, x, 0, z));
  const rail = (len: number, x: number, z: number, along: boolean, y: number) => g.add(box(along ? len : 0.04, 0.04, along ? 0.04 : len, color, x, y, z));
  const nx = Math.max(1, Math.round(l / step)), nz = Math.max(1, Math.round(w / step));
  for (let i = 0; i <= nx; i++) { post(-l / 2 + (i * l) / nx, -w / 2); post(-l / 2 + (i * l) / nx, w / 2); }
  for (let j = 1; j < nz; j++) { post(-l / 2, -w / 2 + (j * w) / nz); post(l / 2, -w / 2 + (j * w) / nz); }
  for (const y of [h * 0.45, h - 0.06]) {
    rail(l, 0, -w / 2, true, y); rail(l, 0, w / 2, true, y);
    rail(w, -l / 2, 0, false, y);
    if (gap) { const side = (w - gap) / 2; rail(side, l / 2, -w / 2 + side / 2, false, y); rail(side, l / 2, w / 2 - side / 2, false, y); } else rail(w, l / 2, 0, false, y);
  }
  return g;
}

// ── courts ───────────────────────────────────────────────────────────────
/** The courts, each with its lines (the court proper) and the envelope it is paved on (the surface a real one needs),
 *  in metres: the pad's long side is the drawing's width, so the square footprint is the outline and the stamp and
 *  the model paves the true rectangle inside it. Sources in parkitecture-research.md. */
export type CourtKind = "tennis" | "clay" | "basketball" | "pickleball" | "handball" | "volleyball" | "pitch" | "bocce" | "diamond" | "track";
export const COURTS: Record<CourtKind, { lines: [number, number]; pad: [number, number]; surface: string }> = {
  tennis: { lines: [23.77, 10.97], pad: [30, 15], surface: "#447eaf" },        // ITF court; a club pad (36.6 × 18.3 for tournaments)
  clay: { lines: [23.77, 10.97], pad: [30, 15], surface: "#b5573a" },               // the same court on red clay (the Riverside Clay Tennis Association's, NYC Parks' "Tennis, Clay")
  basketball: { lines: [25.6, 15.2], pad: [28, 16.5], surface: "#af6745" },    // an 84 × 50 ft court
  pickleball: { lines: [13.41, 6.1], pad: [18.29, 9.14], surface: "#447eaf" }, // 20 × 44 ft lines on USA Pickleball's 30 × 60 ft minimum
  handball: { lines: [10.36, 6.1], pad: [10.36, 6.1], surface: PAVING.skate },  // a one-wall court: 20 × 34 ft floor, the wall 16 ft high
  volleyball: { lines: [16, 8], pad: [20, 12], surface: PAVING.sand },          // an 8 × 16 m court in a 12 × 20 m pit
  pitch: { lines: [24, 15], pad: [25, 16], surface: "#98b27c" },                // a small-sided (futsal-sized) turf pitch
  bocce: { lines: [18.29, 3.66], pad: [18.29, 3.66], surface: "#d2c7b4" },      // a 12 × 60 ft park court of crushed shell
  // the facilities a park area already has (30-draw-proposals/66-find-the-park-things.ts): they take their size from the outline, these only say the surface
  diamond: { lines: [27.4, 27.4], pad: [30, 30], surface: "#c9a679" },           // a softball or baseball infield: a 60 ft base path
  track: { lines: [90, 40], pad: [100, 50], surface: "#b5654a" },                // a running track's red surface
};

/** The court object a sport stands as: its own where the model has one, a pitch for the field sports, a diamond for the
 *  ball fields, a track; the rest (ping-pong, rings) as a small pitch. */
export function courtKindOfSport(sport: string, surface?: string | null): CourtKind {
  if (sport === "tennis" && surface?.toLowerCase() === "clay") return "clay";
  switch (sport) {
    case "tennis": case "basketball": case "pickleball": case "handball": case "volleyball": return sport;
    case "softball": case "baseball": return "diamond";
    case "track": return "track";
    default: return "pitch";
  }
}

/** A court of `kind` on a pad `padL` × `padW` (long side along x), lines scaled to the kind's proportion of the pad,
 *  with its net, hoops, wall or goals: the thing both a court proposal and an existing court on the board stand as. */
export function courtPad(kit: ModelKit | null, kind: CourtKind, padL: number, padW: number): Group {
  const c = COURTS[kind];
  const top = kind === "volleyball" ? 0.1 : 0.06;
  const sand = kind === "volleyball" ? sandTexture(padL, padW) : null;
  const g = group(slabRect(padL, padW, top, c.surface, sand));
  const s = Math.min(padL / c.pad[0], padW / c.pad[1]);
  const lw = kind === "volleyball" ? 0.08 : 0.06, lc = kind === "volleyball" ? "#f6f1e4" : PAVING.line;
  // the lines stay on the pad: where the court is the whole pad (handball, bocce) they sit just inside its edge
  const L = Math.min(c.lines[0] * s, padL - lw), W = Math.min(c.lines[1] * s, padW - lw), y = top;
  const rect = (l: number, w: number, x = 0, z = 0) => {
    g.add(line(l, x, z - w / 2, y, false, lw, lc), line(l, x, z + w / 2, y, false, lw, lc), line(w, x - l / 2, z, y, true, lw, lc), line(w, x + l / 2, z, y, true, lw, lc));
  };
  rect(L, W);
  const fit = Math.min(1, s);
  const model = (name: ModelName, x: number, fallback: () => Object3D) => {
    const m = kit?.get(name);
    if (!m) { const f = fallback(); f.position.set(x, y, 0); return f; }
    m.scale.setScalar(fit); m.position.set(x, y, 0); m.rotation.y = Math.PI / 2;
    return m;
  };
  const net = (len: number, h: number) => group(box(0.03, h, len, "#2b2f33", 0, 0), box(0.05, 0.06, len, PAVING.line, 0, h - 0.06), post(0.04, h + 0.04, "#4c5054", 0, -len / 2), post(0.04, h + 0.04, "#4c5054", 0, len / 2));
  switch (kind) {
    case "tennis": case "clay": {
      const sW = 8.23 * s;
      g.add(line(L, 0, -sW / 2, y, false, lw, lc), line(L, 0, sW / 2, y, false, lw, lc));
      for (const x of [-6.4 * s, 6.4 * s]) g.add(line(sW, x, 0, y, true, lw, lc));
      g.add(line(12.8 * s, 0, 0, y, false, lw, lc));
      const n = net(12.8 * s, 1.07 * fit); n.position.y = y; g.add(n);
      break;
    }
    case "basketball": {
      g.add(arc(1.8 * s, 0, 0, y), line(W, 0, 0, y, true, lw, lc));
      for (const side of [-1, 1]) {
        const xb = side * L / 2;
        g.add(line(5.8 * s, xb - side * 2.9 * s, -2.45 * s, y, false, lw, lc), line(5.8 * s, xb - side * 2.9 * s, 2.45 * s, y, false, lw, lc), line(4.9 * s, xb - side * 5.8 * s, 0, y, true, lw, lc));
        g.add(arc(1.8 * s, xb - side * 5.8 * s, 0, y, side > 0 ? Math.PI / 2 : -Math.PI / 2, Math.PI));
        g.add(arc(6.75 * s, xb - side * 1.575 * s, 0, y, side > 0 ? Math.PI / 2 + 0.38 : -Math.PI / 2 + 0.38, Math.PI - 0.76));
        // the hoop: a post behind the baseline, a backboard and a ring
        const hp = group(post(0.08, 3.05 * fit, "#4c5054", 0, 0), box(1.8 * fit, 1.05 * fit, 0.05, "#e4e4e4", 0, 2.6 * fit, side * -0.6 * fit));
        const ring = new Mesh(new TorusGeometry(0.23 * fit, 0.02, 6, 20), matte("#d9844c"));
        ring.rotation.x = Math.PI / 2; ring.position.set(0, 3.05 * fit, side * -0.85 * fit); hp.add(ring);
        hp.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2; hp.position.set(xb + side * 0.5, y, 0);
        g.add(hp);
      }
      break;
    }
    case "pickleball": {
      for (const x of [-2.13 * s, 2.13 * s]) g.add(line(W, x, 0, y, true, lw, lc));
      for (const side of [-1, 1]) g.add(line(L / 2 - 2.13 * s, side * (L / 4 + 1.065 * s), 0, y, false, lw, lc));
      g.add(model("pickleball-net", 0, () => net(6.7 * fit, 0.9 * fit)));
      break;
    }
    case "handball": {
      g.add(line(W, -L / 2 + 4.88 * s, 0, y, true, lw, lc));
      g.add(box(0.4, 4.88 * fit, W, PAVING.lip, -padL / 2 + 0.2, 0, 0)); // the 16 ft wall across the -x end of the pad
      break;
    }
    case "volleyball": {
      g.add(line(W, 0, 0, y, true, lw, lc));
      g.add(model("volleyball-net", 0, () => net(9.5 * fit, 2.43 * fit)));
      // the pit's timber edge, flush with the envelope
      g.add(box(padL, 0.25, 0.15, PAVING.timber, 0, 0, -padW / 2 + 0.075), box(padL, 0.25, 0.15, PAVING.timber, 0, 0, padW / 2 - 0.075),
        box(0.15, 0.25, padW, PAVING.timber, -padL / 2 + 0.075, 0, 0), box(0.15, 0.25, padW, PAVING.timber, padL / 2 - 0.075, 0, 0));
      break;
    }
    case "pitch": {
      g.add(line(W, 0, 0, y, true, lw, lc), arc(3 * s, 0, 0, y));
      for (const side of [-1, 1]) {
        const xb = side * L / 2;
        g.add(line(6 * s, xb - side * 3 * s, -5 * s, y, false, lw, lc), line(6 * s, xb - side * 3 * s, 5 * s, y, false, lw, lc), line(10 * s, xb - side * 6 * s, 0, y, true, lw, lc));
        g.add(post(0.06, 2 * fit, "#f4f4f4", xb, -1.5 * fit), post(0.06, 2 * fit, "#f4f4f4", xb, 1.5 * fit), box(0.06, 0.06, 3 * fit, "#f4f4f4", xb, 2 * fit, 0));
      }
      break;
    }
    case "bocce": {
      for (const z of [-padW / 2 - 0.1, padW / 2 + 0.1]) g.add(box(padL + 0.4, 0.3, 0.2, PAVING.timber, 0, 0, z));
      for (const x of [-padL / 2 - 0.1, padL / 2 + 0.1]) g.add(box(0.2, 0.3, padW + 0.4, PAVING.timber, x, 0, 0));
      g.add(line(padW, 0, 0, y, true, 0.04, "#8a7f6c"));
      break;
    }
  }
  return g;
}

/** For the things already on the board (30-draw-proposals/65-pick-what-is-there.ts): a court fitted to a ring in local
 *  metres (x east, y north): the pad is the ring's smallest oriented bounding rectangle, the lines the kind's proportion
 *  of it. The group is placed at the rectangle's centre in the scene (x, 0, −y) and turned with it; the caller sets its
 *  height. `userData` carries `{ lengthM, widthM, headingRad }`. */
export function courtObject(kind: CourtKind, ring: readonly (readonly [number, number])[], kit: ModelKit | null = null): Group {
  const pts = ring.length > 2 && ring[0]![0] === ring.at(-1)![0] && ring[0]![1] === ring.at(-1)![1] ? ring.slice(0, -1) : ring;
  let best = { area: Infinity, a: 0, cx: 0, cy: 0, l: 1, w: 1 };
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]!, q = pts[(i + 1) % pts.length]!;
    const a = Math.atan2(q[1] - p[1], q[0] - p[0]), ca = Math.cos(a), sa = Math.sin(a);
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const [x, y] of pts) { const u = x * ca + y * sa, v = -x * sa + y * ca; minU = Math.min(minU, u); maxU = Math.max(maxU, u); minV = Math.min(minV, v); maxV = Math.max(maxV, v); }
    const l = maxU - minU, w = maxV - minV;
    if (l * w < best.area) {
      const cu = (minU + maxU) / 2, cv = (minV + maxV) / 2;
      best = { area: l * w, a, cx: cu * ca - cv * sa, cy: cu * sa + cv * ca, l, w };
    }
  }
  const long = Math.max(best.l, best.w), short = Math.min(best.l, best.w);
  const heading = best.l >= best.w ? best.a : best.a + Math.PI / 2;
  const g = courtPad(kit, kind, Math.max(1, long), Math.max(1, short));
  g.position.set(best.cx, 0, -best.cy);
  g.rotation.y = heading; // a heading in the x-north plane turns the other way once north is −z
  g.userData.lengthM = long; g.userData.widthM = short; g.userData.headingRad = heading;
  return g;
}

/** An elevator head house: a glass box with a roof. */
function elevator(w: number): Group {
  const s = Math.min(w, 3);
  return group(box(s, 3, s, "#9fb8c6"), box(s + 0.3, 0.25, s + 0.3, "#4b5560", 0, 3));
}
/** A footbridge: a deck 5 m up on two piers, `len` long, with rails. */
function footbridge(len: number): Group {
  const g = group(box(len, 0.4, 3, "#b4aea4", 0, 5), box(len, 1.1, 0.06, "#6d7378", 0, 5.4, -1.45), box(len, 1.1, 0.06, "#6d7378", 0, 5.4, 1.45));
  for (const x of [-len / 2 + 0.6, len / 2 - 0.6]) g.add(box(0.6, 5, 0.6, "#8c877f", x));
  g.children[0]!.userData.slab = true; // a deck stays level: it stands as a pad does
  return g;
}
/** Zebra stripes on a slab (a raised crosswalk). */
function stripes(w: number, d: number, h: number): Group {
  const g = group(slab(w, d, h, "#55595e", "square"));
  for (let x = -w / 2 + 0.3; x < w / 2; x += 0.9) g.add(box(0.45, 0.02, d * 0.9, "#f2f2f2", x + 0.22, h));
  return g;
}

/** What the person sees at a point proposal: a model, an arrangement, or a parametric shape (or nothing for
 *  create-your-own). A soft area's group is marked `drapes`: its direct children other than its ground stand apart. */
/** `within`: whether the drawing is within its type's size limits (10's withinLimits: a rectangle is by its longer
 *  side, though the object is built at its shorter one). Told nothing, `widthM` alone says. */
export function pointObject(kit: ModelKit, typeId: string, widthM: number, shape: Shape, within?: boolean): Group {
  const g = pointShape(kit, typeId, widthM, shape, within);
  if (DRAPED.has(typeId)) g.userData.drapes = true;
  if (ARRANGED.has(typeId)) g.userData.pieces = true; // its direct children each stand apart
  return g;
}

function pointShape(kit: ModelKit, typeId: string, widthM: number, shape: Shape, inLimits?: boolean): Group {
  const t = TYPES_BY_ID.get(typeId);
  // Within its type's size limits (10's sizeLimitsOf) a single model is scaled with its drawing, as big as the drawing
  // is to the type's default, so it never stops growing inside its outline (Brook, 2026-11-20); the limits keep a
  // truck a truck.
  // A stored proposal outside those limits (23 on Exit 12N on 2026-11-20, from before there were any) looks exactly
  // as it did: its model at most three times the default, a single structure at most its real size.
  const { min, max } = sizeLimitsOf(typeId, "point"), within = inLimits ?? (widthM >= min - 1e-6 && widthM <= max + 1e-6);
  const rel = widthM / (t?.defaultWidthM ?? widthM), s = within ? rel : Math.min(3, Math.max(0.5, rel));
  /** One structure (a play structure, a kiosk): scaled with the drawing, real size at `realAtM` wide; as before outside the limits. */
  const whole = (name: ModelName, realAtM: number, wasRealAtM = realAtM): Object3D => model(name, within ? widthM / realAtM : Math.min(1, widthM / wasRealAtM));
  const model = (name: ModelName, scale = s, fallback?: () => Object3D): Object3D => {
    const m = kit.get(name);
    if (m) { m.scale.setScalar(scale); return m; }
    return fallback?.() ?? standIn(name, scale);
  };
  /** A model of its real size (smaller only where the drawing is too small for it), at x, z on a slab `y` up, turned.
   *  One of an arrangement, which grows by having more of them. */
  const real = (name: ModelName, x: number, z: number, opts: { y?: number; turn?: number; fit?: number } = {}): Object3D => {
    const o = model(name, Math.min(1, opts.fit ?? 1));
    o.position.set(x, opts.y ?? 0, z);
    o.rotation.y = opts.turn ?? 0;
    return o;
  };
  const ring = (n: number, r: number, make: (i: number) => Object3D) => group(...Array.from({ length: n }, (_, i) => {
    const o = make(i), a = (i / n) * Math.PI * 2;
    o.position.set(Math.cos(a) * r, o.position.y, Math.sin(a) * r);
    o.rotation.y = -a - Math.PI / 2;
    return o;
  }));
  switch (typeId) {
    // the crown spans the drawing (its width), as the trees on the map span their measured crowns
    case "add-tree": case "add-tree-lined-street": {
      const tree = cityTree(kit);
      if (!tree) return group(standIn("city-tree", Math.max(1, widthM)));
      tree.scale.setScalar(Math.max(1, widthM));
      return group(tree);
    }
    case "add-planter-boxes": return group(model("planter"));
    case "add-bench": return group(model("bench"));
    case "add-seating": {
      // a café set and its parasol per 4 m of width, on the ground as it is
      const sets = Math.max(1, Math.min(4, Math.round(widthM / 4)));
      return group(...Array.from({ length: sets }, (_, i) => {
        const a = (i / sets) * Math.PI * 2, r = sets > 1 ? widthM * 0.25 : 0;
        const set = group(real("seating-set", 0, 0), real("parasol", 0, 0));
        set.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
        set.rotation.y = a;
        return set;
      }));
    }
    case "food-truck": return group(model("food-truck"));
    case "ping-pong-table": return group(real("ping-pong", 0, 0, { fit: widthM / 3 }));
    case "skate-park": return skatePark(widthM, real);
    case "add-bus-shelter": return group(model("bus-shelter"));
    case "add-bike-parking": return group(model("bike-rack"));
    case "add-citibike-station": return group(model("bike-dock"));
    case "add-intersection-lighting": return group(model("lamp", 1));
    case "add-pedestrian-signal": case "add-audible-pedestrian-signal": case "fix-signal-timing": case "extend-crossing-time": case "ban-turn-on-red":
      return group(model("traffic-light", 1));
    // each cone and bollard a child of its own, to stand at its own feet
    case "fix-dangerous-intersection": return group(...ring(8, widthM / 2 - 1, () => model("cone", 1.4)).children, model("traffic-light", 1.2));
    case "daylight-this-corner": return group(...ring(5, widthM / 3, () => model("bollard", 1)).children);
    case "clear-sidewalk-obstruction": return group(model("barrier", 1.2));
    case "add-curb-extension":
      return group(slab(widthM, widthM, 0.18, PAVING.island, shape), real("planter", 0, 0, { y: 0.18 }),
        ...[-1, 1].map((side) => real("bollard", side * (widthM / 2 - 0.4), widthM / 2 - 0.4, { y: 0.18 })));
    case "add-raised-crosswalk": return stripes(widthM, widthM, 0.12);
    case "add-pedestrian-refuge-island":
      return group(slab(widthM, widthM, 0.18, PAVING.island, shape), ...[-1, 1].map((side) => real("bollard", side * Math.max(0, widthM / 2 - 0.3), 0, { y: 0.18 })));
    case "add-pedestrian-plaza": case "street-redesign":
      return group(slab(widthM, widthM, 0.04, PAVING.plaza, shape), ring(4, widthM * 0.3, () => real("bench", 0, 0, { y: 0.04 })),
        real("picnic-table", 0, 0, { y: 0.04 }), real("parasol", 0, 0, { y: 0.04 }), real("trash-can", widthM * 0.3 * 0.7, widthM * 0.3 * 0.7, { y: 0.04 }));
    case "playground": return group(whole("playground", 15, 9));
    case "market-stalls": {
      // a row of stalls, about one per 3 m of width
      const n = Math.max(1, Math.min(6, Math.round(widthM / 3.2))), fit = widthM / (n * 2.9);
      return group(...Array.from({ length: n }, (_, i) => real("market-stall", (i - (n - 1) / 2) * 2.9 * Math.min(1, fit), 0, { fit })));
    }
    case "add-pedestrian-bridge": return footbridge(Math.max(6, widthM));
    // the courts and pits: the real envelope paved inside the square footprint, its long side the drawing's width
    case "tennis-court": return courtPad(kit, "tennis", widthM, widthM * 0.5);
    case "clay-tennis-court": return courtPad(kit, "clay", widthM, widthM * 0.5);
    case "basketball-court": return courtPad(kit, "basketball", widthM, widthM * (16.5 / 28));
    case "pickleball-court": return courtPad(kit, "pickleball", widthM, widthM * 0.5);
    case "handball-court": return courtPad(kit, "handball", widthM, widthM * (6.1 / 10.36));
    case "sand-volleyball-court": return courtPad(kit, "volleyball", widthM, widthM * 0.6);
    case "mini-pitch": return courtPad(kit, "pitch", widthM, widthM * 0.64);
    case "bocce-court": return courtPad(kit, "bocce", widthM, widthM * (3.66 / 18.29));
    // play
    // play equipment stands on its own feet (55-raise-the-objects settles it on the ground; no slab crosses a slope);
    // one structure, at its real size at the type's default and scaled with the drawing
    case "ring-trek": return group(whole("ring-trek", 5));
    case "fitness-station": return group(whole("fitness-rig", 10, 7));
    case "swings": return group(whole("swings", 6.5));
    case "climbing-boulder": return group(whole("boulder", 4, 3.5));
    case "chess-tables": {
      const n = Math.max(1, Math.min(6, Math.round(widthM / 2))), fit = widthM / (n * 1.9);
      return group(...Array.from({ length: n }, (_, i) => real("chess-table", (i - (n - 1) / 2) * 1.9 * Math.min(1, fit), 0, { fit, turn: Math.PI / 2 })));
    }
    case "spray-shower": {
      const g = group(slab(widthM, widthM, 0.04, PAVING.wet, shape), post(0.08, 2.6, "#4c5054"), box(0.5, 0.08, 0.5, "#4c5054", 0, 2.6));
      for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; g.add(post(0.03, 0.4, "#9fc3d8", Math.cos(a) * widthM * 0.3, Math.sin(a) * widthM * 0.3)); }
      return g;
    }
    // sitting and gathering
    case "picnic-area": {
      const n = Math.max(1, Math.min(6, Math.round(widthM / 4))), r = n > 1 ? widthM * 0.3 : 0;
      return group(...Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2; return real("picnic-table", Math.cos(a) * r, Math.sin(a) * r, { turn: a }); }), real("trash-can", widthM * 0.42, widthM * 0.42));
    }
    case "pergola": {
      const l = widthM, d = widthM * 0.66, h = 2.8, g = group();
      for (const x of [-l / 2 + 0.2, 0, l / 2 - 0.2]) for (const z of [-d / 2 + 0.2, d / 2 - 0.2]) g.add(box(0.2, h, 0.2, PAVING.timber, x, 0, z));
      for (const z of [-d / 2 + 0.2, d / 2 - 0.2]) g.add(box(l + 0.4, 0.22, 0.14, PAVING.timber, 0, h, z));
      for (let x = -l / 2; x <= l / 2 + 0.01; x += 0.45) g.add(box(0.08, 0.16, d + 0.6, PAVING.timber, x, h + 0.22, 0));
      g.add(real("bench", 0, -d / 2 + 0.6, { turn: Math.PI }));
      return g;
    }
    case "shade-sail": {
      const r = widthM * 0.45, h = 3.4, g = group();
      const corners = [0, 1, 2].map((i) => { const a = (i / 3) * Math.PI * 2 + Math.PI / 6; return [Math.cos(a) * r, Math.sin(a) * r] as const; });
      for (const [x, z] of corners) g.add(post(0.07, h + 0.4, "#4c5054", x, z));
      const geo = new BufferGeometry();
      geo.setAttribute("position", new BufferAttribute(new Float32Array(corners.flatMap(([x, z], i) => [x, h - (i === 1 ? 0.7 : 0), z])), 3));
      geo.computeVertexNormals();
      const sail = new Mesh(geo, matte("#e8e1d2", { side: DoubleSide }));
      return g.add(sail);
    }
    case "scenic-overlook": {
      const l = widthM, d = widthM * 0.5, g = group(slabRect(l, d, 0.3, "#b4aea4"));
      g.add(box(l, 1.1, 0.06, "#6d7378", 0, 0.3, -d / 2 + 0.03), box(0.06, 1.1, d, "#6d7378", -l / 2 + 0.03, 0.3, 0), box(0.06, 1.1, d, "#6d7378", l / 2 - 0.03, 0.3, 0));
      for (const x of [-l / 4, l / 4]) g.add(real("bench", x, d / 2 - 0.5, { y: 0.3, turn: Math.PI }));
      return g;
    }
    // art and culture
    // a bandshell (35-model-the-furniture), scaled whole with the drawing so its shell keeps its proportions
    case "performance-stage": return group(model("performance-stage"));
    case "amphitheater": {
      const g = group(), tiers = 4, step = widthM / 2 / (tiers + 1);
      for (let i = 1; i <= tiers; i++) {
        const r = step * (i + 1), m = new Mesh(new CylinderGeometry(r, r, 0.38 * i + 0.6, 48, 1, false, 0, Math.PI), matte(i % 2 ? "#cfc8bc" : "#d9d3c7"));
        m.position.y = (0.38 * i + 0.6) / 2 - 0.6; g.add(m);
      }
      g.add(slab(step * 2, step * 2, 0.08, PAVING.plaza, "circle"));
      return g;
    }
    // greening
    case "community-garden": {
      const g = group(fence(widthM, widthM, 1.2, PAVING.timber, 2.4, 1.2));
      const cols = Math.max(1, Math.floor((widthM - 1.5) / 3.2)), rows = Math.max(1, Math.floor((widthM - 1.5) / 2.0));
      for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) g.add(real("raised-bed", (i - (cols - 1) / 2) * 3.2, (j - (rows - 1) / 2) * 2.0, {}));
      return g;
    }
    case "lawn": return group(softGround(widthM, shape, PAVING.lawn));
    case "rain-garden": {
      // a planted hollow: its ground, and tufts of grasses and sedges over it
      const g = group(softGround(widthM, shape, PAVING.rain));
      let seed = 23; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
      for (let i = 0; i < Math.min(40, widthM * 4); i++) {
        const x = (rnd() - 0.5) * widthM * 0.85, z = (rnd() - 0.5) * widthM * 0.85;
        if (shape === "circle" && Math.hypot(x, z) > widthM * 0.45) continue;
        const r = 0.22 + rnd() * 0.18, m = new Mesh(TUFT, matte(["#6f8a5a", "#839a62", "#5f7a55", "#a3a86e"][i % 4]!));
        m.userData.shared = true;
        m.scale.set(r, 0.7 * r, r); m.position.set(x, 0.12, z); g.add(m);
      }
      return g;
    }
    // nature and water
    case "pollinator-meadow": {
      const g = group(softGround(widthM, shape, PAVING.meadow));
      let seed = 11; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
      for (let i = 0; i < Math.min(60, widthM * 4); i++) {
        const a = rnd() * Math.PI * 2, rr = Math.sqrt(rnd()) * widthM * 0.46;
        const r = 0.18 + rnd() * 0.16, m = new Mesh(TUFT, matte(["#d8a64f", "#b06a9a", "#e8e1d2", "#8d9d76", "#8d9d76"][i % 5]!));
        m.userData.shared = true;
        m.scale.setScalar(r);
        m.position.set(Math.cos(a) * rr, 0.35 + rnd() * 0.4, Math.sin(a) * rr); g.add(m);
      }
      return g;
    }
    case "kayak-launch": {
      const l = widthM, d = widthM * 0.3, g = group(slabRect(l * 0.7, d, 0.35, "#b4aea4"));
      g.children[0]!.position.x = l * 0.15;
      const ramp = box(l * 0.3, 0.1, d * 0.6, "#8c877f", -l * 0.35, 0.2, 0); ramp.rotation.z = -0.2; g.add(ramp);
      for (const z of [-d / 2 + 0.35, d / 2 - 0.35]) for (const x of [-l * 0.15, l * 0.45]) g.add(post(0.12, 1.2, "#6d7378", x, z));
      for (const [z, c] of [[-d * 0.25, "#d9844c"], [d * 0.25, "#3f71a9"]] as const) g.add(box(3.6, 0.3, 0.6, c, l * 0.15, 0.35, z));
      return g;
    }
    // food and markets
    case "barbecue-area": {
      const n = Math.max(1, Math.min(4, Math.round(widthM / 3)));
      return group(...Array.from({ length: n }, (_, i) => real("grill", (i - (n - 1) / 2) * 3, -widthM * 0.3)), real("picnic-table", 0, widthM * 0.2));
    }
    case "cafe-kiosk": return group(whole("kiosk", 5, 4.5));
    // cycling, walking
    case "bike-repair-stand": return group(model("repair-stand", 1));
    case "wayfinding-sign": return group(model("wayfinding-sign", 1));
    // park facilities
    case "comfort-station": return group(whole("comfort-station", 10, 9.5));
    case "drinking-fountain": return group(model("drinking-fountain", 1));
    case "litter-and-recycling-bins": return group(real("trash-can", -0.45, 0), real("trash-can", 0.45, 0));
    case "dog-run": {
      const g = group(softGround(widthM, "square", PAVING.gravel), fence(widthM, widthM, 1.3, "#4c5054", 2.5, 1.2));
      g.add(real("bench", -widthM * 0.3, -widthM * 0.3), real("drinking-fountain", widthM * 0.3, widthM * 0.3), real("trash-can", widthM * 0.42, -widthM * 0.42));
      return g;
    }
    // transit and traffic
    case "granite-blocks": {
      const n = Math.max(2, Math.min(6, Math.round(widthM / 1.5))), g = group();
      for (let i = 0; i < n; i++) {
        const x = (i - (n - 1) / 2) * (widthM / n);
        g.add(i % 2 ? real("bollard", x, 0) : box(1.2, 0.6, 0.6, PAVING.granite, x, 0, 0));
      }
      return g;
    }
    case "add-curb-cut": case "fix-curb-cut": case "add-tactile-paving": return group(slab(widthM, widthM, 0.04, "#e0b000", shape));
    case "add-subway-elevator": case "fix-broken-elevator": return elevator(widthM);
    case "add-accessible-parking-space": return group(slab(widthM, widthM * 2, 0.03, "#1e88e5", "square"), post(0.04, 2.2, "#c8c8c8", widthM / 2, -widthM));
    case "create-your-own": return new Group();
    default:
      // an area's report pins (its file's `pin` types): a post with a head in the type's colour, tall enough to find from the air
      if (AREA_TYPES.some((a) => a.id === typeId && a.pin)) return reportPin(t?.color ?? "#c2185b");
      // a plinth three quarters of the drawing across (public art; any type with no object of its own)
      { const side = within ? widthM * 0.75 : Math.min(widthM, 3); return group(slab(side, side, 0.15, t?.color ?? "#9e9e9e", shape)); }
  }
}

/** A report pin: a thin post 9 m tall with a ball 2.2 m across on it and a flat foot, so it reads from the air above the
 *  park's crowns (they stand 10 to 20 m) and stands where it was put. */
export function reportPin(color: string): Group {
  const head = new Mesh(new SphereGeometry(1.1, 14, 10), matte(color));
  head.position.y = 9 + 0.4;
  const foot = new Mesh(new CylinderGeometry(0.8, 0.8, 0.08, 12), matte(color));
  foot.position.y = 0.04;
  return group(post(0.1, 9, "#59606a"), head, foot);
}

/** A skate park: a concrete slab with a low lip round its edge, a row of quarter pipes at each end facing across it,
 *  and a ledge and a rail between them; the elements keep their real size unless the drawing is too small for them. */
function skatePark(w: number, real: (name: ModelName, x: number, z: number, opts?: { y?: number; turn?: number; fit?: number }) => Object3D): Group {
  const top = 0.25, lip = 0.3, t = 0.3, fit = w / 14;
  const g = group(slab(w, w, top, PAVING.skate, "square"),
    box(w, lip, t, PAVING.lip, 0, top, -w / 2 + t / 2), box(w, lip, t, PAVING.lip, 0, top, w / 2 - t / 2),
    box(t, lip, w, PAVING.lip, -w / 2 + t / 2, top), box(t, lip, w, PAVING.lip, w / 2 - t / 2, top));
  const k = Math.min(1, fit), n = Math.max(1, Math.min(4, Math.floor((w * 0.6) / 2.4)));
  // a quarter pipe faces -z as built: the south row as it is, the north row turned round
  for (const side of [-1, 1]) for (let i = 0; i < n; i++) {
    g.add(real("quarter-pipe", (i - (n - 1) / 2) * 2.4 * k, side * (w / 2 - t - 1.1 * k), { y: top, turn: side < 0 ? Math.PI : 0, fit }));
  }
  g.add(real("skate-ledge", -w * 0.18, 0, { y: top, fit }), real("skate-rail", w * 0.18, 0, { y: top, fit }));
  return g;
}

/** Until a model loads (or if it cannot): a plain shape of its size, so nothing is ever a 2D icon. Marked, so the
 *  objects holding one are rebuilt when the model arrives. */
function standIn(name: ModelName, s: number): Object3D {
  const o = standInShape(name, s);
  o.userData.standIn = true;
  return o;
}
function standInShape(name: ModelName, s: number): Object3D {
  const { sizeM, along } = MODELS[name];
  const size = sizeM * s;
  if (name === "city-tree") return group(post(0.08 * size, size * 0.5, "#6b5440"), box(size, size * 0.7, size, "#4f7a32", 0, size * 0.45));
  if (name === "lamp" || name === "traffic-light") return group(post(0.08 * s, size, "#4b5560"), box(0.35 * s, 0.35 * s, 0.35 * s, name === "lamp" ? "#e8e2c8" : "#2f3438", 0, size - 0.35 * s));
  if (name === "food-truck") return group(box(size, size * 0.4, size * 0.35, "#ebe8e1", 0, 0.6 * s), box(size * 0.28, size * 0.28, size * 0.33, "#c27b62", size * 0.36, 0.55 * s));
  return along === "height" ? box(size * 0.4, size, size * 0.4, "#a9a397") : box(size, size * 0.35, size * 0.35, "#a9a397");
}

// ── lines: lane strips ───────────────────────────────────────────────────
/** A lane strip's paint: its fill, the lines along its edges, and stripes across it. */
export interface LanePaint { fill: string; edge?: string; dashed?: boolean; zebra?: boolean; chevrons?: boolean; steps?: boolean; planks?: boolean; track?: boolean }
export function lanePaint(typeId: string, color: string): LanePaint {
  if (/bike/.test(typeId)) return { fill: color, edge: "#f4f4f4" };
  if (/bus/.test(typeId)) return { fill: color, edge: "#f4f4f4", dashed: true };
  if (/crosswalk/.test(typeId)) return { fill: "#4d5156", zebra: true };
  if (/calming|speed/.test(typeId)) return { fill: "#5a5e63", chevrons: true };
  if (typeId === "add-stairs") return { fill: "#cfc9bd", steps: true };
  if (typeId === "boardwalk") return { fill: "#b48f6a", planks: true };
  if (typeId === "jogging-loop") return { fill: "#b5604f", edge: "#f4f4f4", track: true };
  return { fill: color };
}
const LANE_TEXTURES = new Map<string, CanvasTexture>();
/** One tile of the strip's paint: across the strip (u, 64 px) and 4 m along it (v, 128 px), repeating along. */
function laneTexture(p: LanePaint): CanvasTexture | null {
  if (typeof document === "undefined") return null; // the tests: a strip of its fill colour
  const key = JSON.stringify(p);
  const have = LANE_TEXTURES.get(key);
  if (have) return have;
  const c = document.createElement("canvas");
  c.width = 64; c.height = 128;
  const g = c.getContext("2d")!;
  g.fillStyle = p.fill; g.fillRect(0, 0, 64, 128);
  if (p.edge) {
    g.fillStyle = p.edge;
    for (const x of [2, 56]) for (let y = 0; y < 128; y += p.dashed ? 64 : 128) g.fillRect(x, y, 6, p.dashed ? 40 : 128);
  }
  if (p.zebra) { g.fillStyle = "#f2f2f2"; for (let x = 4; x < 64; x += 16) g.fillRect(x, 0, 9, 128); }
  if (p.chevrons) {
    g.strokeStyle = "#ff8a1e"; g.lineWidth = 6;
    g.beginPath(); g.moveTo(8, 90); g.lineTo(32, 50); g.lineTo(56, 90); g.stroke();
  }
  if (p.steps) { // a tread every 30 cm: a shadow line under each nosing
    for (let y = 0; y < 128; y += 10) { g.fillStyle = "rgba(60,55,50,0.45)"; g.fillRect(0, y, 64, 2); g.fillStyle = "rgba(255,255,255,0.25)"; g.fillRect(0, y + 2, 64, 1); }
  }
  if (p.planks) { // boards across the walk, a gap between each
    for (let y = 0; y < 128; y += 5) { g.fillStyle = "rgba(70,50,35,0.55)"; g.fillRect(0, y, 64, 1); }
    g.fillStyle = "rgba(90,65,45,0.35)"; g.fillRect(31, 0, 2, 128);
  }
  if (p.track) { g.fillStyle = "rgba(255,255,255,0.75)"; g.fillRect(31, 0, 2, 128); }
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  t.anisotropy = 4;
  LANE_TEXTURES.set(key, t);
  return t;
}

/** The two edges of a strip `half` either side of a path, a point of each per point of the path (local metres, x east,
 *  y north; the left of the direction of travel, then the right). On the inside of a turn tighter than the strip is
 *  wide, the plain offsets run back across one another and the strip folds over itself: two layers of it at one depth,
 *  the folded triangles wound the other way and lit from below (Brook, 2026-11-20: "the shader glitches where the
 *  material overlaps itself"). So every point of an edge that would stand inside the strip (nearer the path than
 *  `half`, looking `4 × half` along it either way) is gathered with its neighbours onto one pivot, where the two legs'
 *  edges meet, and the outside of the turn swings round it as a fan. `z` is the pivot's one height (the mean of the
 *  points gathered there), else null: the path's own. */
export function stripEdges(coords: readonly XYZ[], half: number): { left: [number, number, number | null][]; right: [number, number, number | null][] } {
  const n = coords.length;
  const dir: [number, number][] = [], along = new Float64Array(n);
  const left: [number, number, number | null][] = [], right: [number, number, number | null][] = [];
  for (let i = 0; i < n; i++) {
    const p = coords[i]!, a = coords[Math.max(0, i - 1)]!, b = coords[Math.min(n - 1, i + 1)]!;
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (len > 1e-9) { dx /= len; dy /= len; } else [dx, dy] = dir[i - 1] ?? [1, 0];
    dir.push([dx, dy]);
    if (i) along[i] = along[i - 1]! + Math.hypot(p[0] - coords[i - 1]![0], p[1] - coords[i - 1]![1]);
    left.push([p[0] - dy * half, p[1] + dx * half, null]);
    right.push([p[0] + dy * half, p[1] - dx * half, null]);
  }
  const reach = 4 * half, inside = (0.98 * half) ** 2;
  for (const side of [left, right]) {
    const bad = new Uint8Array(n);
    let j0 = 0, any = false;
    for (let i = 0; i < n; i++) {
      while (j0 < n - 2 && along[j0 + 1]! < along[i]! - reach) j0++;
      const [qx, qy] = side[i]!;
      for (let j = j0; j < n - 1 && along[j]! <= along[i]! + reach; j++) {
        const a = coords[j]!, b = coords[j + 1]!, ex = b[0] - a[0], ey = b[1] - a[1], l2 = ex * ex + ey * ey;
        const t = l2 > 0 ? Math.min(1, Math.max(0, ((qx - a[0]) * ex + (qy - a[1]) * ey) / l2)) : 0;
        const ox = qx - a[0] - t * ex, oy = qy - a[1] - t * ey;
        if (ox * ox + oy * oy < inside) { bad[i] = 1; any = true; break; }
      }
    }
    if (!any) continue;
    for (let i = 0; i < n;) {
      if (!bad[i]) { i++; continue; }
      let last = i;
      while (last + 1 < n && bad[last + 1]) last++;
      const A = i > 0 ? side[i - 1]! : null, B = last + 1 < n ? side[last + 1]! : null;
      let pivot: [number, number] | null = A && B ? [(A[0] + B[0]) / 2, (A[1] + B[1]) / 2] : A ? [A[0], A[1]] : B ? [B[0], B[1]] : null;
      if (A && B) {
        // where the edge before the turn, carried on, meets the edge after it, carried back: the inside corner
        const [ax, ay] = dir[i - 1]!, [bx, by] = dir[last + 1]!, cross = ax * by - ay * bx;
        if (Math.abs(cross) > 0.05) {
          const t = ((B[0] - A[0]) * by - (B[1] - A[1]) * bx) / cross, u = ((B[0] - A[0]) * ay - (B[1] - A[1]) * ax) / cross;
          const far = along[last + 1]! - along[i - 1]! + reach;
          if (t > -1e-6 && u < 1e-6 && t < far && -u < far) pivot = [A[0] + ax * t, A[1] + ay * t];
        }
      }
      if (pivot) {
        let z = 0;
        for (let k = i; k <= last; k++) z += coords[k]![2] / (last - i + 1);
        for (let k = i; k <= last; k++) side[k] = [pivot[0], pivot[1], z];
      }
      i = last + 1;
    }
  }
  return { left, right };
}

/** A line proposal as a strip of its width draped along its path, `liftM` above it, painted for its type;
 *  a tree-lined street also gets trees along it. Built in world-local metres (x east, y up, z south). The strip is one
 *  layer wherever its path turns (`stripEdges`), every triangle facing up; a path that crosses itself lies over itself
 *  in the order drawn, the same from every side, since a draped surface writes no depth (`drapeOrder`). */
export function laneStrip(kit: ModelKit, coords: readonly XYZ[], widthM: number, typeId: string, color: string, liftM = DRAPE_LIFT_M): Group {
  const g = new Group();
  const n = coords.length;
  if (n < 2) return g;
  const pos = new Float32Array(n * 2 * 3), uv = new Float32Array(n * 2 * 2);
  const { left, right } = stripEdges(coords, widthM / 2);
  let along = 0;
  for (let i = 0; i < n; i++) {
    const p = coords[i]!, l = left[i]!, r = right[i]!;
    if (i) along += Math.hypot(p[0] - coords[i - 1]![0], p[1] - coords[i - 1]![1]);
    // local metres (north = +y) into the world (z = -y)
    pos.set([l[0], (l[2] ?? p[2]) + liftM, -l[1], r[0], (r[2] ?? p[2]) + liftM, -r[1]], i * 6);
    uv.set([0, along / 4, 1, along / 4], i * 4);
  }
  // two triangles per step of the path, each wound to face up; one with no area (both its points on a pivot) left out
  const idx: number[] = [];
  const up = (a: number, b: number, c: number) => {
    const y = (pos[b * 3 + 2]! - pos[a * 3 + 2]!) * (pos[c * 3]! - pos[a * 3]!) - (pos[b * 3]! - pos[a * 3]!) * (pos[c * 3 + 2]! - pos[a * 3 + 2]!);
    if (Math.abs(y) < 1e-9) return;
    if (y > 0) idx.push(a, b, c); else idx.push(a, c, b);
  };
  for (let i = 0; i + 1 < n; i++) { const a = 2 * i; up(a, a + 1, a + 2); up(a + 1, a + 3, a + 2); }
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(pos, 3));
  geo.setAttribute("uv", new BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const paint = lanePaint(typeId, color), map = laneTexture(paint);
  const mat = new MeshLambertMaterial({ ...(map ? { map } : { color: paint.fill }), side: DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const strip = draped(new Mesh(geo, mat), "line", widthM);
  strip.userData.ownMaterial = true;
  g.add(strip);
  if (typeId === "add-tree-lined-street") {
    // a tree every 9 m from 4 m in, at the path's own points
    const at: XYZ[] = [];
    let next = 4;
    along = 0;
    for (let i = 1; i < n; i++) {
      along += Math.hypot(coords[i]![0] - coords[i - 1]![0], coords[i]![1] - coords[i - 1]![1]);
      if (along < next) continue;
      next += 9;
      at.push(coords[i]!);
    }
    const chunks = at.length ? streetTrees(kit, at, STREET_TREE_CROWN_M) : [];
    if (chunks) { if (chunks.length) g.add(...chunks); }
    else for (const p of at) { const tree = standIn("city-tree", STREET_TREE_CROWN_M); tree.position.set(p[0], p[2], -p[1]); g.add(tree); }
  }
  return g;
}
