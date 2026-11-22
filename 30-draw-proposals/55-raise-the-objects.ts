// Every drawing shown stands on the map as a low-poly object (40-vote-on-proposals'
// catalogue): a placed shape's model at its centre, turned with it and scaled to its
// size; a line's lane strip draped along its path. Each object meets the ground by what it
// stands on. Furniture on feet (a table's pedestals, a bench's legs, a tree's trunk) settles
// to the lowest ground under its feet, so on a slope no foot floats and the uphill ones go a
// little into the bank, but never more than MAX_SINK_M below the ground at its centre. A
// pad or slab (a court, a pit, a plaza: feet wider than PAD_M) never sinks: it stands at the
// ground at its centre, with a skirt of its own material run down to its lowest corner
// (cut and fill, at most MAX_SKIRT_M). A soft area (a meadow, a lawn, a dog run: 15's DRAPED)
// neither settles nor skirts: its ground is draped on the terrain vertex by vertex and each
// thing on it (a flower, a table, a bench) settles at its own feet. What is wider than a pad but stands on no slab
// is no pad (Morwenna, 2026-11-20: a row of market stalls stood level on a grey wedge, its uphill end in the hill):
// an arrangement of separate things (15's ARRANGED) stands each at its own feet, as on a soft area, and one long
// thing on legs or wheels (a food truck, a bus shelter, a swing set) leans with the ground under its feet, at most
// MAX_LEAN_DEG, and settles as furniture does. Two pads at one height would fight for depth where they overlap, so
// each stands a few millimetres up by its drawing's id (padLiftOf). The objects take the tiers' look (greyed in
// the neighbourhood) and the scene's light, but cast and take no shadow, and nothing is
// drawn under them (Eric, 2026-11-01: "don't put shadows on them"). The selection and the
// drawing under the pointer stay where they stand: the overlay's outline and the selection
// box mark them (Eric: hovering "should not" pop an object off the ground). The selection
// carries the only drawing label: its name and net votes. Ghosts, translucent at 55 % and
// at full colour, are the same objects standing on the ground (no slab of their colour under
// them, 2026-11-04) until they are placed: the placement to come under the cursor (red where
// it is refused), a drawing waiting for its author's +, and the path being pressed out. A
// placed drawing stands opaque and whole even where the view shows it faint. Another person's
// placement under way (75's live ghosts) stands as the same object in translucent white, no
// colour of its type's until it is placed, from a pool of them kept per look.
// Objects are rebuilt only when what they show changes, and when a model arrives.
// A press is picked here too: the first thing under it among the drawings' objects and what
// stands on the board (scanned trees, buildings, bridges, piers), so a tree in front of a
// drawing takes the press and nothing but a drawing can be dragged.
import { Box3, BoxGeometry, BufferAttribute, BufferGeometry, DoubleSide, Group, InstancedMesh, type LOD, type Material, Matrix4, Mesh, MeshLambertMaterial, type Object3D, Quaternion, Raycaster, Vector2, Vector3 } from "three";
import { CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Ground } from "@show-the-ground/00-show-the-ground";
import { drapeOnGround } from "@show-the-ground/54-shape-the-slabs";
import { escapeHtml } from "@show-the-ground/70-lay-out-the-chrome";
import { TYPES_BY_ID, asShown, nameOf, withinLimits, type Shape } from "@vote-on-proposals/10-define-proposal-types";
import { DRAPE_LIFT_M, ModelKit, PAD_ORDER, WHITE_GHOST, footprint, laneStrip, pointObject, restyle, softGround, stackDraped, type Front } from "@vote-on-proposals/15-model-each-proposal";
import { lengthOf, netVotes, type Submission } from "@vote-on-proposals/20-describe-a-submission";
import type { DrawingTool } from "./40-keep-the-drawing-state";
import type { ShownPin } from "./57-pin-every-proposal";

/** A ghost's opacity, and its tint where the placement would be refused (City Edit's "against" red). */
const GHOST = { opacity: 0.55, refused: "#dc343b" };

/** The placement to come, under the cursor: the armed preset at its size and turn, and whether it may go there. */
export interface Ghost { typeId: string; widthM: number; shape: Shape; color: string; rotationDeg: number; x: number; y: number; ok: boolean }

/** No shadows on the objects (Eric, 2026-11-01): they neither cast the sun's nor take one. The models come from the
 *  catalogue with their shadow flags set; this clears them on the copy that stands here. */
function shadowless<T extends Object3D>(obj: T): T {
  obj.traverse((o) => { o.castShadow = false; o.receiveShadow = false; });
  return obj;
}

export { DRAPE_LIFT_M };

/** What counts as an object's feet: its geometry within this much of its lowest point (m). */
const FEET_M = 0.25;
/** The deepest an object sinks below the ground at its centre to keep its feet on a slope (m). */
export const MAX_SINK_M = 0.3;

/** Feet wider than this either way make an object a pad or slab (a court, a pit, a plaza): it stands, it does not settle (m). */
export const PAD_M = 3;
/** The deepest a pad's skirt runs down to the ground at its lowest corner (m). It reaches the ground under any slope a
 *  court or a plaza is likely to be put on: where it stopped short (at 4 m) the ground cut away under the pad's base
 *  (the streets' and the terrain's cut, 50's mask) showed through as a hole under its downhill wall and behind its
 *  uphill edge. */
export const MAX_SKIRT_M = 12;
/** How far a pad stands clear over the highest ground under it (m): the drawn ground may lie over the grid's heights
 *  an object stands by, by as much as the phone's coarser mesh (20-show-the-ground/31's PHONE_GROUND_ERROR_M, 5 cm),
 *  and a slab's top stands only 3 to 6 cm over its base. */
export const PAD_CLEAR_M = 0.05;

/** Every vertex of an object in its own frame (x, y, z flat), and the mesh that holds the lowest. */
function verticesOf(obj: Object3D): { pts: number[]; lowest: Mesh | null } {
  obj.updateMatrixWorld(true);
  const toObj = new Matrix4().copy(obj.matrixWorld).invert(), m = new Matrix4(), v = new Vector3();
  const pts: number[] = [];
  let lowest: Mesh | null = null, low = Infinity;
  obj.traverse((o) => {
    const mesh = o as Mesh;
    const pos = mesh.isMesh ? (mesh.geometry as BufferGeometry).getAttribute("position") : null;
    if (!pos) return;
    m.multiplyMatrices(toObj, mesh.matrixWorld);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m);
      pts.push(v.x, v.y, v.z);
      if (v.y < low) { low = v.y; lowest = mesh; }
    }
  });
  return { pts, lowest };
}

/** The corners of an object's feet, as (east, north) offsets in its own unturned frame: the extent of its geometry
 *  within FEET_M of its lowest point (a table's two pedestals, a tree's trunk, a court's whole slab); [] when it has
 *  no geometry. */
