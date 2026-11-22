// The trees: every crown step 15 found in the 2021 LiDAR canopy, drawn 85 % (TREE_SCALE) as tall and wide as
// measured, and the census trees beyond the scan's box sized from their trunks. Up close,
// City Edit's own tree models (five variants, a variant and a turn per tree seeded by its
// position, instanced in 150 m chunks the camera culls, each chunk at the originals under
// 100 m from the camera, the medium models to 300 m, crowns to 1.2 km, nothing beyond); from further off, two instanced meshes
// (trunks, crowns): crowns in the models' canopy green covering half their samples (alpha
// to coverage: drawn with the opaque, no sorting), so the ground shows between them and
// the change of look at the switch does not pop; conifers keep dull green crowns of their own.
// The models keep their shape; their canopies are quieted toward sage and their trunks toward a
// warm grey-brown (38-choose-the-palette), and the far crowns follow.
// Every trunk is closed and its foot sunk TRUNK_SINK_M into the ground, so a slope never shows under it.
import { Box3, BufferGeometry, Color, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group, IcosahedronGeometry, InstancedMesh, type Material, Matrix4, type Mesh, MeshLambertMaterial, Object3D, Vector3 } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { z } from "zod";
import type { TreeRow, treesTableSchema } from "./15-read-the-data-files";
import { palette } from "./38-choose-the-palette";

export type { TreeRow };

/** How far every trunk's foot goes below the ground under the tree (m). */
export const TRUNK_SINK_M = 0.2;

/** Every tree is drawn this much of its measured (or estimated) height and crown, so the trees read a little
 *  smaller than life and leave the ground and the drawings room (Eric, 2026-11-01: "make the trees a little smaller").
 *  One factor for the models, the far crowns and the census trees alike, so nothing pops at a level-of-detail switch. */
export const TREE_SCALE = 0.85;

/** Tree size from trunk diameter (inches): a 4" sapling is ~5 m, a 24" oak ~16 m (census trees, outside the scan),
 *  drawn TREE_SCALE of that. */
export function treeSize(dbhIn: number): { heightM: number; crownM: number; trunkM: number } {
  const heightM = Math.max(3, Math.min(24, 2.5 + 0.55 * dbhIn)) * TREE_SCALE;
  return { heightM, crownM: 0.32 * heightM, trunkM: Math.max(0.08, (dbhIn * 0.0254) / 2) };
}

const CONIFERS = /^(pinus|picea|taxus|juniperus)\b/i;
export const isConifer = (species: string | null | undefined): boolean => CONIFERS.test(species ?? "");

/** A scanned tree's shape: base on the measured ground, height and crown TREE_SCALE of the measurement, the crown at
 *  most 70 % of the height deep, trunk from the inventory's diameter or 4 % of the height. */
export function treeForm([x, y, groundZ, heightM, crownRadiusM, dbhIn, species]: TreeRow, groundAt: (x: number, y: number) => number) {
  const baseZ = groundZ ?? groundAt(x, y);
  const h = Math.max(2, heightM) * TREE_SCALE, crownR = Math.max(0.5, crownRadiusM) * TREE_SCALE;
  const depth = Math.min(2.2 * crownR, 0.7 * h);
  return { baseZ, topZ: baseZ + h, crownR, crownBottomZ: baseZ + h - depth, trunkD: dbhIn ? dbhIn * 0.0254 : 0.04 * h, conifer: isConifer(species) };
}

/** The rows of the binary trees table (trees.i16 with trees-web.json): one int16 per field per tree. */
export function treesFromTable(table: z.infer<typeof treesTableSchema>, raw: Int16Array): TreeRow[] {
  const nf = table.fields.length;
  if (raw.length !== table.count * nf) throw new Error(`trees table: ${raw.length} values, expected ${table.count} × ${nf}`);
  const [sx, sy, sg, sh, sr, sd] = table.scales;
  const val = (v: number, s: number) => (v === table.noData ? null : v * s);
  const rows: TreeRow[] = new Array(table.count);
  for (let i = 0, o = 0; i < table.count; i++, o += nf) {
    const x = raw[o]! * sx, y = raw[o + 1]! * sy;
    const species = table.species[raw[o + 6]!] ?? null;
    rows[i] = [x, y, val(raw[o + 2]!, sg), raw[o + 3]! * sh, raw[o + 4]! * sr, val(raw[o + 5]!, sd), species];
  }
  return rows;
}

