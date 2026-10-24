// Every drawing shown stands on the map as a low-poly object (40-vote-on-proposals'
// catalogue): a placed shape's model at its centre, turned with it and scaled to its
// size; a line's lane strip draped along its path. The objects cast the soft shadows of
// the scene's sun and take the tiers' look (greyed in the neighbourhood). The selection
// and the drawing under the pointer are lifted rather than recoloured, and the selection
// carries the only drawing label: its name and net votes. Ghosts, translucent at 55 % and
// at full colour, are the same objects hovering 0.3 m over a soft shadow on the ground
// until they are placed: the placement to come under the cursor (red where it is refused),
// a drawing waiting for its author's +, and the path being pressed out.
// Objects are rebuilt only when what they show changes, and when a model arrives.
// A press is picked here too: the first thing under it among the drawings' objects and what
// stands on the board (scanned trees, buildings, bridges, piers), so a tree in front of a
// drawing takes the press and nothing but a drawing can be dragged.
import { CanvasTexture, Group, type Material, Mesh, MeshBasicMaterial, type Object3D, PlaneGeometry, Raycaster, Vector2 } from "three";
import { CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import type { Ground } from "@show-the-ground/00-show-the-ground";
import { escapeHtml } from "@show-the-ground/70-lay-out-the-chrome";
import { nameOf, type Shape } from "@vote-on-proposals/10-define-proposal-types";
import { ModelKit, footprint, laneStrip, pointObject, restyle } from "@vote-on-proposals/15-model-each-proposal";
import { netVotes, type Submission } from "@vote-on-proposals/20-describe-a-submission";
import type { DrawingTool } from "./40-keep-the-drawing-state";

/** How far the selection and the hovered drawing rise (m, and per metre of their size). */
const LIFT = { selected: 0.6, hover: 0.3, perM: 0.04 };
/** A ghost's opacity, and its tint where the placement would be refused (City Edit's "against" red). */
const GHOST = { opacity: 0.55, refused: "#dc343b" };
/** How high a ghost hovers over the ground until it is placed (m), and its soft shadow's darkness and reach
 *  (times the ghost's size). */
export const HOVER = { m: 0.3, shadow: 0.6, reach: 1.5 };

/** The soft shadow under a hovering ghost: a dark disc fading out to its rim, flat on the ground (one geometry
 *  and one material for every ghost, never disposed with one). */
let shadowParts: { geometry: PlaneGeometry; material: MeshBasicMaterial } | null = null;
function softShadow(sizeM: number): Mesh {
  if (!shadowParts) {
    const c = document.createElement("canvas");
    c.width = c.height = 64;
    const g = c.getContext("2d")!, grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, "rgba(0,0,0,1)"); grad.addColorStop(0.75, "rgba(0,0,0,.9)"); grad.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
    const geometry = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    shadowParts = { geometry, material: new MeshBasicMaterial({ color: "#000000", map: new CanvasTexture(c), transparent: true, opacity: HOVER.shadow, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }) };
  }
  const m = new Mesh(shadowParts.geometry, shadowParts.material);
  m.name = "ghost-shadow";
  m.scale.set(sizeM * HOVER.reach, 1, sizeM * HOVER.reach);
  m.position.y = 0.05;
  m.renderOrder = -1;
  m.userData.ghost = true; m.userData.shared = true;
  return m;
}

/** The placement to come, under the cursor: the armed preset at its size and turn, and whether it may go there. */
export interface Ghost { typeId: string; widthM: number; shape: Shape; color: string; rotationDeg: number; x: number; y: number; ok: boolean }

/** A point drawing's object as a ghost: its model or shape over a footprint of its size, translucent (or all red),
 *  hovering HOVER.m over its soft shadow. */
function ghostOf(kit: ModelKit, g: Omit<Ghost, "x" | "y" | "rotationDeg">): Group {
  const body = pointObject(kit, g.typeId, g.widthM, g.shape);
  body.add(footprint(g.widthM, g.shape, g.color));
  restyle(body, g.ok ? { opacity: GHOST.opacity } : { opacity: GHOST.opacity, tint: GHOST.refused });
  body.position.y = HOVER.m;
  const obj = new Group();
  obj.add(body, softShadow(g.widthM));
  return obj;
}