export function feetOf(obj: Object3D): [number, number][] {
  const { pts } = verticesOf(obj);
  const v = new Vector3();
  if (!pts.length) return [];
  let low = Infinity;
  for (let i = 1; i < pts.length; i += 3) low = Math.min(low, pts[i]!);
  const box = new Box3();
  for (let i = 0; i < pts.length; i += 3) if (pts[i + 1]! <= low + FEET_M) box.expandByPoint(v.set(pts[i]!, 0, pts[i + 2]!));
  // three's z points south: north = -z
  return [[box.min.x, -box.min.z], [box.min.x, -box.max.z], [box.max.x, -box.min.z], [box.max.x, -box.max.z]];
}

/** Where a point object stands: the lowest ground under its feet's corners (local metres, turned clockwise from north
 *  by rotationDeg as the object is), but at most maxSinkM below the ground at its centre; at its centre when it has no
 *  feet. On a slope no foot floats; over a dip it does not drown. */
export function settleHeight(heightAt: (x: number, y: number) => number, x: number, y: number, feet: [number, number][], rotationDeg: number, maxSinkM = MAX_SINK_M): number {
  const turn = (rotationDeg * Math.PI) / 180;
  let low = Infinity;
  for (const [dx, dy] of feet) {
    const h = heightAt(x + dx * Math.cos(turn) + dy * Math.sin(turn), y - dx * Math.sin(turn) + dy * Math.cos(turn));
    if (Number.isFinite(h)) low = Math.min(low, h);
  }
  const centre = heightAt(x, y);
  if (!Number.isFinite(low)) return centre;
  return Number.isFinite(centre) ? Math.max(low, centre - maxSinkM) : low;
}

/** Whether feet are a pad's or a slab's (wider than PAD_M either way) rather than furniture's. */
export function isPad(feet: [number, number][]): boolean {
  if (!feet.length) return false;
  const xs = feet.map((f) => f[0]), ys = feet.map((f) => f[1]);
  return Math.max(...xs) - Math.min(...xs) > PAD_M || Math.max(...ys) - Math.min(...ys) > PAD_M;
}

/** How a point object stands: its base height, and how deep a pad's skirt runs below it (0 for furniture). */
export interface Stance { y: number; skirtM: number }

/** How many points across a pad's footprint are read for its ground: the corners, the edges' middles and what lies
 *  between (a hump on an edge, a ridge across the middle, is no corner). */
const PAD_SAMPLES = 5;

/** Where a point object stands (local metres, turned clockwise from north by rotationDeg). A pad (a court, a plaza, a
 *  stage) stands on a plinth: its top at the highest ground under its footprint, so no part of it is in the hill, its
 *  skirt (the plinth's wall) down to the lowest ground, at most MAX_SKIRT_M. Where the ground falls more than that
 *  under it, the pad stays MAX_SKIRT_M over the lowest ground, never lower than the ground at its centre, and its
 *  uphill end goes into the hill (Morwenna, 2026-11-20: "some things disappear into the hill"). Furniture on feet
 *  settles by them (settleHeight). */