/** The far crowns' colour before the models have said what green their canopy is. */
export const BARE_CROWN = new Color(palette.trees.bareCrown);

/** The two instanced meshes for the scanned crowns and the census trees (none when there are no trees); the
 *  crowns take `canopy` (the models' canopy green) for the deciduous trees. */
export function treeMeshes(scanned: TreeRow[], census: [number, number, number][], groundAt: (x: number, y: number) => number, canopy: Color = BARE_CROWN): InstancedMesh[] {
  const n = scanned.length + census.length;
  if (!n) return [];
  const trunk = new InstancedMesh(new CylinderGeometry(0.35, 0.5, 1, 6), new MeshLambertMaterial({ color: palette.trees.trunk }), n);
  const crown = new InstancedMesh(new IcosahedronGeometry(1, 0),
    new MeshLambertMaterial({ color: "#ffffff", flatShading: true, opacity: 0.5, alphaToCoverage: true }), n);
  trunk.name = "trunks"; crown.name = "crowns";
  const o = new Object3D(), c = new Color(), bare = canopy, conifer = new Color(palette.trees.conifer);
  const place = (i: number, x: number, y: number, baseZ: number, topZ: number, crownBottomZ: number, crownR: number, trunkD: number, isConif: boolean) => {
    const r01 = (((x * 73856093) ^ (y * 19349663)) >>> 0) % 1000 / 1000;
    const trunkTop = crownBottomZ + 0.4 * (topZ - crownBottomZ);
    const foot = baseZ - TRUNK_SINK_M;
    o.position.set(x, (foot + trunkTop) / 2, -y); o.scale.set(trunkD, trunkTop - foot, trunkD); o.rotation.set(0, 0, 0); o.updateMatrix();
    trunk.setMatrixAt(i, o.matrix);
    o.position.set(x, (crownBottomZ + topZ) / 2, -y); o.scale.set(crownR, (topZ - crownBottomZ) / 2, crownR); o.rotation.set(0, r01 * 6.28, 0); o.updateMatrix();
    crown.setMatrixAt(i, o.matrix);
    crown.setColorAt(i, c.copy(isConif ? conifer : bare).multiplyScalar(0.9 + 0.2 * r01));
  };
  scanned.forEach((t, i) => { const f = treeForm(t, groundAt); place(i, t[0], t[1], f.baseZ, f.topZ, f.crownBottomZ, f.crownR, f.trunkD, f.conifer); });
  census.forEach(([x, y, dbh], k) => {
    const { heightM, crownM, trunkM } = treeSize(dbh), z = groundAt(x, y);
    place(scanned.length + k, x, y, z, z + heightM, z + heightM - 1.8 * crownM, crownM, 2 * trunkM, false);
  });
  trunk.instanceMatrix.needsUpdate = true; crown.instanceMatrix.needsUpdate = true;
  if (crown.instanceColor) crown.instanceColor.needsUpdate = true;
  return [trunk, crown];
}

// ── City Edit's models, up close ─────────────────────────────────────────
/** One tree model: its geometry (every part baked into one, coloured per vertex by its material) standing on
 *  y = 0 about its trunk's foot, its size in its own units, and the mean colour of its canopy. */
export interface TreeVariant { geometry: BufferGeometry; width: number; depth: number; height: number; canopy: Color }

/** How the models' colours are quieted: each canopy colour `canopyMix` of the way to `sage`, each trunk's
 *  `trunkMix` of the way to `trunk`. */
export interface TreeTone { sage: Color; canopyMix: number; trunk: Color; trunkMix: number }
export const TREE_TONE: TreeTone = { sage: new Color(palette.trees.sage), canopyMix: palette.trees.canopyMix, trunk: new Color(palette.trees.trunk), trunkMix: palette.trees.trunkMix };

/** A loaded model file baked into one variant: each mesh moved to its place and painted its material's colour,
 *  `lift` brighter (City Edit lifts the exports' dark reflectance the same way) and toned by `tone`, the trunk's
 *  foot at the origin. */
