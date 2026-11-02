// The painter: every drawing shown is painted into the two drawings layers of the ground
// overlay (a fine one over the inner grid, a coarser one over the rest of the
// neighbourhood) as a translucent fill in its proposal's colour, so the footprint drapes
// onto the terrain under the drawing's 3D object; the
// selection gets a white outline, the drawing under the pointer a fainter one; a path
// being pressed out is dashed. Handles stand over the scene, only on drawings I may shape
// (mine, or someone else's once selected: a change to theirs is saved as a fork of mine): on a
// selected place a CAD-style selection box (its footprint's square, painted on the ground in
// its colour, with a scaling handle on each corner and a turning handle on a stem off its
// north edge, a readout in metres or degrees beside the handle while it is dragged); City
// Edit's kites on every waypoint of a line that is selected, hovered with Draw path armed,
// being reshaped or being pressed out (its press point and its live end), the one being
// dragged highlighted (drag an end to move it, a bend to move it); a
// hollow circle on the node of such a line under the pointer (where a bend can be grabbed or
// made, every 0.5 m, and on its ends), filled while it is dragged; and, with Draw path armed
// over open ground, a kite where a path would start with a short hint.
// Changes to what's there (65-pick-what-is-there) paint apart from the drawings: a removal
// hatches the thing's own footprint grey with a thin outline in the family's colour (the thing
// stays drawn in place, never taken off the board); a move shows a faint footprint where the
// thing would go, a dashed line from where it stands, and that spot outlined. A thing under the
// pointer or selected wears the "here today" outline: dashed, white over dark grey, never a
// proposal colour; the thing being moved shows its footprint under the cursor.
import { Vector3 } from "three";
import { CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import type { Ground } from "@show-the-ground/00-show-the-ground";
import type { OverlayLayer } from "@show-the-ground/45-paint-the-overlay";
import { changeOf, isChange, type ExistingFootprint, type Submission, type XYZ } from "@vote-on-proposals/20-describe-a-submission";
import type { Leg } from "./30-request-a-route";
import { selectionBox, type DrawingTool } from "./40-keep-the-drawing-state";
import { HERE_TODAY, type Thing } from "./65-pick-what-is-there";

export type HandleKind = "corner" | "rotate" | "start" | "end" | "bend";


/** Metres per screen pixel at a local point, so a tolerance or a gap stays a few pixels at any zoom. */
export function metresPerPixel(ground: Ground, x: number, y: number): number {
  const dist = ground.camera.position.distanceTo(new Vector3(x, ground.surfaceHeightAt(x, y), -y));
  return (2 * dist * Math.tan((ground.camera.fov * Math.PI) / 360)) / ground.canvas.clientHeight;
}

export function withAlpha(hex: string, a: number): string {
  const n = parseInt(hex.replace("#", ""), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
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
  /** A thing already there under the pointer: its "here today" outline. */
  hoverThing: Thing | null = null;
  /** The thing being moved, under the cursor: its footprint there. */
  ghostThing: { thing: Thing; x: number; y: number } | null = null;
  /** The readout beside a box handle being dragged ("2.4 m", "35°"), and where it stands. */
  private readout: CSS2DObject | null = null;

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
    const changes = this.tool.visibleChanges().sort((a, b) => (a.id === sel ? 1 : 0) - (b.id === sel ? 1 : 0));
    const thing = this.tool.selectedThing, hover = this.hoverThing && this.hoverThing.id !== thing?.id ? this.hoverThing : null;
    for (const layer of this.layers) {
      layer.clear();
      for (const s of shown) paintSubmission(layer, s, s.id === sel ? "selected" : s.id === this.hoverId ? "hover" : "plain", this.tool.strength(s));
      // a change dims with the viewing mode as any drawing does (the whole of it: hatch, line and footprints)
      for (const s of changes) { layer.ctx.globalAlpha = this.tool.strength(s); paintChange(layer, s, s.id === sel ? "selected" : s.id === this.hoverId ? "hover" : "plain"); layer.ctx.globalAlpha = 1; }
      if (hover) paintThing(layer, hover, false);
      if (thing) paintThing(layer, thing, true);
      if (this.ghostThing) paintGhostThing(layer, this.ghostThing.thing, this.ghostThing.x, this.ghostThing.y, this.tool.style.color);
      const box = this.boxed();
      if (box) paintBox(layer, box);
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

  /** The selected place I may shape, which carries the selection box (none while a gesture holds a line, and none on a
   *  change to what's there: a move keeps the thing's size and is dragged, not resized). */
  private boxed(): Submission | null {
    const sel = this.tool.selected();
    return sel && sel.kind === "point" && this.tool.mode === "select" && this.tool.shapeable(sel) && !this.tool.isProvisional(sel) && !isChange(sel) ? sel : null;
  }

  // ── handles over the scene ──────────────────────────────────────────────
  /** A handle over the scene; `look` is its inline style (the stylesheet's .handle gives it the pointer). */
  private handle(x: number, y: number, kind: HandleKind, subId: string | null, title: string, index = 0, look = ""): void {
    const el = document.createElement("div");
    el.className = `handle handle-${kind}`;
    if (look) el.style.cssText = look;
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
    el.innerHTML = `<div class="kite ${active ? "active" : ""}" style="color:${color}" title="${kind === "bend" ? "Drag to move this bend" : `Drag to move the ${kind} of the line`}"><span class="kite-glyph">◆</span><span class="kite-stem"></span></div>`;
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
      // the point in the hand (a bend, an end, or a new end off a +) is the filled circle
      const wps = r.waypoints.map(local), color = this.tool.subs.get(r.subId)?.color ?? "#ffffff";
      wps.forEach(([x, y], i) => { if (i !== r.index) this.kite(x, y, color, i === 0 ? "start" : i === wps.length - 1 ? "end" : "bend", null, i, false); });
      this.circle(...wps[r.index]!, true);
      return;
    }
    const sel = this.tool.selected();
    const box = this.boxed();
    if (box) {
      const b = selectionBox(box), look = (cursor: string) => `width:12px;height:12px;border-radius:2px;border:2px solid ${box.color};background:#fff;cursor:${cursor}`;
      b.corners.forEach(([x, y], i) => this.handle(x, y, "corner", box.id, "Drag to resize", i, look(i % 2 ? "nesw-resize" : "nwse-resize")));
      this.handle(...b.stem, "rotate", box.id, "Drag to turn (Shift: 15° steps)", 0, `width:16px;height:16px;border:2px solid ${box.color};background:#fff`);
    } else if (sel && sel.kind === "line" && this.tool.shapeable(sel) && this.tool.mode === "select" && sel.waypoints && sel.waypoints.length >= 2) {
      this.lineKites(sel.id, sel.color, sel.waypoints.map((w) => [w[0], w[1]]), -1);
    }
    const hover = this.hoverLineId ? this.tool.subs.get(this.hoverLineId) : null;
    if (hover && hover.id !== sel?.id && hover.waypoints && this.tool.editable(hover)) this.lineKites(hover.id, hover.color, hover.waypoints.map((w) => [w[0], w[1]]), -1);
    if (this.nodeSpot) this.node = this.circle(this.nodeSpot.x, this.nodeSpot.y, false);
  }
  /** The readout beside a box handle being dragged, or none. */
  setReadout(at: { x: number; y: number; text: string } | null): void {
    if (!at) { if (this.readout) { this.ground.scene.remove(this.readout); this.readout.element.remove(); this.readout = null; this.ground.requestRender(); } return; }
    if (!this.readout) {
      const el = document.createElement("div");
      el.className = "box-readout";
      el.setAttribute("aria-live", "polite");
      // inline, as the waypoint circle: a small plate offset up and right of the handle, never taking the pointer
      el.style.cssText = "pointer-events:none;transform:translate(14px,-22px);white-space:nowrap;font:12px/1.4 system-ui,sans-serif;color:#111;background:rgba(255,255,255,.92);padding:1px 6px;border:1px solid rgba(0,0,0,.25)";
      this.readout = new CSS2DObject(el);
      this.ground.scene.add(this.readout);
    }
    this.readout.element.textContent = at.text;
    this.readout.position.copy(this.world(at.x, at.y, 0.2));
    this.ground.requestRender();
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

function paintSubmission(layer: OverlayLayer, s: Submission, look: "plain" | "hover" | "selected", k = 1): void {
  const ctx = layer.ctx, px = layer.pxPerM;
  ctx.lineCap = ctx.lineJoin = "round";
  const outline = look === "selected" ? "rgba(255,255,255,0.95)" : look === "hover" ? "rgba(255,255,255,0.6)" : null;
  if (s.kind === "line") {
    const w = Math.max(2, s.widthM * px);
    if (outline) { layer.trace(s.coords); ctx.lineWidth = w + (look === "selected" ? 6 : 4); ctx.strokeStyle = outline; ctx.stroke(); }
    layer.trace(s.coords); ctx.lineWidth = w; ctx.strokeStyle = withAlpha(s.color, 0.55 * k); ctx.stroke();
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
  ctx.fillStyle = withAlpha(s.color, 0.35 * k); ctx.fill();
  ctx.lineWidth = Math.max(1.5, 0.12 * px); ctx.strokeStyle = withAlpha(s.color, 0.85 * k); ctx.stroke();
  if (outline) { ctx.lineWidth = look === "selected" ? 3 : 2; ctx.strokeStyle = outline; ctx.stroke(); }
  ctx.restore();
}

// ── changes to what's there, and the things themselves ────────────────────
/** Begin a canvas path along a thing's footprint, moved by (dx, dy): an area's ring (closed), a walk path's line (open:
 *  stroke it as wide as the path), or the circle of its radius. Says which. */
function traceFootprint(layer: OverlayLayer, f: ExistingFootprint, dx = 0, dy = 0): "ring" | "path" | "circle" {
  const ctx = layer.ctx;
  if (f.ring) { layer.trace(f.ring.map(([x, y]) => [x + dx, y + dy])); ctx.closePath(); return "ring"; }
  if (f.path) { layer.trace(f.path.map(([x, y]) => [x + dx, y + dy])); return "path"; }
  const [cx, cy] = layer.toPx(f.x + dx, f.y + dy);
  ctx.beginPath();
  ctx.arc(cx, cy, Math.max(2, f.radiusM * layer.pxPerM), 0, Math.PI * 2);
  return "circle";
}
/** The grey hatch (diagonal lines every 7 px) a removal's footprint is filled with. */
let hatchPattern: CanvasPattern | null = null;
function hatch(ctx: CanvasRenderingContext2D): CanvasPattern | string {
  if (hatchPattern) return hatchPattern;
  const c = document.createElement("canvas");
  c.width = c.height = 7;
  const g = c.getContext("2d");
  if (!g) return HERE_TODAY.hatch;
  g.strokeStyle = HERE_TODAY.hatch; g.lineWidth = 1.6; g.lineCap = "square";
  g.beginPath(); g.moveTo(-1, 8); g.lineTo(8, -1); g.moveTo(-1, 1); g.lineTo(1, -1); g.moveTo(6, 8); g.lineTo(8, 6); g.stroke();
  hatchPattern = ctx.createPattern(c, "repeat");
  return hatchPattern ?? HERE_TODAY.hatch;
}
/** Fill (or, for a walk path, stroke as wide as the path) the footprint just traced. */
function coverFootprint(ctx: CanvasRenderingContext2D, how: "ring" | "path" | "circle", widthPx: number, style: string | CanvasPattern): void {
  if (how === "path") { ctx.lineWidth = widthPx; ctx.lineCap = ctx.lineJoin = "round"; ctx.strokeStyle = style; ctx.stroke(); return; }
  ctx.fillStyle = style; ctx.fill();
}
/** Outline the footprint just traced (a walk path by its edges: a wider stroke under a narrower one would hide it, so a
 *  thin line along its middle stands for it). */
function edgeFootprint(ctx: CanvasRenderingContext2D, how: "ring" | "path" | "circle", widthPx: number, lineWidth: number, style: string, dash: number[] = []): void {
  ctx.setLineDash(dash);
  ctx.lineWidth = how === "path" ? widthPx + 2 * lineWidth : lineWidth;
  ctx.strokeStyle = style;
  if (how === "path") { ctx.globalCompositeOperation = "destination-over"; ctx.stroke(); ctx.globalCompositeOperation = "source-over"; }
  else ctx.stroke();
  ctx.setLineDash([]);
}
/** A change to what's there: a removal hatches the thing's footprint grey with a thin outline in the type's colour; a
 *  move paints a faint footprint where the thing would go, a dashed line from where it stands, and that spot's outline. */
function paintChange(layer: OverlayLayer, s: Submission, look: "plain" | "hover" | "selected"): void {
  const ex = s.existing, change = changeOf(s.typeId);
  if (!ex || !change) { paintSubmission(layer, s, look); return; }
  const ctx = layer.ctx, px = layer.pxPerM;
  const outline = look === "selected" ? "rgba(255,255,255,0.95)" : look === "hover" ? "rgba(255,255,255,0.6)" : null;
  const widthPx = Math.max(2, 2 * ex.footprint.radiusM * px);
  ctx.save();
  if (change.action === "remove") {
    const how = traceFootprint(layer, ex.footprint);
    coverFootprint(ctx, how, widthPx, hatch(ctx));
    edgeFootprint(ctx, how, widthPx, Math.max(1.5, 0.12 * px), withAlpha(s.color, 0.9));
    if (outline) edgeFootprint(ctx, how, widthPx, look === "selected" ? 3 : 2, outline);
    ctx.restore();
    return;
  }
  // a move: where it stands today (outlined, dashed), the line to where it would go, and the footprint there
  const fromHow = traceFootprint(layer, ex.footprint);
  edgeFootprint(ctx, fromHow, widthPx, Math.max(1.5, 0.1 * px), withAlpha(s.color, 0.7), [6, 5]);
  const to: ExistingFootprint = s.kind === "line"
    ? { x: s.coords[Math.floor(s.coords.length / 2)]![0], y: s.coords[Math.floor(s.coords.length / 2)]![1], radiusM: s.widthM / 2, path: s.coords.map((c) => [c[0], c[1]]) }
    : { x: s.coords[0]![0], y: s.coords[0]![1], radiusM: s.widthM / 2, ...(ex.footprint.ring ? { ring: ex.footprint.ring.map(([x, y]) => turned(x - ex.footprint.x, y - ex.footprint.y, s.rotationDeg ?? 0, s.coords[0]![0], s.coords[0]![1])) } : {}) };
  const from = s.from ?? [ex.footprint.x, ex.footprint.y, 0];
  ctx.setLineDash([8, 6]);
  layer.trace([[from[0], from[1]], [to.x, to.y]]); ctx.lineWidth = Math.max(1.5, 0.1 * px); ctx.strokeStyle = withAlpha(s.color, 0.85); ctx.stroke();
  ctx.setLineDash([]);
  const toHow = traceFootprint(layer, to);
  coverFootprint(ctx, toHow, Math.max(2, s.widthM * px), withAlpha(s.color, 0.22));
  edgeFootprint(ctx, toHow, Math.max(2, s.widthM * px), Math.max(1.5, 0.12 * px), withAlpha(s.color, 0.85));
  if (outline) edgeFootprint(ctx, toHow, Math.max(2, s.widthM * px), look === "selected" ? 3 : 2, outline);
  ctx.restore();
}
/** A point about the origin turned `deg` clockwise from north and put at (cx, cy). */
function turned(x: number, y: number, deg: number, cx: number, cy: number): [number, number] {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), si = Math.sin(a);
  return [cx + x * c + y * si, cy - x * si + y * c];
}
/** A thing's "here today" outline: dashed, white over dark grey (never a proposal colour); the selected thing a little
 *  stronger, with a faint wash. */
function paintThing(layer: OverlayLayer, t: Thing, selected: boolean): void {
  const ctx = layer.ctx;
  const f: ExistingFootprint = { x: t.x, y: t.y, radiusM: t.radiusM, ...(t.ring ? { ring: t.ring } : {}), ...(t.path ? { path: t.path } : {}) };
  const widthPx = Math.max(2, 2 * t.radiusM * layer.pxPerM);
  ctx.save();
  ctx.lineCap = "butt"; ctx.lineJoin = "round";
  const how = traceFootprint(layer, f);
  if (selected) coverFootprint(ctx, how, widthPx, "rgba(255,255,255,0.14)");
  edgeFootprint(ctx, how, widthPx, selected ? 4 : 3, HERE_TODAY.dark, [7, 5]);
  edgeFootprint(ctx, how, widthPx, selected ? 2 : 1.5, HERE_TODAY.light, [7, 5]);
  ctx.restore();
}
/** The thing being moved, under the cursor: its footprint there, faint, in the move type's colour. */
function paintGhostThing(layer: OverlayLayer, t: Thing, x: number, y: number, color: string): void {
  const ctx = layer.ctx;
  const f: ExistingFootprint = { x, y, radiusM: t.radiusM, ...(t.ring ? { ring: t.ring.map(([rx, ry]) => [rx - t.x + x, ry - t.y + y] as [number, number]) } : {}) };
  ctx.save();
  const how = traceFootprint(layer, f);
  coverFootprint(ctx, how, Math.max(2, 2 * t.radiusM * layer.pxPerM), withAlpha(color, 0.2));
  edgeFootprint(ctx, how, 0, 2, withAlpha(color, 0.9), [6, 4]);
  ctx.restore();
}

/** A place's selection box on the ground: its footprint's square in its colour, and the stem to the turning handle. */
function paintBox(layer: OverlayLayer, s: Submission): void {
  const ctx = layer.ctx, b = selectionBox(s);
  const xyz = (p: [number, number]): XYZ => [p[0], p[1], 0];
  ctx.save();
  ctx.setLineDash([]);
  ctx.lineWidth = Math.max(1.5, 0.06 * layer.pxPerM);
  ctx.strokeStyle = withAlpha(s.color, 0.95);
  layer.trace([...b.corners, b.corners[0]!].map(xyz)); ctx.stroke();
  layer.trace([b.edge, b.stem].map(xyz)); ctx.stroke();
  ctx.restore();
}