export function standOn(heightAt: (x: number, y: number) => number, x: number, y: number, feet: [number, number][], rotationDeg: number): Stance {
  if (!isPad(feet)) return { y: settleHeight(heightAt, x, y, feet, rotationDeg), skirtM: 0 };
  const turn = (rotationDeg * Math.PI) / 180;
  const xs = feet.map((f) => f[0]), ys = feet.map((f) => f[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  let low = Infinity, high = -Infinity;
  for (let i = 0; i < PAD_SAMPLES; i++) for (let j = 0; j < PAD_SAMPLES; j++) {
    const dx = x0 + ((x1 - x0) * i) / (PAD_SAMPLES - 1), dy = y0 + ((y1 - y0) * j) / (PAD_SAMPLES - 1);
    const h = heightAt(x + dx * Math.cos(turn) + dy * Math.sin(turn), y - dx * Math.sin(turn) + dy * Math.cos(turn));
    if (!Number.isFinite(h)) continue;
    low = Math.min(low, h); high = Math.max(high, h);
  }
  const centre = heightAt(x, y);
  if (!Number.isFinite(low)) return { y: centre, skirtM: 0 };
  const top = Math.min(high, low + MAX_SKIRT_M);
  const at = (Number.isFinite(centre) ? Math.max(centre, top) : top) + PAD_CLEAR_M;
  return { y: at, skirtM: Math.min(MAX_SKIRT_M, Math.max(0, at - low)) };
}

/** The steepest a long thing on legs or wheels leans with the ground (degrees): about a 21 % grade. */
export const MAX_LEAN_DEG = 12;
/** How a long thing leans: its base height, and the ground's rise per metre toward its own east and its own north
 *  (its frame before it is turned). */
export interface Lean { y: number; east: number; north: number }

/** Where one long thing on legs or wheels stands and how it leans (local metres, turned clockwise from north): the
 *  plane that best fits the ground under its feet's corners, no steeper than MAX_LEAN_DEG; on it, it settles as
 *  furniture does (no foot floats; at most maxSinkM into the ground). Upright where it has fewer than three feet. */
export function leanOn(heightAt: (x: number, y: number) => number, x: number, y: number, feet: [number, number][], rotationDeg: number, maxSinkM = MAX_SINK_M): Lean {
  const turn = (rotationDeg * Math.PI) / 180;
  const pts = feet.map(([dx, dy]) => ({ dx, dy, h: heightAt(x + dx * Math.cos(turn) + dy * Math.sin(turn), y - dx * Math.sin(turn) + dy * Math.cos(turn)) })).filter((p) => Number.isFinite(p.h));
  if (pts.length < 3) return { y: settleHeight(heightAt, x, y, feet, rotationDeg, maxSinkM), east: 0, north: 0 };
  const n = pts.length, mx = pts.reduce((s, p) => s + p.dx, 0) / n, my = pts.reduce((s, p) => s + p.dy, 0) / n, mh = pts.reduce((s, p) => s + p.h, 0) / n;
  let sxx = 0, syy = 0, sxy = 0, sxh = 0, syh = 0;
  for (const p of pts) { const u = p.dx - mx, v = p.dy - my, w = p.h - mh; sxx += u * u; syy += v * v; sxy += u * v; sxh += u * w; syh += v * w; }
  const det = sxx * syy - sxy * sxy;
  let east = det > 1e-9 ? (sxh * syy - syh * sxy) / det : sxx > 1e-9 ? sxh / sxx : 0;
  let north = det > 1e-9 ? (syh * sxx - sxh * sxy) / det : syy > 1e-9 ? syh / syy : 0;
  const steep = Math.hypot(east, north), most = Math.tan((MAX_LEAN_DEG * Math.PI) / 180);
  if (steep > most) { east *= most / steep; north *= most / steep; }
  // on the leaning plane: the lowest ground under a foot, at most maxSinkM under the feet's mean
  const over = pts.map((p) => p.h - east * p.dx - north * p.dy);
  const mean = over.reduce((s, v) => s + v, 0) / n;
  return { y: Math.max(Math.min(...over), mean - maxSinkM), east, north };
}

/** How a point object meets the ground: a `pad` (a slab, a deck, a floor) level at its centre's ground on a skirt;
 *  `apart` (a soft area, an arrangement), each thing on it at its own feet; one long thing on legs or wheels `lean`s
 *  with the ground; anything narrower than a pad `settle`s on its feet. */
export type Footing = "pad" | "apart" | "lean" | "settle";
/** How far a pad stands over the ground at its centre by its drawing's id (m, at most 2 cm): two pads at one height
 *  (two courts, a plaza over a spray pad) then never share a depth, and the same one shows on top from every side. */
export function padLiftOf(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return ((h >>> 0) / 4294967295) * 0.02;
}
/** Shoe a built point object (15's pointObject): find its feet and how it meets the ground, hang a pad's skirt, and,
 *  for a placed drawing (`id`), give its draped ground its place in the draw order and a pad its own small lift. Being
 *  wider than PAD_M makes a pad only of what stands on a filled base: a kind whose ground is cut out under it
 *  (solidFootprint) or an object with a slab in it. */
export function footed<T extends Object3D>(body: T, typeId: string, id?: string): T {
  const apart = !!body.userData.drapes || !!body.userData.pieces;
  const feet = apart ? [] : feetOf(body);
  let slab = solidFootprint(typeId);
  if (!slab) body.traverse((o) => { if (o.userData.slab) slab = true; });
  const footing: Footing = apart ? "apart" : !isPad(feet) ? "settle" : slab ? "pad" : "lean";
  body.userData.feet = feet;
  body.userData.footing = footing;
  if (footing === "pad") {
    body.add(padSkirt(body, feet));
    if (id) body.userData.liftM = padLiftOf(id);
    // drawn after the draped surfaces, which write no depth: the pad shows over them, whatever their heights
    body.traverse((o) => { if ((o as Mesh).isMesh && !o.userData.draped) o.renderOrder = PAD_ORDER; });
  }
  if (id) stackDraped(body, id);
  return body;
}

/** One box for every pad's skirt: a unit cube hanging from y = 0, scaled to the pad and its depth. */
let skirtBox: BoxGeometry | null = null;

/** A pad's skirt: a wall of the pad's own material under its feet, its top at the pad's base, 1 cm inside its edges so
 *  it never fights the slab's own sides; its depth is set where the pad stands (scale.y). */
export function padSkirt(obj: Object3D, feet: [number, number][]): Mesh {
  skirtBox ??= new BoxGeometry(1, 1, 1).translate(0, -0.5, 0);
  const { lowest } = verticesOf(obj);
  const xs = feet.map((f) => f[0]), ys = feet.map((f) => f[1]);
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  // a Blender model's material reads vertex colours, which the box has none of (it drew black under the bandshell on a
  // slope, 11/3): such a pad gets a plain matte skirt instead
  const mat = lowest?.material as (Material & { vertexColors?: boolean }) | undefined;
  const skirt = new Mesh(skirtBox, mat && !mat.vertexColors ? mat : new MeshLambertMaterial({ color: "#8f8a80" }));
  skirt.name = "skirt";
  skirt.position.set((x0 + x1) / 2, 0, -(y0 + y1) / 2);
  skirt.scale.set(Math.max(0.01, x1 - x0 - 0.02), 0.01, Math.max(0.01, y1 - y0 - 0.02));
  skirt.userData.shared = true; // the box and the pad's material belong to others
  return skirt;
}

/** A point drawing's object as a ghost: its model or shape, translucent (or all red), standing on the ground; no slab of
 *  its type's colour under it (Eric, 2026-11-04: "clean it from all the assets"), but for an object with no body of its
 *  own (create-your-own), whose footprint is all there is to see. */
function ghostOf(kit: ModelKit, g: Omit<Ghost, "x" | "y" | "rotationDeg"> & { within?: boolean }): Group {
  const body = footed(pointObject(kit, g.typeId, g.widthM, g.shape, g.within), g.typeId);
  const soft = !!body.userData.drapes, feet = body.userData.feet as [number, number][];
  // a soft area's footprint is its draped ground (one of the type's colour where it has none of its own)
  if (!soft && !body.children.length) body.add(footprint(g.widthM, g.shape, g.color));
  else if (!body.children.some((c) => c.userData.drape)) body.add(softGround(g.widthM, g.shape, g.color));
  restyle(body, g.ok ? { opacity: GHOST.opacity } : { opacity: GHOST.opacity, tint: GHOST.refused });
  const obj = new Group();
  obj.add(shadowless(body));
  obj.userData.feet = feet;
  obj.userData.footing = body.userData.footing;
  return obj;
}

/** One draw for each repeated piece of a placed object: the meshes under `obj` that share a geometry and a material (a
 *  community garden's raised beds, a rain garden's or a meadow's tufts, a fence's posts) become one instanced mesh, each
 *  instance where its mesh stood relative to `obj`. Run once the object stands and its pieces are laid on the ground.
 *  Left alone: what is laid or shaped one by one (a draped ground, a following body, a skirt) and a tree's levels of
 *  detail. Production's gardens drew 643 of the first view's 1,301 calls, one per piece (2026-11-21). */
export function instanceRepeats(obj: Object3D): void {
  obj.updateMatrixWorld(true);
  const groups = new Map<string, Mesh[]>();
  const visit = (o: Object3D): void => {
    if ((o as LOD).isLOD || !o.visible) return; // each level shows on its own; what is hidden stays hidden, as it is
    const m = o as Mesh;
    if (m.isMesh && !(m as InstancedMesh).isInstancedMesh && !m.userData.drape && !m.userData.follow && !m.userData.ghost && m.name !== "skirt" && !Array.isArray(m.material)) {
      // a mirrored piece apart: three.js winds an instanced mesh's faces by its own matrix, not each instance's
      const mirrored = m.matrixWorld.determinant() < 0;
      const key = `${m.geometry.uuid}|${(m.material as Material).uuid}|${m.renderOrder}|${mirrored}`;
      const list = groups.get(key) ?? [];
      list.push(m);
      groups.set(key, list);
    }
    for (const c of o.children) visit(c);
  };
  for (const c of obj.children) visit(c);
  const toObj = new Matrix4().copy(obj.matrixWorld).invert(), rel = new Matrix4();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const first = list[0]!;
    const inst = new InstancedMesh(first.geometry, first.material as Material, list.length);
    inst.name = `${first.name || "piece"}-instanced`;
    inst.renderOrder = first.renderOrder;
    // disposed as its pieces would have been (a model's shared geometry is flagged so); no piece's placement data, and
    // layOnGround passes it by (its pieces were laid already; an object laid somewhere new is built again)
    inst.userData = { ...(first.userData.shared ? { shared: true } : {}), ...(first.userData.ownMaterial ? { ownMaterial: true } : {}), instanced: true };
    list.forEach((m, i) => inst.setMatrixAt(i, rel.multiplyMatrices(toObj, m.matrixWorld)));
    inst.instanceMatrix.needsUpdate = true;
    for (const m of list) m.removeFromParent();
    obj.add(inst);
    inst.computeBoundingBox();
    inst.computeBoundingSphere();
  }
}

/** Keep only each level-of-detail object's nearest level (a proposal's tree, 15's cityTree): what is merged into one
 *  body must be one shape. */
function nearestLevelsOnly(root: Object3D): void {
  const lods: LOD[] = [];
  root.traverse((o) => { if ((o as LOD).isLOD) lods.push(o as LOD); });
  for (const lod of lods) {
    for (const level of lod.levels.slice(1)) lod.remove(level.object); // shared with the kit: not disposed
    lod.levels.length = Math.min(1, lod.levels.length);
  }
}

/** Another person's placement under way (75's live ghosts): the type's object in translucent white, no colour of the
 *  type's anywhere and no shadow, over no footprint of its own (75 draws a white outline under it). Null for a route (75
 *  draws its strip), for create-your-own (nothing stands) and while the model loads (the white outline alone shows
 *  meanwhile, never a stand-in). */
export function whiteGhostOf(kit: ModelKit, typeId: string, widthM: number, shape: Shape): Group | null {
  if (TYPES_BY_ID.get(typeId)?.kind === "line") return null;
  const body = pointObject(kit, typeId, widthM, shape);
  nearestLevelsOnly(body); // a tree's ghost is its original, merged once, not its three levels of detail together
  let standIn = false, meshes = 0;
  body.traverse((o) => { if (o.userData.standIn) standIn = true; if ((o as Mesh).isMesh) meshes++; });
  if (standIn || !meshes) { dispose(body); return null; }
  const heightM = new Box3().setFromObject(body).max.y;
  const soft = !!body.userData.drapes, pieces = !!body.userData.pieces;
  const feet = soft || pieces ? [] : feetOf(body);
  let slab = solidFootprint(typeId);
  if (!slab) body.traverse((o) => { if (o.userData.slab) slab = true; });
  const footing: Footing = soft || pieces ? "apart" : !isPad(feet) ? "settle" : slab ? "pad" : "lean";
  restyle(body, WHITE_GHOST);
  const obj = new Group();
  obj.name = "white-ghost";
  // a soft area's ground stays apart, to be draped where it stands; the rest merges and stands as one on it
  const grounds = soft ? body.children.filter((c) => c.userData.drape) : [];
  for (const m of grounds) body.remove(m);
  const one = grounds.length && !body.children.length ? null : mergedInto(body);
  if (!one && !grounds.length) { dispose(body); return null; }
  if (one) {
    if (soft || pieces) one.userData.follow = true; // its flowers, tables or stalls follow the ground under each of them (layOnGround)
    obj.add(one);
  }
  if (grounds.length) obj.add(...grounds); // add() with no argument logs an error in three.js
  if (soft) obj.userData.drapes = true;
  if (pieces) obj.userData.pieces = true;
  obj.userData.footing = footing;
  if (footing === "pad") {
    const skirt = padSkirt(body, feet); // apart: its depth is set where it stands
    skirt.userData.ghost = true;
    obj.add(skirt);
  }
  dispose(body); // the parts' own geometry: the merged copy replaces it
  shadowless(obj);
  obj.userData.feet = feet;
  obj.userData.heightM = heightM; // how tall it stands (75 lifts the plate clear of it)
  return obj;
}

/** An object's meshes merged into one mesh (a ghost's parts all wear the one white material, so one draw call stands
 *  for a model of many parts): each part's shape (position and normal, as plain floats: the models' are quantized, and
 *  metres would overflow them) in the object's own frame, its faces turned back out where a part is mirrored, under its
 *  material (double-sided if any part is). Null when it has no meshes or they cannot be merged. */
function mergedInto(root: Object3D): Mesh | null {
  root.updateMatrixWorld(true);
  const toRoot = new Matrix4().copy(root.matrixWorld).invert(), m = new Matrix4();
  const parts: BufferGeometry[] = [];
  let material: Material | null = null;
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.isMesh) return;
    const mat = Array.isArray(mesh.material) ? mesh.material[0]! : mesh.material;
    if (!material || mat.side === DoubleSide) material = mat;
    const src = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
    const g = new BufferGeometry();
    g.setAttribute("position", floats(src.getAttribute("position")));
    if (src.getAttribute("normal")) g.setAttribute("normal", floats(src.getAttribute("normal"))); else g.computeVertexNormals();
    if (src !== mesh.geometry) src.dispose();
    m.multiplyMatrices(toRoot, mesh.matrixWorld);
    g.applyMatrix4(m);
    if (m.determinant() < 0) turnFaces(g);
    parts.push(g);
  });
  const merged = parts.length ? mergeGeometries(parts) : null;
  for (const p of parts) p.dispose();
  if (!merged || !material) return null;
  const one = new Mesh(merged, material);
  one.name = "white-ghost-body";
  one.userData.ghost = true;
  return one;
}

