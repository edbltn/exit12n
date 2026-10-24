// Every drawing shown stands on the map as a low-poly object (40-vote-on-proposals'
// catalogue): a placed shape's model at its centre, turned with it and scaled to its
// size; a line's lane strip draped along its path. The objects cast the soft shadows of
// the scene's sun and take the tiers' look (greyed in the neighbourhood). The selection
// and the drawing under the pointer are lifted rather than recoloured, and the selection
// carries the only drawing label: its name and net votes. Ghosts, translucent at 55 % and
// at full colour, are the same objects: the placement to come under the cursor (red where
// it is refused), a drawing waiting for its author's +, and the path being pressed out.
// Objects are rebuilt only when what they show changes, and when a model arrives.
import { Group, type Material, type Mesh, type Object3D } from "three";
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

/** The placement to come, under the cursor: the armed preset at its size and turn, and whether it may go there. */
export interface Ghost { typeId: string; widthM: number; shape: Shape; color: string; rotationDeg: number; x: number; y: number; ok: boolean }

/** A point drawing's object as a ghost: its model or shape over a footprint of its size, translucent (or all red). */
function ghostOf(kit: ModelKit, g: Omit<Ghost, "x" | "y" | "rotationDeg">): Group {
  const obj = pointObject(kit, g.typeId, g.widthM, g.shape);
  obj.add(footprint(g.widthM, g.shape, g.color));
  restyle(obj, g.ok ? { opacity: GHOST.opacity } : { opacity: GHOST.opacity, tint: GHOST.refused });
  return obj;
}

export class DrawingObjects {
  readonly group = new Group();
  readonly kit = new ModelKit();
  private readonly built = new Map<string, { key: string; obj: Object3D }>();
  private label: CSS2DObject | null = null;
  private queued = false;
  private ghostObj: { key: string; obj: Object3D } | null = null;
  private draftObj: { legs: unknown; obj: Object3D } | null = null;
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
    if (!d || !legs.length || this.ground.googleShown()) return;
    const st = this.tool.style;
    const obj = restyle(laneStrip(this.kit, this.tool.coordsOf(legs as NonNullable<(typeof legs)[number]>[]), st.widthM, st.typeId, st.color), { opacity: GHOST.opacity });
    this.draftObj = { legs: d.legs[0], obj };
    this.group.add(obj);
  }

  private renderNow(): void {
    this.renderGhost();
    this.renderDraft();
    const shown = new Map(this.tool.visible().map((s) => [s.id, s]));
    for (const [id, b] of this.built) if (!shown.has(id)) { this.group.remove(b.obj); dispose(b.obj); this.built.delete(id); }
    const googleOn = this.ground.googleShown();
    for (const s of shown.values()) {
      const key = keyOf(s, googleOn) + (this.tool.isProvisional(s) ? "|provisional" : "");
      let b = this.built.get(s.id);
      if (!b || b.key !== key) {
        if (b) { this.group.remove(b.obj); dispose(b.obj); }
        b = { key, obj: this.build(s, googleOn) };
        this.built.set(s.id, b);
        this.group.add(b.obj);
      }
      this.lift(s, b.obj);
    }
    this.renderLabel();
    this.ground.requestRender();
  }

  private build(s: Submission, googleOn: boolean): Object3D {
    const provisional = this.tool.isProvisional(s);
    if (s.kind === "line") {
      // the strip follows the DEM's heights; over Google's mesh (other heights) the overlay's fill shows the line instead
      const g = googleOn ? new Group() : laneStrip(this.kit, s.coords, s.widthM, s.typeId, s.color);
      if (provisional) restyle(g, { opacity: GHOST.opacity }); else this.ground.shadeByTier(g);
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
    const look = s.id === this.tool.selectedId ? LIFT.selected : s.id === this.hoverId ? LIFT.hover : 0;
    obj.position.y = (obj.userData.base as number) + (look ? look + LIFT.perM * Math.min(s.widthM, 20) : 0);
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
function keyOf(s: Submission, googleOn: boolean): string {
  // a point stands on the visible surface, Google's mesh while it shows: re-drape it when that toggles
  if (s.kind === "point") return `${s.typeId}|${s.widthM}|${s.shape}|${s.rotationDeg ?? 0}|${s.coords[0]!.join(",")}|${googleOn}`;
  let h = 0;
  for (const c of s.coords) h = (h * 31 + c[0] * 7 + c[1] * 13 + c[2]) % 1e9;
  return `${s.typeId}|${s.widthM}|${s.color}|${s.coords.length}|${h.toFixed(3)}|${googleOn}`;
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
