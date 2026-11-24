// The painter: every drawing shown is painted into the two drawings layers of the ground
// overlay (a fine one over the inner grid, a coarser one over the rest of the
// neighbourhood) as a translucent fill in its proposal's colour, so the footprint drapes
// onto the terrain under the drawing's 3D object; a path being pressed out is dashed. The
// layers are repainted only where something painted differently (the dirty box), and only
// in the layers that show it (a change inside the fine layer leaves the wide one alone), so
// a hover or a selection uploads no layer at all: their highlights are thin vector lines
// draped on the ground over the footprint (the selection's white, the drawing under the
// pointer's fainter, the selection box in the drawing's colour, a thing already there under
// the pointer in the dashed "here today" white over dark grey). Handles stand over the scene, only on drawings I may shape
// (mine, or someone else's once selected: a change to theirs is saved as a fork of mine): on a
// selected place a CAD-style selection box (its footprint's square, painted on the ground in
// its colour, with a scaling handle on each corner and a turning handle on a stem off its
// north edge, a readout in metres or degrees beside the handle while it is dragged); City
// Edit's kites on every waypoint of a line that is selected, hovered with Draw path armed,
// being reshaped or being pressed out (its press point and its live end), the one being
// dragged highlighted (drag an end to move it, a bend to move it); a
// circle on the node of such a line under the pointer (where a bend can be grabbed or made, every 0.5 m, and on its
// ends), an 18 px ring in the path's colour over white whatever the zoom (2026-11-04: it reads from the 800 m view),
// with a plate beside it in words: "Drag to bend" on a node (a dot of the colour at its centre), "Click to remove, drag to
// move" on a bend already there (an "×" in it), "Drag to extend" on an end (whose circle carries a 10 px tick pointing
// out of the path), and while it is dragged the circle filled and the plate saying "Bending" or "Extending"; while a path
// I may shape is selected the same end circle stands on both its ends without a hover (path-ends, 2026-11-04: Eric
// "so I can add new waypoints on either extremity"; a drag on one is the end drag, no "+"); the cursor `grabbing` while one is dragged (00 sets
// `grab` over a node) (2026-11-02 call: there is no "+" on the ends, so the hover says how a path grows); on a touch screen, which
// has no hover, the first touch on a node shows the same cue for 1.5 s; and, with Draw path armed over open ground, a
// kite where a path would start with a short hint.
// Changes to what's there (65-pick-what-is-there) paint apart from the drawings: a removal
// hatches the thing's own footprint grey with a thin outline in the family's colour (the thing
// stays drawn in place, never taken off the board); a move shows a faint footprint where the
// thing would go, a dashed line from where it stands, and that spot outlined. A thing under the
// pointer wears the "here today" outline, dashed, white over dark grey, never a proposal colour, and a selected one
// the same two lines solid (2026-11-04: draped vector lines, no longer painted blurry into the layer); the thing being moved shows its footprint under the cursor.
import { Vector3 } from "three";
import { distanceToPolyline } from "@show-the-ground/25-mark-the-region";
import { clickOrTap, forTheHand } from "@show-the-ground/76-word-it-for-the-hand";
import { CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { Line2 } from "three/examples/jsm/lines/Line2.js";
import { LineGeometry } from "three/examples/jsm/lines/LineGeometry.js";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import type { Ground } from "@show-the-ground/00-show-the-ground";
import { dirtyBox, needsRepaint, unionBox, type Bounds, type OverlayLayer, type Painted, layerIsReached } from "@show-the-ground/45-paint-the-overlay";
import { CUT_LAYER, CUT_PX } from "@show-the-ground/40-drape-the-ortho";
import { CUSTOM_TYPE_ID, asShown } from "@vote-on-proposals/10-define-proposal-types";
import { onSolidBases, solidBases, type SolidBase } from "./55-raise-the-objects";
import { changeOf, isChange, lengthOf, type ExistingFootprint, type Submission } from "@vote-on-proposals/20-describe-a-submission";
import type { Leg } from "./30-request-a-route";
import { selectionBox, type DrawingTool, type ReshapeKind } from "./40-keep-the-drawing-state";
import { HERE_TODAY, type Thing } from "./65-pick-what-is-there";
import { TIE_COLOURS } from "./66-word-a-suggestion";
import { selectionTip } from "./60-show-the-drawing-chrome";

export type HandleKind = "corner" | "edge" | "rotate" | "start" | "end" | "bend";


/** Metres per screen pixel at a local point, so a tolerance or a gap stays a few pixels at any zoom. */
export function metresPerPixel(ground: Ground, x: number, y: number): number {
  const dist = ground.camera.position.distanceTo(new Vector3(x, ground.surfaceHeightAt(x, y), -y));
  return (2 * dist * Math.tan((ground.camera.fov * Math.PI) / 360)) / ground.canvas.clientHeight;
}

export function withAlpha(hex: string, a: number): string {
  const n = parseInt(hex.replace("#", ""), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** What a layer paint is: a drawing, a change, the selected thing, the thing being moved or the path being pressed out. */
interface Item extends Painted { paint(layer: OverlayLayer): void }
/** A highlight's line: closed or open, in local metres; its colour, width (screen px) and dash (metres, 0 solid). Opaque, so
 *  it shares the line shader program and a first hover compiles nothing. */
interface Stroke { pts: [number, number][]; closed: boolean; color: string; widthPx: number; dashM: number; over?: boolean }

/** Screen pixels of slack around a dirty box (a stroke's half width, the antialiasing). */
const DIRTY_PAD_PX = 8;
/** The suggestion's dotted outline: dots this long (m); its colour is the tie colour of the box that is about it (66's TIE_COLOURS,
 *  the first the page's one accent colour `--accent`), and a second box's ring stands this far outside the first's (m). */
export const SUGGEST_DOT_M = 0.35, TIE_OUTSET_M = 0.35;
/** A ring pushed outward from its middle by `m` metres, so two rings round one object are both seen. */
export function outsetRing(pts: readonly [number, number][], m: number): [number, number][] {
  if (!m || !pts.length) return pts.map(([x, y]) => [x, y]);
  const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length, cy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  return pts.map(([x, y]) => { const d = Math.hypot(x - cx, y - cy) || 1; return [cx + ((x - cx) * (d + m)) / d, cy + ((y - cy) * (d + m)) / d]; });
}
/** The selection box's ink, its lines and its handles' rims: white in every mode (Eric, 2026-11-21: an orange mark on the
 *  white box in Select several was inconsistent), never the drawing's colour or the accent. */
export const SELECTION_BOX_INK = "#ffffff";
/** Whether the suggestion's dotted accent ring may be drawn round a proposal: not round one that is selected, which wears the white ring. */
export function mayWearSuggestionRing(id: string, chosen: readonly string[]): boolean { return !chosen.includes(id); }
/** The multi-select box on the page (Eric, 2026-11-21: "a white box, like the mac branded one, not a dotted line box"):
 *  a thin solid white line and a faint translucent white fill, as the Mac draws its selection rectangle. Never taking
 *  the pointer. */
export const SELECT_BOX_CSS = "position:fixed;pointer-events:none;z-index:6;box-sizing:border-box;border:1px solid #fff;background:rgba(255,255,255,0.18)";
/** How high the highlights stand over the ground, and how often they touch it. */
const HIGHLIGHT_LIFT_M = 0.35, HIGHLIGHT_STEP_M = 1;

/** How big a handle is drawn (`facePx`) and how big an area takes a press on it (`hitPx`). The selection box's squares are a
 *  fingertip's, not the object's: on a touch screen (`coarse`) a 20 px face in a 40 px area (it was 32 in 44 on each of nine
 *  handles, so that on a small thing they covered it, 2026-11-16), with a mouse 10 px for a corner or a side and 12 for the
 *  stem. A selected path's end circles are the node circle's size (18 px), 32 in 44 on a touch screen. */
export function handleSizes(kind: "corner" | "edge" | "rotate" | "end", coarse: boolean): { facePx: number; hitPx: number } {
  if (kind === "end") return coarse ? { facePx: 32, hitPx: 44 } : { facePx: NODE_PX, hitPx: NODE_PX };
  if (coarse) return { facePx: 20, hitPx: 40 };
  const px = kind === "rotate" ? 12 : 10;
  return { facePx: px, hitPx: px };
}
/** Which of a selection box's squares a finger gets: the four corners, and the stem that turns it; the four side squares are a
 *  mouse's. When the box is so small on the screen that its squares' areas would overlap (its corners within three squares of
 *  one another), just the one corner at its lower right, which grows or shrinks it all, and no stem: moving and sizing it
 *  approximately is what a phone needs. `corners` are the box's corners in client pixels. */
export function squaresFor(coarse: boolean, corners: readonly { x: number; y: number }[]): { corners: number[]; sides: boolean; stem: boolean } {
  const all = corners.map((_, i) => i);
  if (!coarse) return { corners: all, sides: true, stem: true };
  const hit = handleSizes("corner", true).hitPx;
  let span = 0;
  for (const a of corners) for (const b of corners) span = Math.max(span, Math.hypot(a.x - b.x, a.y - b.y));
  if (span >= 3 * hit) return { corners: all, sides: false, stem: true };
  let last = 0;
  corners.forEach((c, i) => { if (c.x + c.y > corners[last]!.x + corners[last]!.y) last = i; });
  return { corners: [last], sides: false, stem: false };
}
/** What a press and drag on a path's node does: an end extends the path, a bend already there is moved (a click
 *  removes it), any other node makes a bend. */
export type NodeRole = "end" | "bend" | "node";
export function nodeRole(waypoint: number | null | undefined, waypoints: number): NodeRole {
  if (waypoint === 0 || waypoint === waypoints - 1) return "end";
  return waypoint != null && waypoint > 0 ? "bend" : "node";
}
/** The words beside a path's node under the pointer, or (`held`) beside the one being dragged. */
export function nodeCue(role: NodeRole, held = false): string {
  if (held) return role === "end" ? "Extending" : "Bending";
  return role === "end" ? "Drag to extend" : role === "bend" ? `${clickOrTap(undefined, true)} to remove, drag to move` : "Drag to bend";
}
/** The node circle's size on screen (px, at any zoom: a CSS2D element; 20-show-the-ground/90-style-the-page.css). */
export const NODE_PX = 18;
/** What a node circle carries inside: a dot on a plain node, an "×" on a bend already there, an end's tick (outside). */
export function nodeMark(role: NodeRole): "dot" | "x" | "tick" {
  return role === "end" ? "tick" : role === "bend" ? "x" : "dot";
}
/** A reshape's kind as the node it holds: moving or extending an end, or a bend made or moved. */
export function heldRole(kind: ReshapeKind): NodeRole {
  return kind === "bend" || kind === "move" ? "node" : "end";
}
/** How long the cue stays after a finger's first touch on a node (a touch screen has no hover). */
export const TOUCH_CUE_MS = 1500;
/** Whether the main pointer is a finger (a touch screen). */
const coarsePointer = () => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

export class DrawingPainter {
  /** The two drawings layers, fine (the inner grid) then wide (the rest of the overlay), each made the first time
   *  something is painted in it (an empty one was 14 MB on a phone): name, the box it covers, the box the other draws. */
  private readonly layers: { name: string; bounds: Bounds }[];
  /** Per layer, the box the shaders take from a finer layer instead (the wide layer's hole is the fine layer). */
  private readonly holes: (Bounds | null)[];
  /** What the layers hold now, by item id: what it looked like and where. */
  private painted = new Map<string, Painted>();
  /** Layer repaints so far, per layer (the checks read them). */
  readonly repaints = new Map<string, number>();
  /** The highlights' lines in the scene, and what they show. */
  private highlightLines: Line2[] = [];
  private highlightKey = "";
  /** The highlights' materials, by look, kept for the page's life: disposing one would release its shader program, and
   *  the next hover would compile it again (seconds under a software GPU). */
  private readonly materials = new Map<string, LineMaterial>();
  private readonly handles: CSS2DObject[] = [];
  private paintQueued = false;
  /** The cut mask (40-drape-the-ortho's uCut) and the bases it holds now, by drawing id. */
  private readonly cutBounds: Bounds;
  private cutPainted = new Map<string, Painted>();
  private cursor: CSS2DObject | null = null;
  /** The spot a tap opened Add at (47): a grey kite there while the menu is open. */
  private spot: CSS2DObject | null = null;
  /** The hollow circle under the pointer, and where it stands (kept through a redraw of the handles). */
  private node: CSS2DObject | null = null;
  private nodeSpot: NodeSpot | null = null;
  /** The cue a finger's touch on a node shows for a moment, and its timer. */
  private touchCue: { obj: CSS2DObject; timer: ReturnType<typeof setTimeout> } | null = null;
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
  /** The selected path's standing end circles, their ticks kept pointing out of the path as the view turns. */
  private ends: { tick: HTMLElement; subId: string; end: "start" | "end"; offPx: number; deg: number | null }[] = [];

  constructor(private readonly ground: Ground, private readonly tool: DrawingTool,
    private readonly onHandleDown: (ev: PointerEvent, subId: string, kind: HandleKind, index: number) => void) {
    // The same layers the surface shaders were given (see 40-drape-the-ortho).
    const fine = ground.grid.localBounds();
    this.layers = [{ name: "drawings", bounds: fine }, { name: "drawings-wide", bounds: ground.overlay.bounds }];
    this.holes = [null, fine];
    this.cutBounds = fine;
    onSolidBases(() => this.paint()); // a solid object built, moved, resized, turned or gone (55)
    window.addEventListener("resize", () => { for (const m of this.materials.values()) m.resolution.set(...this.resolution()); });
    // a touch screen has no hover: a finger's touch on a node of a path I may shape shows its cue for a moment. It only
    // reads the touch, in the capture phase on the window (00 takes a press that grabs before the canvas hears it).
    window.addEventListener("pointerdown", (ev) => { if (ev.pointerType === "touch" && ev.isPrimary && ev.target === ground.canvas) this.touchAt(ev.clientX, ev.clientY); }, true);
    ground.onFrame(() => { for (const e of this.ends) this.aimTick(e); });
  }

  private world(x: number, y: number, up = 0.3): Vector3 { return new Vector3(x, this.ground.surfaceHeightAt(x, y) + up, -y); }

  /** Repaint on the next frame (many changes in one frame paint once). */
  paint(): void {
    if (this.paintQueued) return;
    this.paintQueued = true;
    requestAnimationFrame(() => { this.paintQueued = false; this.paintNow(); });
  }

  private paintNow(): void {
    const items = this.items();
    const next = new Map<string, Painted>(items.map((it) => [it.key.slice(0, it.key.indexOf("|")), { key: it.key, box: it.box }]));
    const dirty = dirtyBox(this.painted, next);
    this.painted = next;
    this.layers.forEach((spec, i) => {
      let layer = this.ground.overlay.layers.get(spec.name);
      // a layer not made yet is made once a change reaches it, a stroke's spill included (45's layerIsReached)
      if (!layer && !layerIsReached(spec.bounds, this.holes[i]!, dirty)) return;
      const made = !layer;
      layer ??= this.ground.overlay.layer(spec.name, 4096, spec.bounds);
      const pad = DIRTY_PAD_PX / layer.pxPerM;
      if (!made && !needsRepaint(layer.bounds, this.holes[i]!, dirty, pad + 2 / layer.pxPerM)) return; // two of its own texels in from the hole's edge
      // a new layer is empty: everything that reaches it is painted in it
      const box: Bounds = made ? [...layer.bounds] : [dirty![0] - pad, dirty![1] - pad, dirty![2] + pad, dirty![3] + pad];
      // the dirty box in canvas pixels (y down), whole pixels, inside the canvas
      const [ax, ay] = layer.toPx(box[0], box[3]), [bx, by] = layer.toPx(box[2], box[1]);
      const x0 = Math.max(0, Math.floor(ax)), y0 = Math.max(0, Math.floor(ay));
      const x1 = Math.min(layer.canvas.width, Math.ceil(bx)), y1 = Math.min(layer.canvas.height, Math.ceil(by));
      if (x1 <= x0 || y1 <= y0) return;
      const ctx = layer.ctx;
      ctx.save();
      ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip();
      ctx.clearRect(x0, y0, x1 - x0, y1 - y0);
      // everything that reaches the box, in paint order, so what is under and over a change stays so
      for (const it of items) if (it.box[2] >= box[0] && it.box[0] <= box[2] && it.box[3] >= box[1] && it.box[1] <= box[3]) it.paint(layer);
      ctx.restore();
      this.repaints.set(layer.name, (this.repaints.get(layer.name) ?? 0) + 1);
      layer.commit();
    });
    this.paintCut();
    this.highlight();
  }

  /** The cut mask: every placed solid object's base (55's solidBases) in opaque white, shrunk CUT_INSET_M, repainted
   *  only over the dirty box, as the drawings are. */
  private paintCut(): void {
    const next = new Map<string, Painted>([...solidBases].map(([id, b]) => [id, { key: baseKey(b), box: baseBox(b) }]));
    const dirty = dirtyBox(this.cutPainted, next);
    this.cutPainted = next;
    if (!needsRepaint(this.cutBounds, null, dirty, 0)) return;
    // made the first time a base is painted (until then the surfaces read a clear mask: nothing cut)
    const layer = this.ground.overlay.layers.get(CUT_LAYER) ?? this.ground.overlay.layer(CUT_LAYER, CUT_PX, this.cutBounds);
    const pad = 2 / layer.pxPerM, box: Bounds = [dirty![0] - pad, dirty![1] - pad, dirty![2] + pad, dirty![3] + pad];
    const [ax, ay] = layer.toPx(box[0], box[3]), [bx, by] = layer.toPx(box[2], box[1]);
    const x0 = Math.max(0, Math.floor(ax)), y0 = Math.max(0, Math.floor(ay));
    const x1 = Math.min(layer.canvas.width, Math.ceil(bx)), y1 = Math.min(layer.canvas.height, Math.ceil(by));
    if (x1 <= x0 || y1 <= y0) return;
    const ctx = layer.ctx;
    ctx.save();
    ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip();
    ctx.clearRect(x0, y0, x1 - x0, y1 - y0);
    for (const [id, b] of solidBases) { const bb = next.get(id)!.box; if (bb[2] >= box[0] && bb[0] <= box[2] && bb[3] >= box[1] && bb[1] <= box[3]) paintBase(layer, b); }
    ctx.restore();
    this.repaints.set(layer.name, (this.repaints.get(layer.name) ?? 0) + 1);
    layer.commit();
  }

  /** What the layers should hold, in paint order, each with a key that changes when its paint would ("<id>|..."). */
  private items(): Item[] {
    const out: Item[] = [];
    const k3 = (n: number) => n.toFixed(3);
    for (const stored of this.tool.visible()) {
      const s = asShown(stored); // as it is drawn (10's switch: a stored size outside its type's limits held to them)
      // a placed thing paints nothing on the ground under its object (Eric, 2026-11-04: "remove the object boundary
      // colors entirely"): only a line's strip, and a create-your-own still unnamed, which has no object to show
      if (s.kind === "point" && s.typeId !== CUSTOM_TYPE_ID) continue;
      const k = this.tool.strength(s);
      out.push({ key: `d:${s.id}|${submissionKey(s)}|${k3(k)}`, box: submissionBox(s), paint: (layer) => paintSubmission(layer, s, "plain", k) });
    }
    // a change dims with the viewing mode as any drawing does (the whole of it: hatch, line and footprints)
    for (const s of this.tool.visibleChanges()) {
      const k = this.tool.strength(s);
      out.push({ key: `c:${s.id}|${submissionKey(s)}|${JSON.stringify(s.existing ?? null)}|${s.from?.join(",") ?? ""}|${k3(k)}`, box: changeBox(s),
        paint: (layer) => { layer.ctx.globalAlpha = k; paintChange(layer, s, "plain"); layer.ctx.globalAlpha = 1; } });
    }
    const g = this.ghostThing;
    if (g) {
      const color = this.tool.style.color, at: Thing = { ...g.thing, x: g.x, y: g.y, ...(g.thing.ring ? { ring: g.thing.ring.map(([rx, ry]) => [rx - g.thing.x + g.x, ry - g.thing.y + g.y] as [number, number]) } : {}) };
      out.push({ key: `g:|${thingKey(g.thing)}|${k3(g.x)},${k3(g.y)}|${color}`, box: footprintBox(at), paint: (layer) => paintGhostThing(layer, g.thing, g.x, g.y, color) });
    }
    const legs = (this.tool.draft?.legs ?? []).filter((l): l is Leg => !!l);
    if (legs.length) {
      const coords = this.tool.coordsOf(legs), { color, widthM } = this.tool.style;
      out.push({ key: `p:|${color}|${widthM}|${coords.map((c) => `${k3(c[0])},${k3(c[1])}`).join(";")}`, box: coordsBox(coords, widthM / 2 + 1), paint: (layer) => this.paintDraft(layer) });
    }
    return out;
  }

  // ── highlights: thin lines draped over the footprints, not painted into the layers ──
  private resolution(): [number, number] { return [this.ground.canvas.clientWidth || 1, this.ground.canvas.clientHeight || 1]; }
  /** The selection's outline, the hovered drawing's, the selection box, and the "here today" outlines of the thing selected and the thing under the pointer. */
  private strokes(): Stroke[] {
    const out: Stroke[] = [];
    const sel = this.tool.selected();
    const ring = (s: Submission, color: string, widthPx: number, dashM = 0) => { for (const r of outlineOf(asShown(s))) out.push({ ...r, color, widthPx, dashM }); };
    // every proposal in the selection wears the white ring (one or several)
    const chosen = this.tool.selectedIds();
    for (const id of chosen) { const s = this.tool.subs.get(id); if (s) ring(s, "#ffffff", 3); }
    // the proposals each suggestion shown in the strip is about (68), dotted in that box's tie colour (the rule at its left edge in
    // the strip): "Vote on Bench" says which bench; a placement's link and downvote are both about the one other proposal, the
    // second ring standing just outside the first; and only while the suggestion shows
    for (const { id, tie } of this.tool.suggested) {
      const s = this.tool.subs.get(id);
      if (!s || !mayWearSuggestionRing(id, chosen)) continue;
      for (const r of outlineOf(asShown(s))) out.push({ ...r, pts: outsetRing(r.pts, tie * TIE_OUTSET_M), color: TIE_COLOURS[Math.min(tie, TIE_COLOURS.length - 1)]!, widthPx: 3, dashM: SUGGEST_DOT_M });
    }
    const hover = this.hoverId && !chosen.includes(this.hoverId) ? this.tool.subs.get(this.hoverId) : undefined;
    if (hover && (this.tool.visible().includes(hover) || this.tool.visibleChanges().includes(hover))) ring(hover, "#e6e6e6", 2);
    const box = this.boxed();
    if (box) {
      const b = selectionBox(asShown(box)); // the box round the object as it is drawn (10's switch)
      out.push({ pts: b.corners, closed: true, color: SELECTION_BOX_INK, widthPx: 1.5, dashM: 0 }, { pts: [b.edge, b.stem], closed: false, color: SELECTION_BOX_INK, widthPx: 1.5, dashM: 0 });
    }
    // a thing already there: hovered, dashed white over dark grey; selected, the same two lines solid (and only those
    // when it is hovered too)
    const here = (t: Thing, dashM: number) => { for (const r of footprintOutline(t)) out.push({ ...r, color: HERE_TODAY.dark, widthPx: 3, dashM }, { ...r, color: HERE_TODAY.light, widthPx: 1.5, dashM, over: true }); };
    const picked = this.tool.selectedThing;
    if (picked) here(picked, 0);
    const t = this.hoverThing && this.hoverThing.id !== picked?.id ? this.hoverThing : null;
    if (t) here(t, 1.2);
    return out;
  }
  /** Rebuild the highlight lines when what they show changed (a hover change costs a few small lines, no upload). */
  private highlight(): void {
    const strokes = this.strokes();
    const key = strokes.map((s) => `${s.color}${s.widthPx}${s.dashM}${s.over ? 1 : 0}${s.closed}${s.pts.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(";")}`).join("|");
    if (key === this.highlightKey) return;
    this.highlightKey = key;
    for (const l of this.highlightLines) { this.ground.scene.remove(l); l.geometry.dispose(); }
    this.highlightLines = [];
    for (const s of strokes) {
      const pts = s.closed && s.pts.length > 2 ? [...s.pts, s.pts[0]!] : s.pts;
      if (pts.length < 2) continue;
      const pos: number[] = [];
      for (let i = 1; i < pts.length; i++) {
        const [ax, ay] = pts[i - 1]!, [bx, by] = pts[i]!;
        const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / HIGHLIGHT_STEP_M));
        for (let k = i === 1 ? 0 : 1; k <= steps; k++) {
          const x = ax + ((bx - ax) * k) / steps, y = ay + ((by - ay) * k) / steps;
          pos.push(x, this.ground.surfaceHeightAt(x, y) + HIGHLIGHT_LIFT_M, -y);
        }
      }
      const geometry = new LineGeometry();
      geometry.setPositions(pos);
      const look = `${s.color}|${s.widthPx}|${s.dashM}|${s.over ? 1 : 0}`;
      let material = this.materials.get(look);
      if (!material) {
        // a line drawn over another on the same points (the here-today white over its grey) is pulled toward the camera,
        // else the two fight for depth and the white shows in specks (2026-11-04, the solid selected outline)
        material = new LineMaterial({ color: s.color, linewidth: s.widthPx, worldUnits: false, ...(s.dashM ? { dashed: true, dashSize: s.dashM, gapSize: s.dashM * 0.7 } : {}),
          ...(s.over ? { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 } : {}) });
        material.resolution.set(...this.resolution());
        this.materials.set(look, material);
      }
      const line = new Line2(geometry, material);
      if (s.dashM) line.computeLineDistances();
      line.renderOrder = s.over ? 3.5 : 3;
      line.name = "drawing-highlight";
      this.ground.scene.add(line);
      this.highlightLines.push(line);
    }
    this.ground.requestRender();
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
    return sel && sel.kind === "point" && this.tool.mode === "select" && this.tool.sizeable(sel) && !this.tool.isProvisional(sel) && !isChange(sel) ? sel : null;
  }

  // ── handles over the scene ──────────────────────────────────────────────
  /** A handle over the scene; `look` is its inline style (the stylesheet's .handle gives it the pointer). With `hitPx`
   *  the element is a transparent hit area that size and the look is its face, centred in it. */
  private handle(x: number, y: number, kind: HandleKind, subId: string | null, title: string, index = 0, look = "", hitPx = 0): void {
    const el = document.createElement("div");
    el.className = `handle handle-${kind}`;
    if (hitPx) {
      const cursor = /cursor:([^;]+)/.exec(look)?.[1] ?? "grab";
      el.style.cssText = `width:${hitPx}px;height:${hitPx}px;border:0;border-radius:0;background:transparent;display:grid;place-items:center;cursor:${cursor}`;
      const face = document.createElement("div");
      face.className = "handle-face";
      face.style.cssText = `${look};box-sizing:border-box;pointer-events:none`;
      el.append(face);
    } else if (look) el.style.cssText = look;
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
    el.innerHTML = `<div class="kite ${active ? "active" : ""}" style="color:${color}" title="${nodeCue(kind === "bend" ? "bend" : "end")}"><span class="kite-glyph">◆</span><span class="kite-stem"></span></div>`;
    if (subId) {
      const k = el.firstElementChild!;
      k.addEventListener("pointerdown", (ev) => this.onHandleDown(ev as PointerEvent, subId, kind, index));
      // over the kite the canvas has lost the pointer: the kite's waypoint shows the node's cue instead
      k.addEventListener("pointerenter", (ev) => { if ((ev as PointerEvent).pointerType !== "touch") this.setNode({ x, y, waypoint: index }, subId); });
      k.addEventListener("pointerleave", () => { if (this.nodeSpot?.subId === subId && this.nodeSpot.waypoint === index) this.setNode(null); });
    }
    const obj = new CSS2DObject(el);
    obj.position.copy(this.world(x, y, 0.2));
    this.ground.scene.add(obj);
    this.handles.push(obj);
  }
  private lineKites(subId: string | null, color: string, wps: [number, number][], active: number): void {
    wps.forEach(([x, y], i) => this.kite(x, y, color, i === 0 ? "start" : i === wps.length - 1 ? "end" : "bend", subId, i, i === active));
  }

  /** The handles: the selection's (when it is mine to change: a selected path's end circles too), a reshape's or a
   *  path's kites while the gesture is under way, a hovered line's kites with Draw path armed, the hollow circle on the
   *  node under the pointer. */
  renderHandles(): void {
    for (const h of this.handles) { this.ground.scene.remove(h); h.element.remove(); }
    this.handles.length = 0;
    this.ends = [];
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
      const [hx, hy] = wps[r.index]!, role = heldRole(r.kind);
      this.circle({ x: hx, y: hy, waypoint: r.index, subId: r.subId }, true, role, this.outwardDeg(r.subId, role === "end" ? (r.index === 0 ? "start" : "end") : null, wps));
      this.ground.canvas.classList.add("node-grabbing");
      this.clearTouchCue(); // a finger's drag: the cue in words follows the held node now
      this.ground.requestRender(); // the held circle is a CSS2D element: it reaches the DOM on the next frame, so ask for one (a flaky check 22 run, 11/3)
      return;
    }
    this.ground.canvas.classList.remove("node-grabbing");
    const sel = this.tool.selected();
    const box = this.boxed();
    if (box) {
      // a finger's handles are bigger, each in a 44 px hit area (F-13); a mouse keeps the small ones
      const coarse = coarsePointer(), corner = handleSizes("corner", coarse), stem = handleSizes("rotate", coarse);
      const b = selectionBox(asShown(box)), look = (cursor: string) => `width:${corner.facePx}px;height:${corner.facePx}px;border-radius:2px;border:2px solid ${SELECTION_BOX_INK};background:#fff;cursor:${cursor}`;
      const squares = squaresFor(coarse, b.corners.map(([x, y]) => this.ground.screenOf(x, y)));
      b.corners.forEach(([x, y], i) => { if (squares.corners.includes(i)) this.handle(x, y, "corner", box.id, selectionTip("point"), i, look(i % 2 ? "nesw-resize" : "nwse-resize"), corner.hitPx); });
      // a square's edges each carry a midpoint: dragging one moves that edge only (a rectangle; Eric, 2026-11-04): a mouse's
      if (box.shape === "square" && squares.sides) {
        const edge = handleSizes("edge", coarse);
        const edgeLook = (cursor: string) => `width:${edge.facePx}px;height:${edge.facePx}px;border-radius:50%;border:2px solid ${SELECTION_BOX_INK};background:#fff;cursor:${cursor}`;
        const turn = (((box.rotationDeg ?? 0) % 180) + 180) % 180, across = turn > 45 && turn < 135;
        b.mids.forEach(([x, y], i) => this.handle(x, y, "edge", box.id, "Drag to stretch this side", i, edgeLook((i % 2 === 0) !== across ? "ns-resize" : "ew-resize"), edge.hitPx));
      }
      if (squares.stem) this.handle(...b.stem, "rotate", box.id, forTheHand({ touch: "Drag to turn", mouse: "Drag to turn (Shift: 15° steps)" }), 0, `width:${stem.facePx}px;height:${stem.facePx}px;border-radius:50%;border:2px solid ${SELECTION_BOX_INK};background:#fff;cursor:grab`, stem.hitPx);
    } else if (sel && sel.kind === "line" && this.tool.shapeable(sel) && this.tool.mode === "select" && sel.waypoints && sel.waypoints.length >= 2) {
      this.lineKites(sel.id, sel.color, sel.waypoints.map((w) => [w[0], w[1]]), -1);
      const last = sel.waypoints.length - 1;
      this.endCircle(sel, "start", 0);
      this.endCircle(sel, "end", last);
    }
    const hover = this.hoverLineId ? this.tool.subs.get(this.hoverLineId) : null;
    if (hover && hover.id !== sel?.id && hover.waypoints && this.tool.editable(hover)) this.lineKites(hover.id, hover.color, hover.waypoints.map((w) => [w[0], w[1]]), -1);
    if (this.nodeSpot) this.node = this.nodeCircle(this.nodeSpot);
  }
  /** The box being drawn with a modifier or in group mode, in client pixels (any corner first), or none. A white box on
   *  the page, like the Mac's (`SELECT_BOX_CSS`), never taking the pointer. */
  private selectBox: HTMLElement | null = null;
  setSelectBox(box: { x0: number; y0: number; x1: number; y1: number } | null): void {
    if (!box) { this.selectBox?.remove(); this.selectBox = null; return; }
    if (!this.selectBox) {
      const el = document.createElement("div");
      el.id = "select-box";
      el.setAttribute("aria-hidden", "true");
      el.style.cssText = SELECT_BOX_CSS;
      document.body.appendChild(el);
      this.selectBox = el;
    }
    const st = this.selectBox.style;
    st.left = `${Math.min(box.x0, box.x1)}px`; st.top = `${Math.min(box.y0, box.y1)}px`;
    st.width = `${Math.abs(box.x1 - box.x0)}px`; st.height = `${Math.abs(box.y1 - box.y0)}px`;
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

  /** A node circle's face: `NODE_PX` on screen (or `facePx`), a 2.5 px ring in the path's colour over white, filled
   *  with the colour while it is dragged; a dot at its centre on a plain node, an "×" on a bend, and on an end a tick
   *  pointing out of the path (`tickDeg`, on screen; returned to be turned later). */
  private face(color: string, held: boolean, role: NodeRole, tickDeg: number | null, facePx = NODE_PX): { el: HTMLElement; tick: HTMLElement | null } {
    const el = document.createElement("div");
    el.className = `waypoint-node node-${role}${held ? " held" : ""}`;
    el.setAttribute("aria-hidden", "true");
    el.style.setProperty("--path", color);
    if (facePx !== NODE_PX) el.style.width = el.style.height = `${facePx}px`;
    const mark = nodeMark(role);
    let tick: HTMLElement | null = null;
    if (mark === "tick") {
      tick = document.createElement("span");
      tick.className = "node-tick";
      if (tickDeg === null) tick.style.display = "none";
      else tick.style.transform = tickTransform(tickDeg, facePx);
      el.append(tick);
    } else {
      const m = document.createElement("span");
      m.className = mark === "x" ? "node-x" : "node-dot";
      el.append(m);
    }
    return { el, tick };
  }
  /** A path's node circle where a press would take it (`face`), with a plate beside it in words (`nodeCue`). It never
   *  takes the pointer. */
  private circle(at: NodeSpot, held: boolean, role: NodeRole, tickDeg: number | null): CSS2DObject {
    const color = (at.subId ? this.tool.subs.get(at.subId)?.color : null) ?? "#ffffff";
    const { el } = this.face(color, held, role, tickDeg);
    const cue = document.createElement("span");
    cue.className = "node-cue";
    cue.textContent = nodeCue(role, held);
    el.append(cue);
    const obj = new CSS2DObject(el);
    obj.position.copy(this.world(at.x, at.y, 0.2));
    this.ground.scene.add(obj);
    this.handles.push(obj);
    return obj;
  }
  /** One end's circle on the selected path, standing without a hover: the node circle's face with its tick, in a hit
   *  area (`handleSizes`) that takes a press as the end's handle (00's `startHandleDrag`: the end drag, which extends
   *  the path); hovered, the node circle and its "Drag to extend" plate show over it as on the canvas. */
  private endCircle(sub: Submission, end: "start" | "end", index: number): void {
    const w = sub.waypoints![index]!, [x, y] = [w[0], w[1]];
    const size = handleSizes("end", coarsePointer());
    const { el: face, tick } = this.face(sub.color, false, "end", this.outwardDeg(sub.id, end), size.facePx);
    face.classList.add("path-end");
    const el = document.createElement("div");
    el.className = `handle handle-${end} path-end-hit`;
    el.style.cssText = `width:${size.hitPx}px;height:${size.hitPx}px;border:0;border-radius:50%;background:transparent;display:grid;place-items:center;cursor:grab`;
    el.title = nodeCue("end");
    el.setAttribute("aria-hidden", "true");
    el.append(face);
    el.addEventListener("pointerdown", (ev) => this.onHandleDown(ev, sub.id, end, index));
    el.addEventListener("pointerenter", (ev) => { if (ev.pointerType !== "touch") this.setNode({ x, y, waypoint: index }, sub.id); });
    el.addEventListener("pointerleave", () => { if (this.nodeSpot?.subId === sub.id && this.nodeSpot.waypoint === index) this.setNode(null); });
    const obj = new CSS2DObject(el);
    obj.position.copy(this.world(x, y, 0.2));
    this.ground.scene.add(obj);
    this.handles.push(obj);
    if (tick) this.ends.push({ tick, subId: sub.id, end, offPx: size.facePx, deg: null });
  }
  /** Keep a standing end circle's tick pointing out of the path on screen (the view turns under it). */
  private aimTick(e: { tick: HTMLElement; subId: string; end: "start" | "end"; offPx: number; deg: number | null }): void {
    const deg = this.outwardDeg(e.subId, e.end);
    if (deg === null) { e.tick.style.display = "none"; e.deg = null; return; }
    if (e.deg !== null && Math.abs(deg - e.deg) < 0.5) return;
    e.deg = deg;
    e.tick.style.display = "";
    e.tick.style.transform = tickTransform(deg, e.offPx);
  }
  /** The circle and cue for a node under the pointer: which path it is on (the one named, else the shapeable line it lies
   *  on), what a drag there does, and an end's outward tick. */
  private nodeCircle(at: NodeSpot): CSS2DObject | null {
    const sub = at.subId ? this.tool.subs.get(at.subId) : this.lineThrough(at.x, at.y);
    if (!sub?.waypoints) return null;
    at.subId = sub.id;
    const n = sub.waypoints.length, role = nodeRole(at.waypoint, n);
    const tick = role === "end" ? this.outwardDeg(sub.id, at.waypoint === 0 ? "start" : "end") : null;
    return this.circle(at, false, role, tick);
  }
  /** The line I may shape that a node lies on (the hovered ones first): one of its waypoints (an end or a bend, which
   *  can sit a little off the routed line), or a point of its line. */
  private lineThrough(x: number, y: number): Submission | null {
    const on = (s: Submission | undefined | null) => !!s && s.kind === "line" && !!s.waypoints && s.waypoints.length >= 2
      && (s.waypoints.some((w) => Math.hypot(w[0] - x, w[1] - y) < 0.05) || distanceToPolyline(x, y, s.coords) < 0.05);
    for (const id of [this.hoverLineId, this.hoverId, this.tool.selectedId]) { const s = id ? this.tool.subs.get(id) : null; if (on(s)) return s!; }
    for (const s of this.tool.subs.values()) if (on(s) && this.tool.shapeable(s)) return s;
    return null;
  }
  /** On screen, the direction out of a path at one of its ends (degrees clockwise from screen right): from a point
   *  about 3 m in along it to the end. `wps` stands in for its waypoints while a reshape moves them. */
  private outwardDeg(subId: string, end: "start" | "end" | null, wps?: [number, number][]): number | null {
    const sub = this.tool.subs.get(subId);
    if (!end || !sub) return null;
    const pts: [number, number][] = (sub.coords.length >= 2 ? sub.coords : sub.waypoints ?? []).map((c) => [c[0]!, c[1]!]);
    const ordered = end === "end" ? [...pts].reverse() : pts;
    const tip = wps ? wps[end === "end" ? wps.length - 1 : 0]! : ordered[0];
    if (!tip) return null;
    const inner = ordered.find((p) => Math.hypot(p[0] - tip[0], p[1] - tip[1]) >= 3) ?? ordered[ordered.length - 1];
    if (!inner) return null;
    const a = this.ground.screenOf(...tip), b = this.ground.screenOf(...inner);
    if (Math.hypot(a.x - b.x, a.y - b.y) < 0.5) return null;
    return (Math.atan2(a.y - b.y, a.x - b.x) * 180) / Math.PI;
  }
  /** The circle and cue on the node under the pointer (on a line I may shape: `nodeAt`'s node, and the line if known),
   *  or none (00 sets the cursor `grab` over it; `grabbing` is the canvas's `node-grabbing` class while one is dragged). */
  setNode(at: { x: number; y: number; waypoint?: number | null } | null, subId?: string): void {
    this.nodeSpot = at ? { x: at.x, y: at.y, waypoint: at.waypoint ?? null, subId: subId ?? null } : null;
    const n = this.node;
    if (n) { this.ground.scene.remove(n); n.element.remove(); this.handles.splice(this.handles.indexOf(n), 1); this.node = null; }
    if (this.nodeSpot) this.node = this.nodeCircle(this.nodeSpot);
    this.ground.requestRender();
  }
  /** A finger's touch: on a waypoint of a path I may shape, or on a node of the selected one, its cue for `TOUCH_CUE_MS`
   *  (then gone; a drag replaces it). */
  private touchAt(clientX: number, clientY: number): void {
    const p = this.ground.pick(clientX, clientY);
    if (!p) return;
    const tol = Math.max(0.75, 24 * metresPerPixel(this.ground, p.x, p.y));
    const hit = this.tool.hitTest(p.x, p.y, tol);
    const node = hit && hit.kind === "line" ? this.tool.nodeAt(hit.id, p.x, p.y, tol) : null;
    // on a path not selected only its waypoints take a finger (its body pans the map, 00/46): no "Drag to bend" there
    if (!hit || !node || (node.waypoint === null && hit.id !== this.tool.selectedId)) return;
    this.clearTouchCue();
    const obj = this.nodeCircle({ x: node.x, y: node.y, waypoint: node.waypoint, subId: hit.id });
    if (!obj) return;
    obj.element.classList.add("touch-cue");
    // kept apart from the handles: a redraw of the handles (the gesture starting) leaves it to its timer
    this.handles.splice(this.handles.indexOf(obj), 1);
    this.touchCue = { obj, timer: setTimeout(() => this.clearTouchCue(), TOUCH_CUE_MS) };
    this.ground.requestRender();
  }
  private clearTouchCue(): void {
    const t = this.touchCue;
    if (!t) return;
    clearTimeout(t.timer);
    this.ground.scene.remove(t.obj); t.obj.element.remove();
    this.touchCue = null;
    this.ground.requestRender();
  }

  /** Where a tap on empty ground opened the Add menu (47): a grey kite on the spot, so what is chosen is seen to go there
   *  (null takes it away). */
  setSpot(at: { x: number; y: number } | null): void {
    if (!at) { if (this.spot) { this.ground.scene.remove(this.spot); this.spot.element.remove(); this.spot = null; this.ground.requestRender(); } return; }
    if (!this.spot) {
      const el = document.createElement("div");
      el.className = "kite-anchor cursor-kite tap-spot";
      el.setAttribute("aria-hidden", "true");
      el.innerHTML = `<div class="kite"><span class="kite-glyph">◆</span><span class="kite-stem"></span></div>`;
      this.spot = new CSS2DObject(el);
      this.ground.scene.add(this.spot);
    }
    this.spot.position.copy(this.world(at.x, at.y, 0.2));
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

/** An end's tick: turned to point out of the path (degrees on screen), its foot on the ring of a `facePx` circle. */
function tickTransform(deg: number, facePx: number): string {
  return `rotate(${deg.toFixed(1)}deg) translateX(${(facePx / 2 - 1).toFixed(1)}px)`;
}

/** The node under the pointer: where, which waypoint it is (null between them), and the line, once known. */
interface NodeSpot { x: number; y: number; waypoint: number | null; subId: string | null }

// ── what an item paints, and where (for the dirty box), and the highlights' outlines ──────
const f2 = (n: number) => n.toFixed(2);
/** Everything about a drawing that its paint shows (its look in the view is added by the caller). */
function submissionKey(s: Submission): string {
  return `${s.kind}|${s.typeId}|${s.color}|${s.widthM}|${s.lengthM ?? ""}|${s.shape ?? ""}|${s.rotationDeg ?? 0}|${s.coords.map((c) => `${f2(c[0])},${f2(c[1])}`).join(";")}`;
}
function thingKey(t: Thing): string {
  return `${t.id}|${f2(t.x)},${f2(t.y)}|${t.radiusM}|${t.ring?.length ?? 0}|${t.path?.length ?? 0}`;
}
/** The box around local points, `margin` metres out. */
function coordsBox(pts: readonly (readonly number[])[], margin: number): Bounds {
  let b: Bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of pts) b = [Math.min(b[0], p[0]!), Math.min(b[1], p[1]!), Math.max(b[2], p[0]!), Math.max(b[3], p[1]!)];
  return [b[0] - margin, b[1] - margin, b[2] + margin, b[3] + margin];
}
/** How far inside a solid object's base the ground is cut (m): the base's own edge, and its skirt, stay over the ground. */
export const CUT_INSET_M = 0.1;
function baseKey(b: SolidBase): string { return `${f2(b.x)},${f2(b.y)}|${b.rotationDeg}|${b.box.map(f2).join(",")}|${b.radiusM ?? ""}`; }
/** A base's box in local metres (its feet's box turned any way fits in the circle through its farthest corner). */
function baseBox(b: SolidBase): Bounds {
  const r = Math.max(...[[b.box[0], b.box[1]], [b.box[0], b.box[3]], [b.box[2], b.box[1]], [b.box[2], b.box[3]]].map(([x, y]) => Math.hypot(x!, y!)));
  return [b.x - r - 0.5, b.y - r - 0.5, b.x + r + 0.5, b.y + r + 0.5];
}
/** A solid object's base in the cut mask: its feet's box, turned with it (a round drawing's also clipped to its circle),
 *  CUT_INSET_M in from every edge, opaque. */
export function paintBase(layer: OverlayLayer, b: SolidBase): void {
  const ctx = layer.ctx, px = layer.pxPerM, [cx, cy] = layer.toPx(b.x, b.y), [w, s, e, n] = b.box, i = CUT_INSET_M;
  if (e - w <= 2 * i || n - s <= 2 * i) return;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((b.rotationDeg * Math.PI) / 180); // canvas y points south, so a positive turn is clockwise on the map
  ctx.scale(px, px);
  ctx.fillStyle = "#ffffff";
  ctx.beginPath(); ctx.rect(w + i, -(n - i), e - w - 2 * i, n - s - 2 * i);
  if (b.radiusM != null) { ctx.clip(); ctx.beginPath(); ctx.arc(0, 0, Math.max(0, b.radiusM - i), 0, Math.PI * 2); }
  ctx.fill();
  ctx.restore();
}
/** A drawing's paint: a line's stroke, a place's circle or turned square (half its width times √2 covers any turn). */
function submissionBox(s: Submission): Bounds {
  return coordsBox(s.kind === "line" ? s.coords : s.coords.slice(0, 1), (s.kind === "line" ? s.widthM / 2 : Math.hypot(s.widthM, lengthOf(s)) / 2) + 0.5);
}
/** A footprint's box: its ring or path, or its circle, `radiusM` out. */
function footprintBox(f: { x: number; y: number; radiusM: number; ring?: readonly (readonly number[])[]; path?: readonly (readonly number[])[] }): Bounds {
  return coordsBox([[f.x, f.y], ...(f.ring ?? []), ...(f.path ?? [])], f.radiusM + 0.5);
}
/** A change's paint: the thing's footprint, the line from where it stands, and (a move) where it would go. */
function changeBox(s: Submission): Bounds {
  let b = submissionBox(s);
  if (s.existing) b = unionBox(b, footprintBox(s.existing.footprint));
  if (s.from) b = unionBox(b, coordsBox([s.from], 0.5));
  return b;
}
/** A closed ring of `n` points on a circle. */
function circleRing(cx: number, cy: number, r: number, n = 40): [number, number][] {
  return Array.from({ length: n }, (_, i) => [cx + r * Math.cos((2 * Math.PI * i) / n), cy + r * Math.sin((2 * Math.PI * i) / n)] as [number, number]);
}
/** The outline of a stroke `halfW` either side of a polyline, round at its ends (mitred bends, the mitre held to 2 × halfW). */
export function strokeRing(pts: readonly (readonly number[])[], halfW: number): [number, number][] {
  const p = pts.map((c) => [c[0]!, c[1]!] as [number, number]).filter((c, i, a) => i === 0 || Math.hypot(c[0] - a[i - 1]![0], c[1] - a[i - 1]![1]) > 1e-6);
  if (p.length < 2) return p.length ? circleRing(p[0]![0], p[0]![1], halfW) : [];
  const normal = (a: [number, number], b: [number, number]): [number, number] => { const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy); return [-dy / l, dx / l]; };
  const side = (sign: number): [number, number][] => p.map((c, i) => {
    const n0 = i > 0 ? normal(p[i - 1]!, c) : null, n1 = i < p.length - 1 ? normal(c, p[i + 1]!) : null;
    let [nx, ny] = n0 && n1 ? [n0[0] + n1[0], n0[1] + n1[1]] : (n0 ?? n1)!;
    const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l;
    const along = n0 && n1 ? Math.min(2, 1 / Math.max(0.5, nx * n0[0] + ny * n0[1])) : 1; // the mitre's length
    return [c[0] + sign * nx * halfW * along, c[1] + sign * ny * halfW * along];
  });
  const cap = (c: [number, number], from: [number, number]): [number, number][] => {
    const a0 = Math.atan2(from[1] - c[1], from[0] - c[0]);
    return Array.from({ length: 7 }, (_, i) => [c[0] + halfW * Math.cos(a0 - (Math.PI * (i + 1)) / 8), c[1] + halfW * Math.sin(a0 - (Math.PI * (i + 1)) / 8)] as [number, number]);
  };
  const left = side(1), right = side(-1).reverse();
  return [...left, ...cap(p[p.length - 1]!, left[left.length - 1]!), ...right, ...cap(p[0]!, right[right.length - 1]!)];
}
/** A thing's (or a change's) footprint as highlight lines: its ring, the outline of its path, or its circle. */
function footprintOutline(f: ExistingFootprint): { pts: [number, number][]; closed: boolean }[] {
  if (f.ring) return [{ pts: f.ring.map(([x, y]) => [x, y] as [number, number]), closed: true }];
  if (f.path) return [{ pts: strokeRing(f.path, f.radiusM), closed: true }];
  return [{ pts: circleRing(f.x, f.y, f.radiusM), closed: true }];
}
/** A drawing's highlight lines: a line's stroke outline, a place's circle or turned square; a removal's footprint, a move's
 *  footprint where it would go. */
export function outlineOf(s: Submission): { pts: [number, number][]; closed: boolean }[] {
  const ex = s.existing, change = changeOf(s.typeId);
  if (ex && change?.action === "remove") return footprintOutline(ex.footprint);
  if (ex && change?.action === "move" && s.kind === "point" && ex.footprint.ring) {
    const c = s.coords[0]!;
    return [{ pts: ex.footprint.ring.map(([x, y]) => turned(x - ex.footprint.x, y - ex.footprint.y, s.rotationDeg ?? 0, c[0], c[1])), closed: true }];
  }
  if (s.kind === "line") return [{ pts: strokeRing(s.coords, Math.max(0.25, s.widthM / 2)), closed: true }];
  const c = s.coords[0];
  if (!c) return [];
  const r = s.widthM / 2, l = lengthOf(s) / 2;
  if (s.shape === "square") return [{ pts: [[-r, l], [r, l], [r, -l], [-r, -l]].map(([x, y]) => turned(x!, y!, s.rotationDeg ?? 0, c[0], c[1])), closed: true }];
  return [{ pts: circleRing(c[0], c[1], r), closed: true }];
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
  const r = Math.max(2, (s.widthM / 2) * px), rl = Math.max(2, (lengthOf(s) / 2) * px);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(((s.rotationDeg ?? 0) * Math.PI) / 180); // canvas y points south, so a positive turn is clockwise on the map
  ctx.beginPath();
  if (s.shape === "square") ctx.rect(-r, -rl, 2 * r, 2 * rl); else ctx.arc(0, 0, r, 0, Math.PI * 2);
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