/** A three-wide attribute as plain floats (a quantized one read back to its true values). */
function floats(a: BufferGeometry["attributes"][string]): BufferAttribute {
  const out = new Float32Array(a.count * 3);
  for (let i = 0; i < a.count; i++) { out[3 * i] = a.getX(i); out[3 * i + 1] = a.getY(i); out[3 * i + 2] = a.getZ(i); }
  return new BufferAttribute(out, 3);
}

/** Turn every triangle of an unindexed geometry the other way round (a mirror turned it inside out). */
function turnFaces(g: BufferGeometry): void {
  for (const a of Object.values(g.attributes) as BufferAttribute[]) {
    const n = a.itemSize, arr = a.array;
    for (let t = 0; t + 2 < a.count; t += 3) for (let k = 0; k < n; k++) {
      const i = (t + 1) * n + k, j = (t + 2) * n + k, x = arr[i]!;
      arr[i] = arr[j]!; arr[j] = x;
    }
  }
}

/** The live ghosts' objects, kept per look (type, width, shape): one taken per peer placing, given back when the peer
 *  goes and handed to the next of the same look, never more than `capacity` live and idle together (an idle one of
 *  another look makes way). Models load on first use, like a placed object's; `epoch` counts their arrivals, so what
 *  waited for one is built then, and `onArrive` is told. An object built before the latest arrival may hold a stand-in
 *  part (a court's net while its model loaded), so it is no longer `current`: given back, it is freed, not pooled, and
 *  the idle ones are freed when a model arrives. */
export class GhostObjectPool {
  private readonly pooled = new Map<string, Object3D[]>();
  /** Taken and not given back. */
  live = 0;
  /** How many models have arrived since the pool began. */
  epoch = 0;
  onArrive: () => void = () => {};

  constructor(readonly kit: ModelKit = new ModelKit(), readonly capacity = 64) {
    const before = kit.onLoad;
    kit.onLoad = (name) => { before(name); this.epoch++; this.dispose(); this.onArrive(); };
  }

  /** The pool's name for a look: two ghosts with the same key stand the same object. */
  static keyOf(typeId: string, widthM: number, shape: Shape): string { return `${typeId}|${widthM.toFixed(1)}|${shape}`; }

  /** Whether an object was built since the latest model arrived. */
  current(obj: Object3D): boolean { return obj.userData.epoch === this.epoch; }

  /** Waiting in the pool. */
  get idle(): number { let n = 0; for (const list of this.pooled.values()) n += list.length; return n; }

