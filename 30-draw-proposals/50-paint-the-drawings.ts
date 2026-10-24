// The painter: every drawing shown is painted into the two drawings layers of the ground
// overlay (a fine one over the inner grid, a coarser one over the rest of the
// neighbourhood) as a translucent fill in its proposal's colour, so the footprint drapes
// onto the terrain under the drawing's 3D object; the
// selection gets a white outline, the drawing under the pointer a fainter one; a path
// being pressed out is dashed. Handles stand over the scene, only on drawings that are mine
// to change (no one else has voted on them): a turn knob and a size knob on a selected place;
// City Edit's kites on every waypoint of a line that is selected, hovered with Draw path
// armed, being reshaped or being pressed out (its press point and its live end), the one
// being dragged highlighted (drag an end to extend the line, a bend to move it); a hollow
// circle on the node of such a line under the pointer (where a bend can be grabbed or made,
// every 0.5 m), filled while it is dragged; and, with Draw path armed over open ground, a
// kite where a path would start with a short hint.
import { Vector3 } from "three";
import { CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import type { Ground } from "@show-the-ground/00-show-the-ground";
import type { OverlayLayer } from "@show-the-ground/45-paint-the-overlay";
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";
import type { Leg } from "./30-request-a-route";
import type { DrawingTool } from "./40-keep-the-drawing-state";

export type HandleKind = "turn" | "size" | "start" | "end" | "bend";

export function withAlpha(hex: string, a: number): string {
  const n = parseInt(hex.replace("#", ""), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** Where a placed shape's handles sit: the turn knob beyond its north edge (turned with it), the size knob on its east edge. */
export function handleSpots(s: Submission): Record<"turn" | "size", [number, number]> {
  const [cx, cy] = s.coords[0]!;
  const r = s.widthM / 2, a = ((s.rotationDeg ?? 0) * Math.PI) / 180;
  // clockwise from north: north is (sin a, cos a), east is (cos a, -sin a)
  const turnR = r + Math.max(1.5, 0.25 * r);
  return { turn: [cx + Math.sin(a) * turnR, cy + Math.cos(a) * turnR], size: [cx + Math.cos(a) * r, cy - Math.sin(a) * r] };
}

export class DrawingPainter {
  private readonly layers: OverlayLayer[];
  private readonly handles: CSS2DObject[] = [];
  private paintQueued = false;
  private cursor: CSS2DObject | null = null;
  /** The hollow circle under the pointer, and where it stands (kept through a redraw of the handles). */
  private node: CSS2DObject | null = null;
  private nodeSpot: { x: number; y: number } | null = null;
  /** The drawing under the pointer (outlined faintly). */
  hoverId: string | null = null;
  /** A line of mine under the pointer while Draw path is armed: its kites show, so it reads as reshapeable. */
  hoverLineId: string | null = null;

  constructor(private readonly ground: Ground, private readonly tool: DrawingTool,
    private readonly onHandleDown: (ev: PointerEvent, subId: string, kind: HandleKind, index: number) => void) {
    // The same layers the surface shaders were given (see 40-drape-the-ortho).
    this.layers = [ground.overlay.layer("drawings", 4096, ground.grid.localBounds()), ground.overlay.layer("drawings-wide", 4096)];
  }

  private world(x: number, y: number, up = 0.3): Vector3 { return new Vector3(x, this.ground.surfaceHeightAt(x, y) + up, -y); }

  /** Repaint on the next frame (many changes in one frame paint once). */
  paint(): void {
    if (this.paintQueued) return;
    this.paintQueued = true;
    requestAnimationFrame(() => { this.paintQueued = false; this.paintNow(); });
  }

  private paintNow(): void {
    const sel = this.tool.selectedId;
    // the selection last, so it sits on top
    const shown = this.tool.visible().sort((a, b) => (a.id === sel ? 1 : 0) - (b.id === sel ? 1 : 0));
    for (const layer of this.layers) {
      layer.clear();
      for (const s of shown) paintSubmission(layer, s, s.id === sel ? "selected" : s.id === this.hoverId ? "hover" : "plain");
      this.paintDraft(layer);
      layer.commit();
    }
  }

  private paintDraft(layer: OverlayLayer): void {
    const legs = (this.tool.draft?.legs ?? []).filter((l): l is Leg => !!l);
    if (!legs.length) return;
    const ctx = layer.ctx;
    ctx.save();
    ctx.setLineDash([6, 6]);
    ctx.lineCap = ctx.lineJoin = "round";
    layer.trace(this.tool.coordsOf(legs)); ctx.lineWidth = Math.max(2, this.tool.style.widthM * layer.pxPerM); ctx.strokeStyle = withAlpha(this.tool.style.color, 0.85); ctx.stroke();
    ctx.restore();
  }

  // ── handles over the scene ──────────────────────────────────────────────
  private handle(x: number, y: number, kind: HandleKind, subId: string | null, title: string, index = 0): void {
    const el = document.createElement("div");
    el.className = `handle handle-${kind}`;
    el.title = title;
    el.setAttribute("aria-hidden", "true");
    if (subId) el.addEventListener("pointerdown", (ev) => this.onHandleDown(ev, subId, kind, index));
    const obj = new CSS2DObject(el);
    obj.position.copy(this.world(x, y, 0.2));
    this.ground.scene.add(obj);
    this.handles.push(obj);
  }
  /** City Edit's kite (a diamond on a stem, its foot on the point) in a line's colour; `active` while it is dragged. */
  private kite(x: number, y: number, color: string, kind: "start" | "end" | "bend", subId: string | null, index: number, active: boolean): void {
    const el = document.createElement("div");
    el.className = `kite-anchor`;
    el.setAttribute("aria-hidden", "true");
    el.innerHTML = `<div class="kite ${active ? "active" : ""}" style="color:${color}" title="${kind === "bend" ? "Drag to move this bend" : "Drag to extend the line from here"}"><span class="kite-glyph">◆</span><span class="kite-stem"></span></div>`;
    if (subId) el.firstElementChild!.addEventListener("pointerdown", (ev) => this.onHandleDown(ev as PointerEvent, subId, kind, index));
    const obj = new CSS2DObject(el);
    obj.position.copy(this.world(x, y, 0.2));
    this.ground.scene.add(obj);
    this.handles.push(obj);
  }
  private lineKites(subId: string | null, color: string, wps: [number, number][], active: number): void {
    wps.forEach(([x, y], i) => this.kite(x, y, color, i === 0 ? "start" : i === wps.length - 1 ? "end" : "bend", subId, i, i === active));
  }

  /** The handles: the selection's (when it is mine to change), a reshape's or a path's kites while the gesture is
   *  under way, a hovered line's kites with Draw path armed, the hollow circle on the node under the pointer. */
  renderHandles(): void {
    for (const h of this.handles) { this.ground.scene.remove(h); h.element.remove(); }
    this.handles.length = 0;
    this.node = null;
    const local = (p: { lat: number; lon: number }): [number, number] => { const [x, y] = this.ground.grid.local.toLocal(p.lat, p.lon); return [x, y]; };
    const draft = this.tool.draft;
    if (draft) {
      // the press point, and the live end at the cursor (ahead of the route)
      const end = draft.cursor ?? draft.waypoints[draft.waypoints.length - 1]!;
      this.lineKites(null, this.tool.style.color, [local(draft.waypoints[0]!), local(end)], 1);
      return;
    }
    const r = this.tool.reshaping();
    if (r) {
      // a bend in the hand is the filled circle; an end being extended keeps its kite
      const inHand = r.kind === "bend" || r.kind === "move";
      const wps = r.waypoints.map(local), color = this.tool.subs.get(r.subId)?.color ?? "#ffffff";
      wps.forEach(([x, y], i) => { if (!(inHand && i === r.index)) this.kite(x, y, color, i === 0 ? "start" : i === wps.length - 1 ? "end" : "bend", null, i, i === r.index); });
      if (inHand) this.circle(...wps[r.index]!, true);
      return;
    }
    const sel = this.tool.selected();
    if (sel && this.tool.editable(sel) && this.tool.mode === "select") {
      if (sel.kind === "point") {
        const spots = handleSpots(sel);
        this.handle(...spots.turn, "turn", sel.id, "Drag to turn (or R, or Shift and the wheel)");
        this.handle(...spots.size, "size", sel.id, "Drag to resize");
      } else if (sel.waypoints && sel.waypoints.length >= 2) this.lineKites(sel.id, sel.color, sel.waypoints.map((w) => [w[0], w[1]]), -1);
    }
    const hover = this.hoverLineId ? this.tool.subs.get(this.hoverLineId) : null;
    if (hover && hover.id !== sel?.id && hover.waypoints && this.tool.editable(hover)) this.lineKites(hover.id, hover.color, hover.waypoints.map((w) => [w[0], w[1]]), -1);
    if (this.nodeSpot) this.node = this.circle(this.nodeSpot.x, this.nodeSpot.y, false);
  }

  /** A waypoint circle at a local point: hollow where a bend can be grabbed or made, filled while one is dragged. */
  private circle(x: number, y: number, filled: boolean): CSS2DObject {
    const el = document.createElement("div");
    el.className = "waypoint-node";
    el.setAttribute("aria-hidden", "true");
    // inline: a 12 px ring, white over a thin dark edge so it reads on pavement and grass alike; it never takes the pointer
    el.style.cssText = `width:12px;height:12px;border-radius:50%;box-sizing:border-box;pointer-events:none;border:2px solid #fff;outline:1px solid rgba(0,0,0,.55);background:${filled ? "#fff" : "transparent"}`;
    const obj = new CSS2DObject(el);
    obj.position.copy(this.world(x, y, 0.2));
    this.ground.scene.add(obj);
    this.handles.push(obj);
    return obj;
  }
  /** The hollow circle on the node under the pointer (on a line of mine to change), or none. */
  setNode(at: { x: number; y: number } | null): void {
    this.nodeSpot = at;
    const n = this.node;
    if (n) { this.ground.scene.remove(n); n.element.remove(); this.handles.splice(this.handles.indexOf(n), 1); this.node = null; }
    if (at) this.node = this.circle(at.x, at.y, false);
    this.ground.requestRender();
  }

  /** With Draw path armed over open ground: a kite where the path would start, and a short hint (null hides it). */
  setCursorKite(at: { x: number; y: number } | null): void {
    if (!at) { if (this.cursor) { this.ground.scene.remove(this.cursor); this.cursor.element.remove(); this.cursor = null; this.ground.requestRender(); } return; }
    if (!this.cursor) {
      const el = document.createElement("div");
      el.className = "kite-anchor cursor-kite";
      el.setAttribute("aria-hidden", "true");
      el.innerHTML = `<div class="kite" style="color:${this.tool.style.color}"><span class="kite-glyph">◆</span><span class="kite-stem"></span></div><span class="kite-hint">press and drag to draw</span>`;
      this.cursor = new CSS2DObject(el);
      this.ground.scene.add(this.cursor);
    }
    (this.cursor.element.firstElementChild as HTMLElement).style.color = this.tool.style.color;
    this.cursor.position.copy(this.world(at.x, at.y, 0.2));
    this.ground.requestRender();
  }
}

function paintSubmission(layer: OverlayLayer, s: Submission, look: "plain" | "hover" | "selected"): void {
  const ctx = layer.ctx, px = layer.pxPerM;
  ctx.lineCap = ctx.lineJoin = "round";
  const outline = look === "selected" ? "rgba(255,255,255,0.95)" : look === "hover" ? "rgba(255,255,255,0.6)" : null;
  if (s.kind === "line") {
    const w = Math.max(2, s.widthM * px);
    if (outline) { layer.trace(s.coords); ctx.lineWidth = w + (look === "selected" ? 6 : 4); ctx.strokeStyle = outline; ctx.stroke(); }
    layer.trace(s.coords); ctx.lineWidth = w; ctx.strokeStyle = withAlpha(s.color, 0.55); ctx.stroke();
    return;
  }
  const c = s.coords[0];
  if (!c) return;
  const [cx, cy] = layer.toPx(c[0], c[1]);
  const r = Math.max(2, (s.widthM / 2) * px);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(((s.rotationDeg ?? 0) * Math.PI) / 180); // canvas y points south, so a positive turn is clockwise on the map
  ctx.beginPath();
  if (s.shape === "square") ctx.rect(-r, -r, 2 * r, 2 * r); else ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fillStyle = withAlpha(s.color, 0.35); ctx.fill();
  ctx.lineWidth = Math.max(1.5, 0.12 * px); ctx.strokeStyle = withAlpha(s.color, 0.85); ctx.stroke();
  if (outline) { ctx.lineWidth = look === "selected" ? 3 : 2; ctx.strokeStyle = outline; ctx.stroke(); }
  ctx.restore();
}