export function treeVariant(root: Object3D, lift = 1.3, tone: TreeTone = TREE_TONE): TreeVariant {
  root.updateMatrixWorld(true);
  const parts: BufferGeometry[] = [];
  const canopy = new Color(0, 0, 0);
  let leaves = 0;
  root.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    const geo = new BufferGeometry();
    for (const name of ["position", "normal"] as const) {
      const a = m.geometry.getAttribute(name);
      if (!a) continue;
      const f = new Float32Array(a.count * 3);
      for (let i = 0; i < a.count; i++) { f[3 * i] = a.getX(i); f[3 * i + 1] = a.getY(i); f[3 * i + 2] = a.getZ(i); }
      geo.setAttribute(name, new Float32BufferAttribute(f, 3));
    }
    geo.setIndex(m.geometry.index ? m.geometry.index.clone() : [...Array(geo.getAttribute("position").count).keys()]);
    geo.applyMatrix4(m.matrixWorld);
    if (!geo.getAttribute("normal")) geo.computeVertexNormals();
    windWithTheNormals(geo);
    const mat = ([] as Material[]).concat(m.material)[0] as Material & { color?: Color };
    const col = (mat.color ?? new Color("#777777")).clone().multiplyScalar(lift);
    // the canopy is whatever is greener than it is red (the trunks are brown)
    const leafy = col.g > col.r;
    col.lerp(leafy ? tone.sage : tone.trunk, leafy ? tone.canopyMix : tone.trunkMix);
    const n = geo.getAttribute("position").count, rgb = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) rgb.set([col.r, col.g, col.b], 3 * i);
    geo.setAttribute("color", new Float32BufferAttribute(rgb, 3));
    if (leafy) { canopy.add(col.clone().multiplyScalar(n)); leaves += n; }
    parts.push(geo);
  });
  const geometry = mergeGeometries(parts, false);
  if (!geometry) throw new Error("a tree model with no meshes");
  const pos = geometry.getAttribute("position");
  let minY = Infinity;
  for (let i = 0; i < pos.count; i++) minY = Math.min(minY, pos.getY(i));
  // the trunk's foot: the mean of the vertices in the lowest 20 cm
  let fx = 0, fz = 0, k = 0;
  for (let i = 0; i < pos.count; i++) if (pos.getY(i) < minY + 0.2) { fx += pos.getX(i); fz += pos.getZ(i); k++; }
  geometry.translate(-fx / k, -minY, -fz / k);
  geometry.computeBoundingBox();
  const b = geometry.boundingBox!;
  return { geometry, width: b.max.x - b.min.x, depth: b.max.z - b.min.z, height: b.max.y, canopy: leaves ? canopy.multiplyScalar(1 / leaves) : BARE_CROWN.clone() };
}

/** City Edit's decimated trunks (the -low and -medium files) wind about a third of their faces inside out; its
 *  double-sided materials hide that, but the lighting still takes such a face for a back face. The exports' normals
 *  still point out, so each face winds the way its vertices' normals say. */
export function windWithTheNormals(geo: BufferGeometry): void {
  const pos = geo.getAttribute("position"), nor = geo.getAttribute("normal"), idx = geo.index;
  if (!idx) return;
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), n = new Vector3(), m = new Vector3();
  for (let t = 0; t + 2 < idx.count; t += 3) {
    const i = idx.getX(t), j = idx.getX(t + 1), k = idx.getX(t + 2);
    a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, j).sub(a); c.fromBufferAttribute(pos, k).sub(a);
    n.fromBufferAttribute(nor, i).add(m.fromBufferAttribute(nor, j)).add(m.fromBufferAttribute(nor, k));
    if (b.cross(c).dot(n) < 0) { idx.setX(t + 1, k); idx.setX(t + 2, j); }
  }
  idx.needsUpdate = true;
}

/** The mean canopy colour of the variants (the far crowns take it, so the switch at 400 m does not pop). */
export function canopyOf(variants: TreeVariant[]): Color {
  if (!variants.length) return BARE_CROWN.clone();
  const c = new Color(0, 0, 0);
  for (const v of variants) c.add(v.canopy);
  return c.multiplyScalar(1 / variants.length);
}

const hash = (x: number, y: number, k = 1) => ((((x * 73856093) ^ (y * 19349663 * k)) >>> 0) % 1000) / 1000;

/** The models at two levels of detail, the same five variants in the same order: City Edit's originals and their
 *  `-medium` decimations. */
export interface TreeLevels { full: TreeVariant[]; medium: TreeVariant[] }
export type TreeLevel = "full" | "medium" | "crowns";
/** Per chunk, by its distance from the camera: the originals nearer than fullM, the medium models nearer than
 *  mediumM, crowns beyond; a chunk changes level only once it is `hysteresis` past the line, so it does not flicker. */
export const TREE_LOD = { fullM: 100, mediumM: 300, hysteresis: 0.1 }; // Eric 2026-10-24: lower fidelity sooner