  /** An object of this look (pooled or built), or null while its model loads, for what stands nothing, or when full. */
  take(typeId: string, widthM: number, shape: Shape): Object3D | null {
    const key = GhostObjectPool.keyOf(typeId, widthM, shape);
    const have = this.pooled.get(key)?.pop();
    if (have) { this.live++; return have; }
    if (this.live + this.idle >= this.capacity && !this.evictOne()) return null;
    const obj = whiteGhostOf(this.kit, typeId, widthM, shape);
    if (!obj) return null;
    obj.userData.poolKey = key;
    obj.userData.epoch = this.epoch;
    this.live++;
    return obj;
  }

  /** An object back to the pool, out of the scene. */
  give(obj: Object3D): void {
    obj.removeFromParent();
    this.live = Math.max(0, this.live - 1);
    if (!this.current(obj)) { dispose(obj); return; }
    const key = obj.userData.poolKey as string;
    const list = this.pooled.get(key) ?? [];
    list.push(obj);
    this.pooled.set(key, list);
  }

  /** Free every idle object (the live ones are their holder's to give back first). */
  dispose(): void {
    for (const list of this.pooled.values()) for (const o of list) dispose(o);
    this.pooled.clear();
  }

  private evictOne(): boolean {
    for (const [key, list] of this.pooled) {
      const o = list.pop();
      if (!list.length) this.pooled.delete(key);
      if (o) { dispose(o); return true; }
    }
    return false;
  }
}

const UP = new Vector3(0, 1, 0), turnQ = new Quaternion(), leanQ = new Quaternion(), leanV = new Vector3();
/** Put a point object where it stands (local metres; turned clockwise from north, seen from above) by its footing
 *  (`footed`; an object that was not shod is a pad when its feet are wide, else furniture): a pad level at its
 *  centre's ground, its skirt hung down to the ground at its lowest corner; one long thing leaning with the ground;
 *  furniture settled on its feet; a soft area or an arrangement laid on the ground thing by thing. */
export function standAt(obj: Object3D, heightAt: (x: number, y: number) => number, x: number, y: number, rotationDeg: number): void {
  const laid = laidPartOf(obj);
  const feet = laid ? [] : (obj.userData.feet as [number, number][] | undefined) ?? [];
  const footing: Footing = laid ? "apart" : (obj.userData.footing as Footing | undefined) ?? (isPad(feet) ? "pad" : "settle");
  turnQ.setFromAxisAngle(UP, -(rotationDeg * Math.PI) / 180);
  if (footing === "lean") {
    const l = leanOn(heightAt, x, y, feet, rotationDeg);
    obj.position.set(x, l.y, -y);
    // its own up turned onto the ground's normal (its east is +x, its north −z), then the whole turned to its heading
    obj.quaternion.copy(turnQ).multiply(leanQ.setFromUnitVectors(UP, leanV.set(-l.east, 1, l.north).normalize()));
    return;
  }
  const st = standOn(heightAt, x, y, feet, rotationDeg);
  const lift = footing === "pad" ? (obj.userData.liftM as number | undefined) ?? 0 : 0;
  obj.position.set(x, st.y + lift, -y);
  obj.quaternion.copy(turnQ);
  const skirt = obj.getObjectByName("skirt");
  if (skirt) { skirt.scale.y = Math.max(0.01, st.skirtM + lift); skirt.visible = st.skirtM > 0.01; }
  if (laid) layOnGround(obj, laid, heightAt, st.y, `${x}|${y}|${rotationDeg}`);
}

/** A merged body over a soft area: each vertex as high over the ground under it as it was built over y = 0 (its heights
 *  kept from the first time), the object's base taken off; normals kept (a ghost's parts lean a little on a slope). */
function followGround(m: Mesh, place: Matrix4, heightAt: (x: number, y: number) => number, base: number, liftM: number): void {
  const pos = m.geometry.getAttribute("position");
  const rest = (m.userData.restHeights ??= Float32Array.from({ length: pos.count }, (_, i) => pos.getY(i))) as Float32Array;
  for (let i = 0; i < pos.count; i++) {
    cornerV.set(pos.getX(i), 0, pos.getZ(i)).applyMatrix4(place);
    const h = heightAt(cornerV.x, -cornerV.z);
    pos.setY(i, rest[i]! + (Number.isFinite(h) ? h - base : 0) + liftM);
  }
  pos.needsUpdate = true;
  m.geometry.computeBoundingBox();
  m.geometry.computeBoundingSphere();
}

/** The group whose things stand apart, each on the ground under it (a soft area, 15's DRAPED, or an arrangement, 15's
 *  ARRANGED), within an object, if it is one: the object itself, or the body a ghost wraps. */
function laidPartOf(obj: Object3D): Object3D | null {
  const is = (o: Object3D) => !!o.userData.drapes || !!o.userData.pieces;
  if (is(obj)) return obj;
  return obj.children.find(is) ?? null;
}

const relM = new Matrix4(), toSceneM = new Matrix4(), cornerV = new Vector3();
/** A soft area where it stands (its base `baseY`, the ground at its centre): its ground draped vertex by vertex, and
 *  each other thing on it (a flower, a table, a fence: the soft group's direct children) raised or lowered by the
 *  ground under its own feet, the way a whole object settles: the lowest under its feet's corners, at most MAX_SINK_M
 *  under the ground at their middle; one wider than a pad (a fence round it) at the ground at its middle. A live
 *  ghost's merged body (`follow`) has each vertex raised by the ground under it instead. Its parts
 *  stand in the frame the object stands in (its parent's, the scene's), unscaled and turned only about the vertical.
 *  Laid again only when it stands somewhere new (`at`). */
function layOnGround(obj: Object3D, soft: Object3D, heightAt: (x: number, y: number) => number, baseY: number, at: string): void {
  if (obj.userData.laidAt === at) return;
  obj.userData.laidAt = at;
  obj.updateMatrix();
  obj.updateMatrixWorld(true);
  const toObj = new Matrix4().copy(obj.matrixWorld).invert();
  const sceneOf = (o: Object3D) => toSceneM.multiplyMatrices(obj.matrix, relM.multiplyMatrices(toObj, o.matrixWorld));
  const base = Number.isFinite(baseY) ? baseY : 0;
  // what stands on a soft area stands on its surface, DRAPE_LIFT_M over the ground; an arrangement has no surface under it
  const lift = soft.userData.drapes || obj.userData.drapes ? DRAPE_LIFT_M : 0;
  for (const c of soft.children) {
    if (c.name === "skirt" || c.userData.instanced) continue;
    if (c.userData.drape) {
      const m = c as Mesh;
      drapeOnGround(m.geometry, heightAt, DRAPE_LIFT_M, sceneOf(m));
      continue;
    }
    if (c.userData.follow) { followGround(c as Mesh, sceneOf(c), heightAt, base, lift); continue; }
    c.userData.restY ??= c.position.y;
    const feet = (c.userData.feet ??= feetOf(c)) as [number, number][];
    if (!feet.length) { c.position.y = (c.userData.restY as number) + lift; continue; }
    const place = sceneOf(c);
    const hs: number[] = [];
    let mx = 0, my = 0;
    for (const [fx, fy] of feet) {
      cornerV.set(fx, 0, -fy).applyMatrix4(place);
      mx += cornerV.x / feet.length; my += -cornerV.z / feet.length;
      const h = heightAt(cornerV.x, -cornerV.z);
      if (Number.isFinite(h)) hs.push(h);
    }
    const mid = heightAt(mx, my);
    const h = !Number.isFinite(mid) ? (hs.length ? Math.min(...hs) : base) : isPad(feet) || !hs.length ? mid : Math.max(Math.min(...hs), mid - MAX_SINK_M);
    c.position.y = (c.userData.restY as number) + h - base + lift;
  }
}

