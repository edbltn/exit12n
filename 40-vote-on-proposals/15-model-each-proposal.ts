// What each proposal looks like on the map: a low-poly object standing on the ground,
// in the city-builder look the 2026-10-23 meeting asked for, instead of a 2D pin. A
// type gets one of the street-furniture models built in Blender by 35-model-the-furniture
// (./models: low-poly, in metres, flat muted colours; a tree is one of City Edit's own tree
// models, the ones the map's trees are drawn with), an arrangement of them on a paved slab
// (seating, a skate park, a playground, a row of market stalls), or a parametric shape
// built here (an elevator head house, a footbridge); a line type gets a lane strip draped
// along its path. Models load on first use; until one
// has loaded, and for any type without one, the parametric shape stands in, never an icon.
// Objects are built in metres about their own centre: x east, y up, z south.
import {
  BoxGeometry, BufferAttribute, BufferGeometry, CanvasTexture, Color, CylinderGeometry, DoubleSide, Group, type Material, Mesh, MeshLambertMaterial,
  type Object3D, RepeatWrapping, SRGBColorSpace, type Side, type Texture, Vector3,
} from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import type { XYZ } from "@show-the-ground/10-measure-in-metres";
// the median of City Edit's five tree models by size (the map's trees are all five; 20-show-the-ground/models/trees)
import cityTreeUrl from "@show-the-ground/models/trees/tree5_cityedit.glb?url";
import { TYPES_BY_ID, type Shape } from "./10-define-proposal-types";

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
  // City Edit's tree, normalised to a crown 1 m across: a placed tree is scaled to the drawing's width
  "city-tree": { sizeM: 1, along: "length" },
} as const satisfies Record<string, { sizeM: number; along: "length" | "height" }>;
export type ModelName = keyof typeof MODELS;

// The models as bundled URLs (fetched only when a proposal of their type is shown).
const MODEL_URLS: Record<string, string> = {
  ...Object.fromEntries(
    Object.entries(import.meta.glob<string>("./models/*.glb", { eager: true, query: "?url", import: "default" }))
      .map(([path, url]) => [path.replace(/^.*\/(.+)\.glb$/, "$1"), url]),
  ),
  "city-tree": cityTreeUrl,
};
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
      const key = `${color.getHexString()}|${map?.uuid ?? ""}|${s.side}|${opacity}|${vertexColors}`;
      let c = COPIES.get(key);
      if (!c) {
        c = new MeshLambertMaterial({ color, map, vertexColors, side: s.side, transparent: opacity < 1, opacity, depthWrite: opacity >= 1 });
        COPIES.set(key, c);
      }
      if (m.userData.ownMaterial) src.dispose(); // a strip's own material: the copy replaces it
      return c;
    };
    m.material = Array.isArray(m.material) ? m.material.map(swap) : swap(m.material);
    m.userData.ghost = true;
    m.userData.ownMaterial = false; // the copies are shared through the cache
    m.castShadow = false;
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
  /** Every model asked for so far has arrived (or failed). */
  async settled(): Promise<void> { await Promise.all(this.loading.values()); }

  private async load(name: ModelName): Promise<void> {
    const url = MODEL_URLS[name];
    try {
      if (!url) throw new Error(`no ${name}.glb in 40-vote-on-proposals/models`);
      const gltf = await this.loader.loadAsync(url);
      this.loaded.set(name, normalise(gltf.scene, MODELS[name]));
      this.onLoad(name);
    } catch (e) { this.onError(e, name); }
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
    m.castShadow = true; m.receiveShadow = true;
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
  m.castShadow = true; m.receiveShadow = true;
  return m;
}
function post(r: number, h: number, color: string, x = 0, z = 0): Mesh {
  const m = new Mesh(new CylinderGeometry(r, r, h, 6), matte(color));
  m.position.set(x, h / 2, z);
  m.castShadow = true;
  return m;
}
function group(...parts: Object3D[]): Group { const g = new Group(); g.add(...parts); return g; }

/** A slab of the shape's size, its top `h` above the ground, with a skirt down so a slope does not show under it. */
function slab(w: number, d: number, h: number, color: string, shape: Shape): Mesh {
  const skirt = 0.6;
  const geo = shape === "circle" ? new CylinderGeometry(w / 2, w / 2, h + skirt, 24) : new BoxGeometry(w, h + skirt, d);
  const m = new Mesh(geo, matte(color));
  m.position.y = (h - skirt) / 2;
  m.receiveShadow = true;
  return m;
}