/** A modelled tree as it stands: its foot, its height, its crown's radius and the crown's lowest point (local metres,
 *  heights in world metres). */
export interface PlacedTree { x: number; y: number; baseZ: number; h: number; crownR: number; crownBottomZ: number }
const NOTHING = new Matrix4().makeScale(0, 0, 0);

/** One chunk of trees: a group per level (an instanced mesh per variant, or the crowns), its box, its level now. */
export interface TreeChunk { group: Group; levels: Record<TreeLevel, Group>; box: Box3; level: TreeLevel; trees: number }

/** The level a chunk at `distanceM` from the camera should draw, given the level it draws now. */
export function levelFor(distanceM: number, now: TreeLevel, lod = TREE_LOD): TreeLevel {
  const near = (m: number, finer: boolean) => distanceM < m * (finer ? 1 + lod.hysteresis : 1 - lod.hysteresis);
  if (near(lod.fullM, now === "full")) return "full";
  if (near(lod.mediumM, now !== "crowns")) return "medium";
  return "crowns";
}

/** Trees in chunks `chunkM` square. Riverside holds deciduous models at two LODs and crowns at distance;
 *  the allModels option includes conifers and keeps the same models at every visible distance.
 *  A tree's variant and turn are chosen by its position (stable across loads); each model is scaled to the
 *  measured height and crown, its foot sunk TRUNK_SINK_M. Conifers keep their own crowns (treeMeshes). Matte, both
 *  sides of a face drawn as City Edit draws them; they cast no shadow. */
export class TreeChunks extends Group {
  readonly chunks: TreeChunk[] = [];
  /** Every instanced mesh with the trees its instances are, in order, and the matrices of those left out. */
  private readonly instances: { mesh: InstancedMesh; trees: PlacedTree[]; kept: Map<number, Matrix4> }[] = [];
  constructor(scanned: TreeRow[], census: [number, number, number][], groundAt: (x: number, y: number) => number,
    levels: TreeLevels, canopy: Color = BARE_CROWN, readonly chunkM = 150, readonly options: { allModels?: boolean } = {}) {
    super();
    this.name = "models";
    const n = Math.min(levels.full.length, levels.medium.length);
    if (!n) return;
    type Placed = { x: number; y: number; baseZ: number; h: number; crownR: number; crownBottomZ: number; turn: number; tint: number; variant: number };
    const byChunk = new Map<string, Placed[]>();
    const add = (p: Placed) => {
      const key = `${Math.floor(p.x / chunkM)},${Math.floor(p.y / chunkM)}`;
      (byChunk.get(key) ?? byChunk.set(key, []).get(key)!).push(p);
    };
    for (const t of scanned) {
      const f = treeForm(t, groundAt);
      if (f.conifer && !options.allModels) continue;
      add({ x: t[0], y: t[1], baseZ: f.baseZ, h: f.topZ - f.baseZ, crownR: f.crownR, crownBottomZ: f.crownBottomZ, turn: hash(t[0], t[1]), tint: hash(t[0], t[1], 3), variant: Math.floor(hash(t[0], t[1], 7) * n) % n });
    }
    for (const [x, y, dbh] of census) {
      const { heightM, crownM } = treeSize(dbh), z = groundAt(x, y);
      add({ x, y, baseZ: z, h: heightM, crownR: crownM, crownBottomZ: z + heightM - 1.8 * crownM, turn: hash(x, y), tint: hash(x, y, 3), variant: Math.floor(hash(x, y, 7) * n) % n });
    }
    const paint = new MeshLambertMaterial({ vertexColors: true, side: DoubleSide, flatShading: !!options.allModels });
    const crownGeo = new IcosahedronGeometry(1, 0);
    const crownMat = new MeshLambertMaterial({ color: "#ffffff", flatShading: true, opacity: 0.5, alphaToCoverage: true });
    const o = new Object3D(), c = new Color();
    for (const trees of byChunk.values()) {
      const levelsOf: Record<TreeLevel, Group> = { full: new Group(), medium: new Group(), crowns: new Group() };
      for (const level of (options.allModels ? ["full"] as const : ["full", "medium"] as const)) {
        levelsOf[level].name = level;
        for (let vi = 0; vi < n; vi++) {
          const mine = trees.filter((t) => t.variant === vi);
          if (!mine.length) continue;
          const v = levels[level][vi]!;
          const mesh = new InstancedMesh(v.geometry, paint, mine.length);
          mesh.name = `tree-${level}`;
          mine.forEach((t, i) => {
            const sy = (t.h + TRUNK_SINK_M) / v.height;
            // as wide as the measured crown, but never so squashed or stretched that the model stops reading as a tree
            const sxz = Math.min(1.6 * sy, Math.max(0.6 * sy, (2 * t.crownR) / Math.max(v.width, v.depth)));
            o.position.set(t.x, t.baseZ - TRUNK_SINK_M, -t.y); o.scale.set(sxz, sy, sxz); o.rotation.set(0, t.turn * Math.PI * 2, 0); o.updateMatrix();
            mesh.setMatrixAt(i, o.matrix);
            mesh.setColorAt(i, c.setScalar(0.88 + 0.24 * t.tint));
          });
          mesh.instanceMatrix.needsUpdate = true;
          if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
          mesh.computeBoundingSphere();
          this.instances.push({ mesh, trees: mine, kept: new Map() });
          levelsOf[level].add(mesh);
        }
      }
      if (!options.allModels) {
        const crowns = new InstancedMesh(crownGeo, crownMat, trees.length);
        crowns.name = "crowns";
        trees.forEach((t, i) => {
          o.position.set(t.x, (t.crownBottomZ + t.baseZ + t.h) / 2, -t.y); o.scale.set(t.crownR, (t.baseZ + t.h - t.crownBottomZ) / 2, t.crownR);
          o.rotation.set(0, t.turn * 6.28, 0); o.updateMatrix();
          crowns.setMatrixAt(i, o.matrix);
          crowns.setColorAt(i, c.copy(canopy).multiplyScalar(0.9 + 0.2 * t.tint));
        });
        crowns.instanceMatrix.needsUpdate = true;
        if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
        crowns.computeBoundingSphere();
        this.instances.push({ mesh: crowns, trees, kept: new Map() });
        levelsOf.crowns.name = "crowns";
        levelsOf.crowns.add(crowns);
      }
      const group = new Group();
      group.name = "tree-chunk";
      group.add(levelsOf.full, levelsOf.medium, levelsOf.crowns);
      levelsOf.full.visible = !!options.allModels;
      levelsOf.medium.visible = false;
      levelsOf.crowns.visible = !options.allModels;
      const box = new Box3();
      for (const t of trees) box.expandByPoint(new Vector3(t.x, t.baseZ, -t.y)).expandByPoint(new Vector3(t.x, t.baseZ + t.h, -t.y));
      this.chunks.push({ group, levels: levelsOf, box, level: options.allModels ? "full" : "crowns", trees: trees.length });
      this.add(group);
    }
  }