/** A line drawing's lane strip as a ghost: translucent, draped on the ground like the strip it will become. */
function ghostStrip(kit: ModelKit, coords: Parameters<typeof laneStrip>[1], widthM: number, typeId: string, color: string): Group {
  const obj = new Group();
  obj.add(shadowless(restyle(laneStrip(kit, coords, widthM, typeId, color, DRAPE_LIFT_M), { opacity: GHOST.opacity })));
  return obj;
}

/** The board's layers (20-show-the-ground's structures) that stand up. */
const STANDING = ["trees", "buildings", "bridges", "piers"] as const;
type Standing = (typeof STANDING)[number];
/** Those a press sees through: a crown or a building never hides a drawing from it (a bench under a crown, now that
 *  objects stand on the ground; the lead, 2026-11-01). A bridge's deck or a pier still does. */
const SEE_THROUGH: ReadonlySet<string> = new Set<Standing>(["trees", "buildings"]);

/** What a press meets first: a drawing's object (its id), something standing on the board (null id), and how far. */
export interface FirstHit { id: string | null; distance: number }
/** One of a ray's hits: a drawing's object (its id), or a standing layer's mesh (null id), and how far. */
export interface RayHit { id: string | null; layer: "drawing" | Standing; distance: number }

/** What a press takes from a ray's hits: the nearest drawing, unless a bridge or a pier stands nearer (then that,
 *  with a null id: it hides what is behind it). A crown or a building never blocks a drawing and is never taken; a
 *  layer that is not shown (Layers) is not there at all. Null when the ray meets nothing a press takes or stops at. */
export function pressPick(hits: readonly RayHit[], shown: (layer: Standing) => boolean): FirstHit | null {
  for (const h of [...hits].sort((a, b) => a.distance - b.distance)) {
    if (h.layer === "drawing") return { id: h.id, distance: h.distance };
    if (!shown(h.layer) || SEE_THROUGH.has(h.layer)) continue;
    return { id: null, distance: h.distance };
  }
  return null;
}

/** Every drawing a press could mean, from a ray's hits: each drawing met (once, at its nearest hit) before a shown
 *  bridge or pier stops the ray, nearest first; crowns and buildings never stop it (the list a click opens where several
 *  overlap, 00; overlap-copy, 2026-11-03). */
export function pressPicks(hits: readonly RayHit[], shown: (layer: Standing) => boolean): FirstHit[] {
  const out: FirstHit[] = [];
  for (const h of [...hits].sort((a, b) => a.distance - b.distance)) {
    if (h.layer === "drawing") { if (h.id && !out.some((o) => o.id === h.id)) out.push({ id: h.id, distance: h.distance }); continue; }
    if (!shown(h.layer) || SEE_THROUGH.has(h.layer)) continue;
    break;
  }
  return out;
}

/** The kinds whose object stands on a filled base: a slab or pad (the courts, the skate park, the plazas, the curb and
 *  crossing slabs, the overlook and the launch), a deck (the bandshell, the amphitheater's tiers) or a building's floor
 *  (the kiosk, the comfort station, the elevator). The ground under such a base is cut out (40-drape-the-ortho's
 *  cut mask), so the map never draws through it. Not furniture on legs or wheels, a tree, a soft area (15's DRAPED,
 *  which is the ground itself), a line's strip, or create-your-own (no object). */
const SOLID: ReadonlySet<string> = new Set([
  "tennis-court", "clay-tennis-court", "basketball-court", "pickleball-court", "handball-court", "sand-volleyball-court", "mini-pitch", "bocce-court", "skate-park",
  "add-pedestrian-plaza", "street-redesign", "add-curb-extension", "add-raised-crosswalk", "add-pedestrian-refuge-island",
  "add-curb-cut", "fix-curb-cut", "add-tactile-paving", "add-accessible-parking-space", "scenic-overlook", "kayak-launch",
  "performance-stage", "amphitheater", "cafe-kiosk", "comfort-station", "add-subway-elevator", "fix-broken-elevator",
]);
/** Whether a kind's object stands on a filled base whose ground is cut out under it (SOLID). */
export function solidFootprint(typeId: string): boolean { return SOLID.has(typeId); }

/** A placed solid object's base, for the cut mask: where it stands and its turn (clockwise from north), the box of its
 *  feet in its own frame (west, south, east, north offsets, m) and, for a round drawing, the radius it is cut to. */
export interface SolidBase { x: number; y: number; rotationDeg: number; box: [number, number, number, number]; radiusM: number | null }
/** The bases of the placed solid objects shown now, by drawing id (never a ghost's), and who to tell when they change
 *  (30-draw-proposals/50's painter repaints the cut mask). */
export const solidBases = new Map<string, SolidBase>();
const solidListeners = new Set<() => void>();
export function onSolidBases(fn: () => void): () => void { solidListeners.add(fn); return () => solidListeners.delete(fn); }
/** The base of a built point object, if its kind is solid and it has feet. */
export function solidBaseOf(s: Submission, obj: Object3D): SolidBase | null {
  const feet = obj.userData.feet as [number, number][] | undefined;
  if (s.kind !== "point" || !solidFootprint(s.typeId) || !feet?.length) return null;
  const xs = feet.map((f) => f[0]), ys = feet.map((f) => f[1]);
  return { x: s.coords[0]![0], y: s.coords[0]![1], rotationDeg: s.rotationDeg ?? 0, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
    radiusM: s.shape === "circle" ? s.widthM / 2 : null };
}

export class DrawingObjects {
  readonly group = new Group();
  readonly kit = new ModelKit();
  private readonly built = new Map<string, { key: string; obj: Object3D; topM?: number; front?: Front }>();
  /** The proposals whose object could not be built, as they stood then (said once each). */
  private readonly unbuilt = new Set<string>();
  private label: CSS2DObject | null = null;
  private queued = false;
  private ghostObj: { key: string; obj: Object3D } | null = null;
  private draftObj: { legs: unknown; obj: Object3D } | null = null;
  /** The drawing under the pointer (the overlay outlines it; its object does not move). */
  hoverId: string | null = null;
  /** The placement to come (set by the pointer while Place is armed), or null. */
  ghost: Ghost | null = null;
  /** The proposals' pins (57), set by the front door; kept in step with what is shown: the places and paths that stand
   *  here, and the changes to what is there (which have no object of their own). */
  pins: { sync(shown: readonly Submission[]): void; shown?(): ShownPin[] } | null = null;