/** A line drawing's lane strip as a ghost: translucent, hovering HOVER.m over a dark strip of its shadow. */
function ghostStrip(kit: ModelKit, coords: Parameters<typeof laneStrip>[1], widthM: number, typeId: string, color: string): Group {
  const obj = new Group();
  // a plain strip (no type, so a tree-lined street's trees are not doubled in black), pulled toward the camera so
  // the terrain's level of detail never shows through it
  const shadow = restyle(laneStrip(kit, coords, widthM * 1.15, "", color, 0.1), { opacity: HOVER.shadow * 0.6, tint: "#000000" });
  shadow.name = "ghost-shadow";
  shadow.traverse((o) => {
    const m = o as Mesh;
    if (!m.isMesh) return;
    m.material = Object.assign((m.material as Material).clone(), { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    m.userData.ownMaterial = true;
  });
  obj.add(restyle(laneStrip(kit, coords, widthM, typeId, color, 0.08 + HOVER.m), { opacity: GHOST.opacity }), shadow);
  return obj;
}

/** The board's layers (20-show-the-ground's structures) that stand up and so can hide a drawing from a press. */
const STANDING = ["trees", "buildings", "bridges", "piers"];

/** What a press meets first: a drawing's object (its id), something standing on the board (null id), and how far. */
export interface FirstHit { id: string | null; distance: number }

export class DrawingObjects {
  readonly group = new Group();
  readonly kit = new ModelKit();
  private readonly built = new Map<string, { key: string; obj: Object3D }>();
  private label: CSS2DObject | null = null;
  private queued = false;
  private ghostObj: { key: string; obj: Object3D } | null = null;
  private draftObj: { legs: unknown; obj: Object3D } | null = null;
  hoverId: string | null = null;
  /** The selection's size when it was selected: its lift keeps to it while its popup resizes it, so it never moves. */
  private liftedAt: { id: string; widthM: number } | null = null;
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
    const owner = new Map<Object3D, string | null>();
    for (const [id, b] of this.built) b.obj.traverseVisible((o) => { if ((o as Mesh).isMesh && !o.userData.ghost) owner.set(o, id); });
    const structures = this.ground.scene.getObjectByName("structures");
    if (structures?.visible) for (const name of STANDING) {
      const layer = structures.children.find((c) => c.name === name);
      if (layer?.visible) layer.traverseVisible((o) => { if ((o as Mesh).isMesh) owner.set(o, null); });
    }
    const hit = this.ray.intersectObjects([...owner.keys()], false)[0];
    return hit ? { id: owner.get(hit.object) ?? null, distance: hit.distance } : null;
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
    const obj = this.ghostObj.obj;
    obj.position.set(g.x, this.ground.surfaceHeightAt(g.x, g.y), -g.y);
    obj.rotation.y = -(g.rotationDeg * Math.PI) / 180;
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
    if (this.liftedAt && this.liftedAt.id !== this.tool.selectedId) this.liftedAt = null;
    this.renderGhost();
    this.renderDraft();
    const shown = new Map(this.tool.visible().map((s) => [s.id, s]));
    for (const [id, b] of this.built) if (!shown.has(id)) { this.group.remove(b.obj); dispose(b.obj); this.built.delete(id); }
    for (const s of shown.values()) {
      const key = keyOf(s) + (this.tool.isProvisional(s) ? "|provisional" : "");
      let b = this.built.get(s.id);
      if (!b || b.key !== key) {
        if (b) { this.group.remove(b.obj); dispose(b.obj); }
        b = { key, obj: this.build(s) };
        this.built.set(s.id, b);
        this.group.add(b.obj);
      }
      this.lift(s, b.obj);
    }
    this.renderLabel();
    this.ground.requestRender();
  }

  private build(s: Submission): Object3D {
    const provisional = this.tool.isProvisional(s);
    if (s.kind === "line") {
      const g = provisional ? ghostStrip(this.kit, s.coords, s.widthM, s.typeId, s.color) : laneStrip(this.kit, s.coords, s.widthM, s.typeId, s.color);
      if (!provisional) this.ground.shadeByTier(g);
      g.userData.base = 0;
      return g;
    }
    const [x, y] = s.coords[0]!;
    const shape = s.shape ?? "circle";
    // waiting for its author's +: a ghost of itself
    const obj = provisional ? ghostOf(this.kit, { typeId: s.typeId, widthM: s.widthM, shape, color: s.color, ok: true }) : pointObject(this.kit, s.typeId, s.widthM, shape);
    const ground = this.ground.surfaceHeightAt(x, y);
    obj.position.set(x, ground, -y);
    obj.rotation.y = -((s.rotationDeg ?? 0) * Math.PI) / 180; // clockwise from north, seen from above
    obj.userData.base = ground;
    if (!provisional) { obj.traverse((o) => { o.castShadow = true; }); this.ground.shadeByTier(obj); }
    return obj;
  }

  private lift(s: Submission, obj: Object3D): void {
    const selected = s.id === this.tool.selectedId;
    if (selected && this.liftedAt?.id !== s.id) this.liftedAt = { id: s.id, widthM: s.widthM };
    const look = selected ? LIFT.selected : s.id === this.hoverId ? LIFT.hover : 0;
    const w = selected ? this.liftedAt!.widthM : s.widthM;
    const rise = look ? look + LIFT.perM * Math.min(w, 20) : 0;
    obj.position.y = (obj.userData.base as number) + rise;
    // a ghost's shadow stays on the ground however high the ghost rises
    const shadow = obj.getObjectByName("ghost-shadow");
    if (shadow) shadow.position.y = (shadow instanceof Mesh && shadow.userData.shared ? 0.05 : 0) - rise;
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
    const top = s.kind === "point" ? Math.max(3, s.widthM * 0.5) + LIFT.selected : 2;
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
