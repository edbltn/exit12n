// Every drawing shown stands on the map as a low-poly object (40-vote-on-proposals'
// catalogue): a placed shape's model at its centre, turned with it and scaled to its
// size; a line's lane strip draped along its path. Each object meets the ground by what it
// stands on. Furniture on feet (a table's pedestals, a bench's legs, a tree's trunk) settles
// to the lowest ground under its feet, so on a slope no foot floats and the uphill ones go a
// little into the bank, but never more than MAX_SINK_M below the ground at its centre. A
// pad or slab (a court, a pit, a plaza: feet wider than PAD_M) never sinks: it stands at the
// ground at its centre, with a skirt of its own material run down to its lowest corner
// (cut and fill, at most MAX_SKIRT_M). The objects take the tiers' look (greyed in
// the neighbourhood) and the scene's light, but cast and take no shadow, and nothing is
// drawn under them (Eric, 2026-11-01: "don't put shadows on them"). The selection and the
// drawing under the pointer stay where they stand: the overlay's outline and the selection
// box mark them (Eric: hovering "should not" pop an object off the ground). The selection
// carries the only drawing label: its name and net votes. Ghosts, translucent at 55 % and
// at full colour, are the same objects standing on the ground over their footprint until
// they are placed: the placement to come under the cursor (red where it is refused),
// a drawing waiting for its author's +, and the path being pressed out.
// Objects are rebuilt only when what they show changes, and when a model arrives.
// A press is picked here too: the first thing under it among the drawings' objects and what
// stands on the board (scanned trees, buildings, bridges, piers), so a tree in front of a
// drawing takes the press and nothing but a drawing can be dragged.
import { Box3, BoxGeometry, BufferGeometry, Group, type Material, Matrix4, Mesh, MeshLambertMaterial, type Object3D, Raycaster, Vector2, Vector3 } from "three";
import { CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import type { Ground } from "@show-the-ground/00-show-the-ground";
import { escapeHtml } from "@show-the-ground/70-lay-out-the-chrome";
import { nameOf, type Shape } from "@vote-on-proposals/10-define-proposal-types";
import { ModelKit, footprint, laneStrip, pointObject, restyle } from "@vote-on-proposals/15-model-each-proposal";
import { netVotes, type Submission } from "@vote-on-proposals/20-describe-a-submission";
import type { DrawingTool } from "./40-keep-the-drawing-state";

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

/** What counts as an object's feet: its geometry within this much of its lowest point (m). */
const FEET_M = 0.25;
/** The deepest an object sinks below the ground at its centre to keep its feet on a slope (m). */
export const MAX_SINK_M = 0.3;

/** Feet wider than this either way make an object a pad or slab (a court, a pit, a plaza): it stands, it does not settle (m). */
export const PAD_M = 3;
/** The deepest a pad's skirt runs down to the ground at its lowest corner (m). */
export const MAX_SKIRT_M = 4;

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

/** Where a point object stands (local metres, turned clockwise from north by rotationDeg). A pad stands at the ground
 *  at its centre, never below it, its skirt reaching down to its lowest corner (at most MAX_SKIRT_M); furniture on feet
 *  settles by them (settleHeight). */
export function standOn(heightAt: (x: number, y: number) => number, x: number, y: number, feet: [number, number][], rotationDeg: number): Stance {
  if (!isPad(feet)) return { y: settleHeight(heightAt, x, y, feet, rotationDeg), skirtM: 0 };
  const turn = (rotationDeg * Math.PI) / 180;
  const corners = feet.map(([dx, dy]) => heightAt(x + dx * Math.cos(turn) + dy * Math.sin(turn), y - dx * Math.sin(turn) + dy * Math.cos(turn))).filter(Number.isFinite);
  const low = corners.length ? Math.min(...corners) : NaN, centre = heightAt(x, y);
  const at = Number.isFinite(centre) ? centre : low;
  return { y: at, skirtM: Number.isFinite(low) ? Math.min(MAX_SKIRT_M, Math.max(0, at - low)) : 0 };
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
  const skirt = new Mesh(skirtBox, lowest?.material ?? new MeshLambertMaterial({ color: "#8f8a80" }));
  skirt.name = "skirt";
  skirt.position.set((x0 + x1) / 2, 0, -(y0 + y1) / 2);
  skirt.scale.set(Math.max(0.01, x1 - x0 - 0.02), 0.01, Math.max(0.01, y1 - y0 - 0.02));
  skirt.userData.shared = true; // the box and the pad's material belong to others
  return skirt;
}

/** A point drawing's object as a ghost: its model or shape over a footprint of its size, translucent (or all red),
 *  standing on the ground. */
function ghostOf(kit: ModelKit, g: Omit<Ghost, "x" | "y" | "rotationDeg">): Group {
  const body = pointObject(kit, g.typeId, g.widthM, g.shape);
  const feet = feetOf(body);
  if (isPad(feet)) body.add(padSkirt(body, feet));
  body.add(footprint(g.widthM, g.shape, g.color));
  restyle(body, g.ok ? { opacity: GHOST.opacity } : { opacity: GHOST.opacity, tint: GHOST.refused });
  const obj = new Group();
  obj.add(shadowless(body));
  obj.userData.feet = feet;
  return obj;
}

/** A line drawing's lane strip as a ghost: translucent, draped on the ground like the strip it will become. */
function ghostStrip(kit: ModelKit, coords: Parameters<typeof laneStrip>[1], widthM: number, typeId: string, color: string): Group {
  const obj = new Group();
  obj.add(shadowless(restyle(laneStrip(kit, coords, widthM, typeId, color, 0.08), { opacity: GHOST.opacity })));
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

export class DrawingObjects {
  readonly group = new Group();
  readonly kit = new ModelKit();
  private readonly built = new Map<string, { key: string; obj: Object3D }>();
  private label: CSS2DObject | null = null;
  private queued = false;
  private ghostObj: { key: string; obj: Object3D } | null = null;
  private draftObj: { legs: unknown; obj: Object3D } | null = null;
  /** The drawing under the pointer (the overlay outlines it; its object does not move). */
  hoverId: string | null = null;
  /** The placement to come (set by the pointer while Place is armed), or null. */
  ghost: Ghost | null = null;

  constructor(private readonly ground: Ground, private readonly tool: DrawingTool, onError: (e: unknown, what: string) => void) {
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
    return pressPick(hits, shown);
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
    const st = standOn((hx, hy) => this.ground.surfaceHeightAt(hx, hy), x, y, obj.userData.feet as [number, number][], rotationDeg);
    obj.position.set(x, st.y, -y);
    obj.rotation.y = -(rotationDeg * Math.PI) / 180; // clockwise from north, seen from above
    const skirt = obj.getObjectByName("skirt");
    if (skirt) { skirt.scale.y = Math.max(0.01, st.skirtM); skirt.visible = st.skirtM > 0.01; }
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
    const shown = new Map(this.tool.visible().map((s) => [s.id, s]));
    for (const [id, b] of this.built) if (!shown.has(id)) { this.group.remove(b.obj); dispose(b.obj); this.built.delete(id); }
    for (const s of shown.values()) {
      const key = keyOf(s) + (this.tool.isProvisional(s) ? "|provisional" : "") + (this.tool.strength(s) < 1 ? "|faint" : "");
      let b = this.built.get(s.id);
      if (!b || b.key !== key) {
        if (b) { this.group.remove(b.obj); dispose(b.obj); }
        b = { key, obj: this.build(s) };
        this.built.set(s.id, b);
        this.group.add(b.obj);
      }
    }
    this.renderLabel();
    this.ground.requestRender();
  }

  private build(s: Submission): Object3D {
    const provisional = this.tool.isProvisional(s) || this.tool.strength(s) < 1; // faint in this view, or a wider one over a narrower: a ghost
    if (s.kind === "line") {
      const g = provisional ? ghostStrip(this.kit, s.coords, s.widthM, s.typeId, s.color) : laneStrip(this.kit, s.coords, s.widthM, s.typeId, s.color);
      if (!provisional) this.ground.shadeByTier(shadowless(g));
      return g;
    }
    const [x, y] = s.coords[0]!;
    const shape = s.shape ?? "circle";
    // waiting for its author's +: a ghost of itself
    const obj = provisional ? ghostOf(this.kit, { typeId: s.typeId, widthM: s.widthM, shape, color: s.color, ok: true }) : pointObject(this.kit, s.typeId, s.widthM, shape);
    if (!obj.userData.feet) {
      const feet = feetOf(obj);
      obj.userData.feet = feet;
      if (isPad(feet)) obj.add(padSkirt(obj, feet));
    }
    this.stand(obj, x, y, s.rotationDeg ?? 0);
    if (!provisional) this.ground.shadeByTier(shadowless(obj));
    return obj;
  }

  /** The selection's label: what it is and its net votes, above its object. */
  private renderLabel(): void {
    if (this.label) { this.ground.scene.remove(this.label); this.label.element.remove(); this.label = null; }
    const s = this.tool.selected();
    if (!s) return;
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

/** What an object shows: rebuilt when any of it changes. */
function keyOf(s: Submission): string {
  if (s.kind === "point") return `${s.typeId}|${s.widthM}|${s.shape}|${s.rotationDeg ?? 0}|${s.coords[0]!.join(",")}`;
  let h = 0;
  for (const c of s.coords) h = (h * 31 + c[0] * 7 + c[1] * 13 + c[2]) % 1e9;
  return `${s.typeId}|${s.widthM}|${s.color}|${s.coords.length}|${h.toFixed(3)}`;
}

/** Free what an object owns: its parametric geometry and a strip's material (the models' meshes and the matte
 *  materials are shared through the catalogue and stay). */
function dispose(obj: Object3D): void {
  obj.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh || m.userData.shared) return;
    m.geometry.dispose();
    if (m.userData.ownMaterial) (m.material as Material).dispose();
  });
}