/** The paving under the arrangements, in the board's colours (cf. 20-show-the-ground/38-choose-the-palette.ts). */
const PAVING = { plaza: "#ded9cf", skate: "#cbc5b9", lip: "#a9a397", play: "#cdb9a3", island: "#d2ccc1" };

/** An elevator head house: a glass box with a roof. */
function elevator(w: number): Group {
  const s = Math.min(w, 3);
  return group(box(s, 3, s, "#9fb8c6"), box(s + 0.3, 0.25, s + 0.3, "#4b5560", 0, 3));
}
/** A footbridge: a deck 5 m up on two piers, `len` long, with rails. */
function footbridge(len: number): Group {
  const g = group(box(len, 0.4, 3, "#b4aea4", 0, 5), box(len, 1.1, 0.06, "#6d7378", 0, 5.4, -1.45), box(len, 1.1, 0.06, "#6d7378", 0, 5.4, 1.45));
  for (const x of [-len / 2 + 0.6, len / 2 - 0.6]) g.add(box(0.6, 5, 0.6, "#8c877f", x));
  return g;
}
/** Zebra stripes on a slab (a raised crosswalk). */
function stripes(w: number, d: number, h: number): Group {
  const g = group(slab(w, d, h, "#55595e", "square"));
  for (let x = -w / 2 + 0.3; x < w / 2; x += 0.9) g.add(box(0.45, 0.02, d * 0.9, "#f2f2f2", x + 0.22, h));
  return g;
}

/** What the person sees at a point proposal: a model, an arrangement, or a parametric shape (or nothing for create-your-own). */
export function pointObject(kit: ModelKit, typeId: string, widthM: number, shape: Shape): Group {
  const t = TYPES_BY_ID.get(typeId);
  const s = Math.min(3, Math.max(0.5, widthM / (t?.defaultWidthM ?? widthM)));
  const model = (name: ModelName, scale = s, fallback?: () => Object3D): Object3D => {
    const m = kit.get(name);
    if (m) { m.scale.setScalar(scale); return m; }
    return fallback?.() ?? standIn(name, scale);
  };
  /** A model of its real size (smaller only where the drawing is too small for it), at x, z on a slab `y` up, turned. */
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
    case "add-tree": case "add-tree-lined-street": return group(model("city-tree", Math.max(1, widthM)));
    case "add-planter-boxes": return group(model("planter"));
    case "add-bench": return group(model("bench"));
    case "add-seating": {
      // a café set and its parasol per 4 m of width
      const sets = Math.max(1, Math.min(4, Math.round(widthM / 4)));
      return group(slab(widthM, widthM, 0.05, PAVING.plaza, shape), ...Array.from({ length: sets }, (_, i) => {
        const a = (i / sets) * Math.PI * 2, r = sets > 1 ? widthM * 0.25 : 0;
        const set = group(real("seating-set", 0, 0), real("parasol", 0, 0));
        set.position.set(Math.cos(a) * r, 0.05, Math.sin(a) * r);
        set.rotation.y = a;
        return set;
      }));
    }
    case "food-truck": return group(model("food-truck"));
    case "ping-pong-table": return group(slab(widthM, widthM, 0.06, PAVING.plaza, "square"), real("ping-pong", 0, 0, { y: 0.06, fit: widthM / 3 }));
    case "skate-park": return skatePark(widthM, real);
    case "add-bus-shelter": return group(model("bus-shelter"));
    case "add-bike-parking": return group(model("bike-rack"));
    case "add-citibike-station": return group(model("bike-dock"));
    case "add-intersection-lighting": return group(model("lamp", 1));
    case "add-pedestrian-signal": case "add-audible-pedestrian-signal": case "fix-signal-timing": case "extend-crossing-time": case "ban-turn-on-red":
      return group(model("traffic-light", 1));
    case "fix-dangerous-intersection": return group(ring(8, widthM / 2 - 1, () => model("cone", 1.4)), model("traffic-light", 1.2));
    case "daylight-this-corner": return group(ring(5, widthM / 3, () => model("bollard", 1)));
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
    case "playground": return group(slab(widthM, widthM, 0.06, PAVING.play, shape), real("playground", 0, 0, { y: 0.06, fit: widthM / 9 }));
    case "market-stalls": {
      // a row of stalls, about one per 3 m of width
      const n = Math.max(1, Math.min(6, Math.round(widthM / 3.2))), fit = widthM / (n * 2.9);
      return group(slab(widthM, widthM, 0.04, PAVING.plaza, shape),
        ...Array.from({ length: n }, (_, i) => real("market-stall", (i - (n - 1) / 2) * 2.9 * Math.min(1, fit), 0, { y: 0.04, fit })));
    }
    case "add-pedestrian-bridge": return footbridge(Math.max(6, widthM));
    case "add-curb-cut": case "fix-curb-cut": case "add-tactile-paving": return group(slab(widthM, widthM, 0.04, "#e0b000", shape));
    case "add-subway-elevator": case "fix-broken-elevator": return elevator(widthM);
    case "add-accessible-parking-space": return group(slab(widthM, widthM * 2, 0.03, "#1e88e5", "square"), post(0.04, 2.2, "#c8c8c8", widthM / 2, -widthM));
    case "create-your-own": return new Group();
    default: return group(slab(Math.min(widthM, 3), Math.min(widthM, 3), 0.15, t?.color ?? "#9e9e9e", shape));
  }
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
interface LanePaint { fill: string; edge?: string; dashed?: boolean; zebra?: boolean; chevrons?: boolean }
function lanePaint(typeId: string, color: string): LanePaint {
  if (/bike/.test(typeId)) return { fill: color, edge: "#f4f4f4" };
  if (/bus/.test(typeId)) return { fill: color, edge: "#f4f4f4", dashed: true };
  if (/crosswalk/.test(typeId)) return { fill: "#4d5156", zebra: true };
  if (/calming|speed/.test(typeId)) return { fill: "#5a5e63", chevrons: true };
  return { fill: color };
}
const LANE_TEXTURES = new Map<string, CanvasTexture>();
/** One tile of the strip's paint: across the strip (u, 64 px) and 4 m along it (v, 128 px), repeating along. */
function laneTexture(p: LanePaint): CanvasTexture {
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
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.wrapS = t.wrapT = RepeatWrapping;
  t.anisotropy = 4;
  LANE_TEXTURES.set(key, t);
  return t;
}