  /** Leave out the trees `drop` picks, at every level (their instances drawn as nothing; the first view's roadbed, 36),
   *  or put every tree back (null). Returns how many trees are left out. */
  leaveOut(drop: ((t: PlacedTree) => boolean) | null): number {
    const out = new Set<PlacedTree>();
    for (const e of this.instances) {
      for (const [i, m] of e.kept) e.mesh.setMatrixAt(i, m);
      e.kept.clear();
      if (drop) e.trees.forEach((t, i) => {
        if (!drop(t)) return;
        const m = new Matrix4();
        e.mesh.getMatrixAt(i, m);
        e.kept.set(i, m);
        e.mesh.setMatrixAt(i, NOTHING);
        out.add(t);
      });
      e.mesh.instanceMatrix.needsUpdate = true;
    }
    return out.size;
  }

  /** Show each chunk at the level its distance from the camera calls for; true when any chunk changed. */
  update(camera: Vector3, lod = TREE_LOD): boolean {
    if (this.options.allModels) return false;
    let changed = false;
    for (const ch of this.chunks) {
      const level = levelFor(ch.box.distanceToPoint(camera), ch.level, lod);
      if (level === ch.level) continue;
      ch.levels[ch.level].visible = false;
      ch.levels[level].visible = true;
      ch.level = level;
      changed = true;
    }
    return changed;
  }
}

/** The up-close trees (see TreeChunks). */
export function modelledTrees(scanned: TreeRow[], census: [number, number, number][], groundAt: (x: number, y: number) => number,
  levels: TreeLevels, chunkM = 150, canopy: Color = BARE_CROWN, options: { allModels?: boolean } = {}): TreeChunks {
  return new TreeChunks(scanned, census, groundAt, levels, canopy, chunkM, options);
}