  constructor(private readonly ground: Ground, private readonly tool: DrawingTool, private readonly onError: (e: unknown, what: string) => void) {
    this.group.name = "proposals";
    ground.scene.add(this.group);
    // a model that arrives replaces the shapes that stood in for it
    this.kit.onLoad = () => {
      for (const [id, b] of this.built) {
        let standIn = false;
        b.obj.traverse((o) => { if (o.userData.standIn) standIn = true; });
        if (!standIn) continue;
        this.group.remove(b.obj); dispose(b.obj); this.built.delete(id);
      }
      this.dropGhost();
      this.render();
    };
    this.kit.onError = (e, name) => onError(e, `The ${name} model`);
  }

  /** What stands for a drawing: its meshes, the vertices in them and the size of its box (the checks). */
  stats(id: string): { meshes: number; vertices: number; sizeM: [number, number, number] } | null {
    const b = this.built.get(id);
    if (!b) return null;
    let meshes = 0, vertices = 0;
    b.obj.updateMatrixWorld(true);
    // an instanced mesh counts as the pieces it draws
    b.obj.traverse((o) => { const m = o as Mesh; if (m.isMesh && m.visible) { const n = (m as InstancedMesh).isInstancedMesh ? (m as InstancedMesh).count : 1; meshes += n; vertices += n * ((m.geometry as BufferGeometry).getAttribute("position")?.count ?? 0); } });
    const size = new Box3().setFromObject(b.obj).getSize(new Vector3());
    return { meshes, vertices, sizeM: [size.x, size.y, size.z] };
  }

  /** Bring the objects in step with the drawings shown, on the next frame. */
  render(): void {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => { this.queued = false; this.renderNow(); });
  }

  private readonly ray = new Raycaster();
  /** The first thing a press at a client pixel meets, among the drawings' objects (not the ghosts) and the visible
   *  scanned trees, buildings, bridges and piers; null when it meets neither (it goes on to the ground). */
  firstHit(clientX: number, clientY: number): FirstHit | null {
    const { hits, shown } = this.rayHits(clientX, clientY);
    return pressPick(hits, shown);
  }
  /** Every drawing whose object a press at a client pixel meets, nearest first, up to a bridge or a pier (pressPicks). */
  allHits(clientX: number, clientY: number): FirstHit[] {
    const { hits, shown } = this.rayHits(clientX, clientY);
    return pressPicks(hits, shown);
  }
  /** The ray through a client pixel, against the drawings' objects and the shown layers a press can stop at. */
  private rayHits(clientX: number, clientY: number): { hits: RayHit[]; shown: (name: Standing) => boolean } {
    const r = this.ground.canvas.getBoundingClientRect();
    this.ray.setFromCamera(new Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1), this.ground.camera);
    const owner = new Map<Object3D, Pick<RayHit, "id" | "layer">>();
    for (const [id, b] of this.built) b.obj.traverseVisible((o) => { if ((o as Mesh).isMesh && !o.userData.ghost) owner.set(o, { id, layer: "drawing" }); });
    const structures = this.ground.scene.getObjectByName("structures");
    const layerOf = (name: Standing) => structures?.children.find((c) => c.name === name);
    // only the layers a press can stop at (a crown or a building it sees through), and only those shown
    const shown = (name: Standing) => !!structures?.visible && !!layerOf(name)?.visible;
    for (const name of STANDING) if (shown(name) && !SEE_THROUGH.has(name)) layerOf(name)!.traverseVisible((o) => { if ((o as Mesh).isMesh) owner.set(o, { id: null, layer: name }); });
    const hits = this.ray.intersectObjects([...owner.keys()], false).map((h): RayHit => ({ ...owner.get(h.object)!, distance: h.distance }));
    return { hits, shown };
  }

  /** Show the placement to come under the cursor (or nothing), on the next frame. */
  setGhost(g: Ghost | null): void { this.ghost = g; this.render(); }

  private dropGhost(): void { if (this.ghostObj) { this.group.remove(this.ghostObj.obj); dispose(this.ghostObj.obj); this.ghostObj = null; } }

  private renderGhost(): void {
    const g = this.ghost;
    if (!g) { this.dropGhost(); return; }
    const key = `${g.typeId}|${g.widthM}|${g.shape}|${g.ok}`;
    if (this.ghostObj?.key !== key) {
      this.dropGhost();
      this.ghostObj = { key, obj: ghostOf(this.kit, g) };
      this.group.add(this.ghostObj.obj);
    }
    this.stand(this.ghostObj.obj, g.x, g.y, g.rotationDeg);
  }

  /** Put a point object where it stands, turned, and hang a pad's skirt down to the ground at its lowest corner. */
  private stand(obj: Object3D, x: number, y: number, rotationDeg: number): void {
    standAt(obj, (hx, hy) => this.ground.surfaceHeightAt(hx, hy), x, y, rotationDeg);
  }

  /** The path being pressed out, as a ghost of its lane strip. */
  private renderDraft(): void {
    const d = this.tool.draft, legs = d?.legs.filter((l) => !!l) ?? [];
    if (this.draftObj && this.draftObj.legs === d?.legs[0]) return;
    if (this.draftObj) { this.group.remove(this.draftObj.obj); dispose(this.draftObj.obj); this.draftObj = null; }
    if (!d || !legs.length) return;
    const st = this.tool.style;
    const obj = ghostStrip(this.kit, this.tool.coordsOf(legs as NonNullable<(typeof legs)[number]>[]), st.widthM, st.typeId, st.color);
    this.draftObj = { legs: d.legs[0], obj };
    this.group.add(obj);
  }

  private renderNow(): void {
    this.renderGhost();
    this.renderDraft();
    // each as it is drawn (10's asShown: with the switch on, a stored size outside its type's limits held to them)
    const shown = new Map(this.tool.visible().map((s) => [s.id, asShown(s)]));
    for (const [id, b] of this.built) if (!shown.has(id)) { this.group.remove(b.obj); dispose(b.obj); this.built.delete(id); }
    const basesBefore = JSON.stringify([...solidBases]);
    for (const s of shown.values()) {
      // a proposal fading (an undo or a redo) or drawn faint (this phase's loser on the top map) stands translucent, in
      // steps of a tenth so the materials cached for it stay few
      const k = this.tool.objectStrength(s), fade = k < 1 ? Math.max(0.1, Math.round(k * 10) / 10) : 1;
      const key = keyOf(s) + (this.tool.isProvisional(s) ? "|provisional" : "") + (fade < 1 ? `|fade${fade}` : "");
      let b = this.built.get(s.id);
      if (!b || b.key !== key) {
        if (b) { this.group.remove(b.obj); dispose(b.obj); this.built.delete(s.id); }
        // A proposal whose object cannot be built is left out and said once: the loop ended at the first throw, and with
        // it every proposal after it, the pins and the frame. Its pin still stands, so it can be opened.
        let obj: Object3D;
        try { obj = fade < 1 ? restyle(this.build(s), { opacity: fade }) : this.build(s); } catch (e) {
          if (!this.unbuilt.has(`${s.id}|${key}`)) { this.unbuilt.add(`${s.id}|${key}`); this.onError(e, "Drawing a proposal"); }
          continue;
        }
        b = { key, obj };
        this.built.set(s.id, b);
        this.group.add(b.obj);
      }
    }
    // the selected drawings' draped surfaces lie over the others of their kind, the one under the pointer next
    // (15's drapeOrder): the order only, nothing moves or changes colour
    const chosen = new Set(this.tool.selectedIds());
    for (const [id, b] of this.built) {
      const front: Front | undefined = chosen.has(id) ? "selected" : id === this.hoverId ? "hovered" : undefined;
      if (b.front === front) continue;
      b.front = front;
      stackDraped(b.obj, id, front);
    }
    // the cut mask's bases: every solid object placed and shown, selected or not, faint or not (a ghost cuts nothing)
    solidBases.clear();
    for (const [id, b] of this.built) { const base = b.key.endsWith("|provisional") || b.key.includes("|fade") ? null : solidBaseOf(shown.get(id)!, b.obj); if (base) solidBases.set(id, base); }
    if (JSON.stringify([...solidBases]) !== basesBefore) for (const fn of solidListeners) fn();
    this.renderLabel();
    this.pins?.sync([...shown.values(), ...this.tool.visibleChanges().map((s) => asShown(s))]);
    this.ground.requestRender();
  }

  private build(s: Submission): Object3D {
    // only a drawing waiting for its author's + is a ghost of itself; one that is faint in this view (a wider one
    // laid over a narrower one of its type) stands as its whole, opaque object, as a selected one does (Eric, 2026-11-04:
    // a ghost let the map show through its body and stood on a slab of its type's colour)
    const provisional = this.tool.isProvisional(s);
    if (s.kind === "line") {
      const g = stackDraped(provisional ? ghostStrip(this.kit, s.coords, s.widthM, s.typeId, s.color) : laneStrip(this.kit, s.coords, s.widthM, s.typeId, s.color), s.id);
      if (!provisional) this.ground.shadeByTier(shadowless(g));
      return g;
    }
    const [x, y] = s.coords[0]!;
    const shape = s.shape ?? "circle";
    // waiting for its author's +: a ghost of itself
    // a rectangle's object is its smaller side's size, centred on it (the footprint painted is the whole rectangle)
    const size = objectSizeOf(s);
    // within its type's limits by the drawing's own sides (a rectangle's short side may be under the type's smallest)
    const within = withinLimits(s);
    const obj = provisional ? stackDraped(ghostOf(this.kit, { typeId: s.typeId, widthM: size, shape, color: s.color, ok: true, within }), s.id) : footed(pointObject(this.kit, s.typeId, size, shape, within), s.typeId, s.id);
    this.stand(obj, x, y, s.rotationDeg ?? 0);
    if (!provisional) { instanceRepeats(obj); this.ground.shadeByTier(shadowless(obj)); } // laid on the ground: its repeated pieces drawn once each
    return obj;
  }

  /** How tall a place's object stands over the ground at its centre (m), measured once from what was built: where its
   *  pin's point rests once the object is plain (57). A path lies on the ground, and a change has no object: a pin on
   *  one keeps to the ground. */
  topOf(id: string): number {
    const b = this.built.get(id), s = this.tool.subs.get(id);
    if (!b || !s) return 0;
    if (s.kind !== "point") return PATH_TOP_M;
    if (b.topM === undefined) {
      const [x, y] = s.coords[0]!;
      b.obj.updateMatrixWorld(true);
      const top = new Box3().setFromObject(b.obj).max.y - this.ground.surfaceHeightAt(x, y);
      b.topM = Number.isFinite(top) ? Math.max(0, Math.min(MAX_TOP_M, top)) : 0;
    }
    return b.topM;
  }

  /** Put the selection's label over its pin (57 says, each frame, where the pin's point is and how far up its top
   *  reaches on the screen), or leave it where `renderLabel` put it when the selection wears no pin. */
  rideThePin(at: Vector3 | null, risePx: number): void {
    if (!this.label) return;
    const el = this.label.element;
    if (!at) { if (el.style.marginTop) el.style.marginTop = ""; return; }
    this.label.position.copy(at);
    const lift = `${-Math.round(risePx + LABEL_OVER_PIN_PX)}px`;
    if (el.style.marginTop !== lift) el.style.marginTop = lift;
  }

  /** The selection's label: what it is and its net votes, above its object. */
  private renderLabel(): void {
    if (this.label) { this.ground.scene.remove(this.label); this.label.element.remove(); this.label = null; }
    const sel = this.tool.selected();
    if (!sel) return;
    const s = asShown(sel);
    const at = s.kind === "point" ? s.coords[0]! : s.coords[Math.floor(s.coords.length / 2)]!;
    const net = netVotes(s);
    const el = document.createElement("div");
    el.className = "object-label";
    el.innerHTML = this.tool.isProvisional(s) ? `${escapeHtml(nameOf(s))} <span class="net">not placed yet</span>` : `${escapeHtml(nameOf(s))} <span class="net">${net > 0 ? "+" : ""}${net}</span>`;
    const obj = new CSS2DObject(el);
    const top = s.kind === "point" ? Math.max(3, s.widthM * 0.5) + 0.6 : 2;
    obj.position.set(at[0], this.ground.surfaceHeightAt(at[0], at[1]) + top, -at[1]);
    this.ground.scene.add(obj);
    this.label = obj;
  }
}