/** A line proposal as a strip of its width draped along its path, `liftM` above it, painted for its type;
 *  a tree-lined street also gets trees along it. Built in world-local metres (x east, y up, z south). */
export function laneStrip(kit: ModelKit, coords: readonly XYZ[], widthM: number, typeId: string, color: string, liftM = 0.08): Group {
  const g = new Group();
  const n = coords.length;
  if (n < 2) return g;
  const pos = new Float32Array(n * 2 * 3), uv = new Float32Array(n * 2 * 2), half = widthM / 2;
  let along = 0;
  for (let i = 0; i < n; i++) {
    const p = coords[i]!, a = coords[Math.max(0, i - 1)]!, b = coords[Math.min(n - 1, i + 1)]!;
    let dx = b[0] - a[0], dy = b[1] - a[1];
    const len = Math.hypot(dx, dy) || 1;
    dx /= len; dy /= len;
    if (i) along += Math.hypot(p[0] - coords[i - 1]![0], p[1] - coords[i - 1]![1]);
    // left and right of the direction of travel, in local metres (north = +y), then into the world (z = -y)
    const lx = p[0] - dy * half, ly = p[1] + dx * half, rx = p[0] + dy * half, ry = p[1] - dx * half;
    pos.set([lx, p[2] + liftM, -ly, rx, p[2] + liftM, -ry], i * 6);
    uv.set([0, along / 4, 1, along / 4], i * 4);
  }
  const idx: number[] = [];
  for (let i = 0; i + 1 < n; i++) { const a = 2 * i; idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  const geo = new BufferGeometry();
  geo.setAttribute("position", new BufferAttribute(pos, 3));
  geo.setAttribute("uv", new BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mat = new MeshLambertMaterial({ map: laneTexture(lanePaint(typeId, color)), side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const strip = new Mesh(geo, mat);
  strip.receiveShadow = true;
  strip.userData.ownMaterial = true;
  g.add(strip);
  if (typeId === "add-tree-lined-street") {
    let next = 4;
    along = 0;
    for (let i = 1; i < n; i++) {
      along += Math.hypot(coords[i]![0] - coords[i - 1]![0], coords[i]![1] - coords[i - 1]![1]);
      if (along < next) continue;
      next += 9;
      const model = kit.get("city-tree");
      model?.scale.setScalar(STREET_TREE_CROWN_M);
      const tree = model ?? standIn("city-tree", STREET_TREE_CROWN_M);
      const p = coords[i]!;
      tree.position.set(p[0], p[2], -p[1]);
      g.add(tree);
    }
  }
  return g;
}