/** Where a pin rests over a path (m over the ground), the tallest object a pin climbs (m), and how far over its pin's
 *  top a label's middle sits (px). */
const PATH_TOP_M = 0.4, MAX_TOP_M = 40, LABEL_OVER_PIN_PX = 16;

/** The size a place's object is built at: a rectangle's smaller side (Eric, 2026-11-04: "The 3D object will just be sized
 *  to smallest cross-length and centered on it"), else its width. */
export function objectSizeOf(s: Submission): number { return s.kind === "point" ? Math.min(s.widthM, lengthOf(s)) : s.widthM; }

/** What an object shows: rebuilt when any of it changes. */
function keyOf(s: Submission): string {
  if (s.kind === "point") return `${s.typeId}|${objectSizeOf(s)}|${withinLimits(s) ? "" : "out"}|${s.shape}|${s.rotationDeg ?? 0}|${s.coords[0]!.join(",")}`;
  let h = 0;
  for (const c of s.coords) h = (h * 31 + c[0] * 7 + c[1] * 13 + c[2]) % 1e9;
  return `${s.typeId}|${s.widthM}|${s.color}|${s.coords.length}|${h.toFixed(3)}`;
}

/** Free what an object owns: its parametric geometry and a strip's material (the models' meshes and the matte
 *  materials are shared through the catalogue and stay). */
function dispose(obj: Object3D): void {
  obj.traverse((o) => {
    const m = o as Mesh;
    if ((m as InstancedMesh).isInstancedMesh) (m as InstancedMesh).dispose(); // its instance matrices' buffer, shared geometry or not
    if (!m.isMesh || m.userData.shared) return;
    m.geometry.dispose();
    if (m.userData.ownMaterial) (m.material as Material).dispose();
  });
}
