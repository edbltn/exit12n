// Step 30: drawing on the ground. Place a preset by clicking the ground (its ghost follows
// the cursor first, turned with R, Shift+R or Shift and the wheel; on a touch screen it
// follows the finger and goes down on release); draw a path by pressing on the ground and
// dragging (it follows the surface's shortest way, routed by the worker), its kites showing
// as it goes; reshape a line by dragging it from the node under the pointer (a hollow circle
// every 0.5 m along it, and on its bends: a bend made or moved there), a bend's kite or an
// end's (it extends), and click a bend to remove it; move a placed shape by dragging it, turn
// and resize it with its knobs, R, Shift and the wheel, or its popup. Every drawing is a
// Submission, provisional until its author casts + (then saved). A refused point flashes the
// boundary near it. Only drawings of mine that no one else has voted on answer a drag, and
// only where nothing (a scanned tree, a building) stands in front of them; a drawing that is
// voted on while it is in the hand (the store refuses the change with 409, or the live
// channel's refresh shows the vote) drops the gesture and shows fixed.
// This front door wires the tool (40) to the pointer and the keyboard, the painter (50),
// the objects (55) and the chrome (60), keeps the drawings in step with the store, and
// tells the app when the submissions, the selection or the hovered drawing change.
import { Vector3 } from "three";
import type { App } from "@show-the-ground/05-keep-the-app-state";
import type { Ground, Pick } from "@show-the-ground/00-show-the-ground";
import type { Shape } from "@vote-on-proposals/10-define-proposal-types";
import type { Submission, SubmissionStore } from "@vote-on-proposals/20-describe-a-submission";
import { SurfaceRouter } from "./30-request-a-route";
import { DrawingTool, OUTSIDE, type Change, type LatLon, type Mode } from "./40-keep-the-drawing-state";
import { DrawingPainter, type HandleKind } from "./50-paint-the-drawings";
import { DrawingObjects } from "./55-raise-the-objects";
import { PresetPictures } from "./58-picture-the-presets";
import { DrawingChrome } from "./60-show-the-drawing-chrome";
import type { Placing } from "./70-share-the-presence";

export type { Mode };

export interface DrawOptions {
  store: SubmissionStore;
  authorId: string;
  /** The id the API labels this browser's votes with (the counting identity); defaults to authorId. */
  voterId?: string;
  /** Re-read the store this often (ms) so other participants' drawings appear live; 0 = never. */
  pollMs?: number;
}

/** What the checks drive (window.exit12n.tools): the same gestures a hand makes, without the pointer. */
export interface DrawTools {
  setMode(m: Mode): void;
  /** Place the armed preset (Place, then a click on the ground): provisional and selected until `vote(1)` saves it. */
  placeDot(p: LatLon): Promise<Submission>;
  /** Press at `from`, drag to `to`, let go: a routed line, provisional and selected until `vote(1)` saves it. */
  drawPath(from: LatLon, to: LatLon): Promise<Submission>;
  /** Grab a line's body at `grab` and drag it to `to`: a new bend there, both halves re-routed. */
  bendLine(subId: string, grab: LatLon, to: LatLon): Promise<Submission>;
  /** Drag the bend `index` to `to`. */
  moveBend(subId: string, index: number, to: LatLon): Promise<Submission>;
  /** Drag an end of a line to `to`: a new leg off that end. */
  extendLine(subId: string, end: "start" | "end", to: LatLon): Promise<Submission>;
  /** Drag a placed shape to `to`. */
  moveShape(subId: string, to: LatLon): Promise<Submission>;
  setRotation(deg: number): Promise<void>;
  setLabel(text: string): Promise<void>;
  select(id: string | null): void;
  selected(): Submission | null;
  setStyle(s: { typeId?: string; widthM?: number; shape?: Shape; color?: string }, quiet?: boolean): Promise<void>;
  setNote(text: string): Promise<void>;
  /** Vote on the selection; on a provisional drawing of mine, + saves it (with that vote). */
  vote(dir: 1 | -1 | 0): Promise<void>;
  /** Hide everyone else's drawings while drawing (the workshop's "focus" toggle). */
  setShowOthers(on: boolean): void;
  submissions(): Submission[];
  /** Every object asked for has its model (or failed): for the checks' screenshots. */
  modelsSettled(): Promise<void>;
  routeStats: { legs: number; totalMs: number };
  /** "api" or "memory": which store is behind the drawings (for the checks). */
  storeKind: string;
  /** Click the bend `index` of a line of mine: it is removed and the path re-routed (null when nothing changed). */
  removeBend(subId: string, index: number): Promise<Submission | null>;
  /** Re-read the drawings now (the live channel calls it on every change): absorbed, or while someone is mid-edit tried
   *  again a second later; a drawing in the hand that someone else has just voted on is dropped and shown fixed at once. */
  refresh(): Promise<void>;
  /** Re-read the drawings this often (ms); 0 stops it. */
  setPollMs(ms: number): void;
  /** Hear the placement under way (the ghost under the cursor, or a place waiting for its +), null once it ends: for the live channel (70). */
  onPlacing(cb: (p: Placing | null) => void): () => void;
  /** A preset's picture (58), for the live ghosts' plates. */
  pictureOf(typeId: string): string;
}

/** Select mode, the pointer over or a click on the ground: dispatched on the canvas with the spot in local metres and the
 *  drawing there (null over empty ground), or null when the pointer leaves the ground. Step 55 lifts the cluster there. */
export interface GroundPoint { x: number; y: number; drawingId: string | null }
export const GROUND_HOVER = "exit12n-ground-hover", GROUND_CLICK = "exit12n-ground-click";

const DRAG_PX = 5;
/** A grab on a drawing counts within this many screen pixels of it. */
const GRAB_PX = 8;

export async function drawProposals(app: App, ground: Ground, opts: DrawOptions): Promise<DrawTools> {
  const { grid, grids, region } = ground;
  // Drawing reaches the whole neighbourhood: route on the 1 m inner grid or the 2 m one around it.
  const router = new SurfaceRouter(grids.list.slice(0, 2));
  const act = (p: Promise<unknown>, what: string) => { p.catch((e: unknown) => app.report(e, what)); };

  let painter: DrawingPainter | null = null, objects: DrawingObjects | null = null, chrome: DrawingChrome | null = null;
  /** Where the pointer last put the ghost (the placement to come). */
  let ghostAt: Pick | null = null;
  const onChange = (c: Change) => {
    if (c.paint) { painter?.paint(); objects?.render(); }
    if (c.handles) { painter?.renderHandles(); objects?.render(); refreshGhost(); }
    if (c.chrome) {
      chrome?.render();
      ground.setArmed(tool.mode !== "select");
      if (tool.mode !== "path" && painter) { painter.setCursorKite(null); painter.hoverLineId = null; }
    }
    if (c.selection) { app.selectSubmission(tool.selectedId); if (tool.selectedId) app.setMenu(null); }
    if (c.submissions) app.setSubmissions(tool.submissions());
    announcePlacing();
  };
  const tool = new DrawingTool({
    store: opts.store, authorId: opts.authorId, voterId: opts.voterId ?? opts.authorId,
    route: (a, b) => router.route(a, b),
    toXYZ: (p, z) => grids.toLocal(p.lat, p.lon, z),
    toLatLon: ([x, y]) => grid.local.toLatLon(x, y),
    inRegion: (x, y) => region.contains(x, y),
    onChange, onError: (e, what) => app.report(e, what),
    onFixed: (_id, votes) => app.status(`Fixed: ${votes} ${votes === 1 ? "person" : "people"} voted, so it stays as it is`, "info"),
  });
  painter = new DrawingPainter(ground, tool, startHandleDrag);
  objects = new DrawingObjects(ground, tool, (e, what) => app.report(e, what));
  const pictures = new PresetPictures(objects.kit);
  chrome = new DrawingChrome(app, ground, tool, act, pictures);

  /** Metres per screen pixel at a world point, so a grab tolerance stays a few pixels at any zoom. */
  function metresPerPixel(x: number, y: number): number {
    const dist = ground.camera.position.distanceTo(new Vector3(x, ground.surfaceHeightAt(x, y), -y));
    return (2 * dist * Math.tan((ground.camera.fov * Math.PI) / 360)) / ground.canvas.clientHeight;
  }
  const grabM = (p: Pick) => Math.max(0.75, GRAB_PX * metresPerPixel(p.x, p.y));

  // ── gestures that take the pointer from the camera: a path, a reshape, a move, a knob ──
  const canvas = ground.canvas;
  const container = canvas.parentElement ?? canvas;
  // "ghost": a finger holding the placement to come (it goes down on release)
  type GestureKind = "path" | "reshape" | "move" | "ghost" | HandleKind;
  /** The gesture under way, the drawing as it was when it began (Escape puts it back), where it was pressed, and
   *  whether it has moved further than a click would. */
  let gesture: { kind: GestureKind; subId: string | null; base: Submission | null; framed: boolean; last: PointerEvent | null; from: { x: number; y: number }; dragged: boolean } | null = null;
  function take(ev: PointerEvent, kind: GestureKind, subId: string | null): void {
    ev.stopPropagation(); ev.preventDefault();
    ground.rig.enabled = false;
    gesture = { kind, subId, base: subId ? tool.subs.get(subId) ?? null : null, framed: false, last: null, from: { x: ev.clientX, y: ev.clientY }, dragged: kind === "ghost" };
    setHover(null);
    painter?.setCursorKite(null);
    painter?.setNode(null);
    if (kind !== "ghost") app.setMenu(null);
    window.addEventListener("pointermove", onGestureMove);
    window.addEventListener("pointerup", onGestureUp);
    window.addEventListener("pointercancel", onGestureUp);
  }
  function onGestureMove(ev: PointerEvent): void {
    const g = gesture;
    if (!g) return;
    g.last = ev;
    // a press that has not left the click's few pixels is still a click (on a bend: it removes it)
    if (!g.dragged && Math.hypot(ev.clientX - g.from.x, ev.clientY - g.from.y) <= DRAG_PX) return;
    g.dragged = true;
    if (g.framed) return; // one pick a frame: a drag sends far more moves than frames
    g.framed = true;
    requestAnimationFrame(() => { if (gesture === g) { g.framed = false; if (g.last) follow(g.kind, g.subId, g.last); } });
  }
  function follow(kind: GestureKind, subId: string | null, ev: PointerEvent): void {
    const p = ground.pick(ev.clientX, ev.clientY);
    if (!p) return;
    app.setCursorTier(p.tier);
    // a drag that lands outside the drawable area stops there: the boundary near it flashes
    if (!p.inRegion && kind !== "turn" && kind !== "size") { refuse(p); if (kind === "ghost") showGhost(p); return; }
    canvas.style.cursor = "";
    if (kind === "ghost") showGhost(p);
    else if (kind === "path") act(tool.pathTo(p), "Routing the path");
    else if (kind === "reshape" || kind === "start" || kind === "end") act(tool.reshapeTo(p), "Reshaping the line");
    else if (kind === "move") tool.moveTo(p);
    else if (subId) {
      const s = tool.subs.get(subId), c = s?.coords[0];
      if (!c) return;
      const dx = p.x - c[0], dy = p.y - c[1];
      if (kind === "turn") act(tool.setRotation((Math.atan2(dx, dy) * 180) / Math.PI, true), "Turning the shape");
      else act(tool.setStyle({ widthM: 2 * Math.hypot(dx, dy) }, true), "Resizing the shape");
    }
  }
  function onGestureUp(ev: PointerEvent): void {
    // a finger lifted from the ghost puts it down where it was (or is refused there)
    if (gesture?.kind === "ghost") { const p = ground.pick(ev.clientX, ev.clientY); endGesture(true); objects?.setGhost(null); if (p) place(p); return; }
    endGesture(false);
  }
  /** Let go: save what the gesture made, or with `cancel` (Escape) drop it and put the drawing back. */
  function endGesture(cancel: boolean): void {
    const g = gesture;
    window.removeEventListener("pointermove", onGestureMove);
    window.removeEventListener("pointerup", onGestureUp);
    window.removeEventListener("pointercancel", onGestureUp);
    gesture = null;
    ground.rig.enabled = true;
    app.setCursorTier(null);
    if (!g) return;
    if (cancel) {
      tool.cancelDraft(); tool.cancelReshape(); tool.cancelMove();
      if ((g.kind === "turn" || g.kind === "size") && g.base) tool.restore(g.base);
      return;
    }
    if (g.kind === "path") act(tool.endPath().then((s) => { app.status(s ? "Cast + to keep this path (Esc discards it)" : "Press on the ground and drag to draw a path", "info"); }), "Drawing the path");
    else if (g.kind === "reshape" || g.kind === "start" || g.kind === "end") act(tool.endReshape(), "Saving the line");
    else if (g.kind === "move") act(tool.endMove(), "Moving the shape");
    else if (g.kind === "turn") { const s = tool.selected(); if (s) act(tool.setRotation(s.rotationDeg ?? 0), "Turning the shape"); }
    else { const s = tool.selected(); if (s) act(tool.setStyle({ widthM: s.widthM }), "Resizing the shape"); }
  }
  // Before the camera rig hears it (capture on the scene's container): a press that starts a gesture is ours.
  container.addEventListener("pointerdown", (ev) => {
    if (ev.target !== canvas || ev.button !== 0 || ev.shiftKey || !ev.isPrimary || gesture) return;
    if (tool.mode === "place" && ev.pointerType !== "mouse" && !app.state.menu) {
      // a finger: the ghost appears under it while it is down, and goes down on release
      const p = ground.pick(ev.clientX, ev.clientY);
      take(ev, "ghost", null);
      if (p) showGhost(p);
      return;
    }
    if (tool.mode === "path") {
      const p = ground.pick(ev.clientX, ev.clientY);
      if (!p) return;
      ev.stopPropagation();
      // a line of mine under the press is reshaped (its kites showed on hover), not drawn over
      const target = grabbable(ev.clientX, ev.clientY, p);
      const line = target?.kind === "line" && !tool.isProvisional(target) ? target : null;
      if (line) {
        tool.setMode("select");
        if (tool.beginReshape(line.id, p, grabM(p))) take(ev, "reshape", line.id);
        return;
      }
      if (!p.inRegion) { refuse(p); return; }
      tool.beginPath(p);
      take(ev, "path", null);
      return;
    }
    if (tool.mode !== "select") return;
    const p = ground.pick(ev.clientX, ev.clientY);
    const target = p ? grabbable(ev.clientX, ev.clientY, p) : null;
    if (!p || !target) return;
    // a line of mine is grabbed at the node under the press; a place of mine once it is selected
    if (target.kind === "point") { if (target.id === tool.selectedId && tool.beginMove(target.id)) take(ev, "move", target.id); }
    else if (tool.beginReshape(target.id, p, grabM(p))) take(ev, "reshape", target.id);
  }, { capture: true });
  function startHandleDrag(ev: PointerEvent, subId: string, kind: HandleKind, index: number): void {
    if (ev.button !== 0 || gesture) return;
    const s = tool.subs.get(subId);
    if (!s) return;
    if (kind === "start" || kind === "end" || kind === "bend") {
      if (tool.mode !== "select") tool.setMode("select"); // a hovered line's kite, with Draw path armed
      const w = s.waypoints?.[kind === "start" ? 0 : kind === "end" ? s.waypoints.length - 1 : index];
      const want = kind === "bend" ? "move" : `extend-${kind}`;
      if (!w || tool.beginReshape(subId, grid.local.toLatLon(w[0], w[1]), 0.01) !== want) { tool.cancelReshape(); return; }
      take(ev, kind === "bend" ? "reshape" : kind, subId);
      return;
    }
    take(ev, kind, subId);
  }
  /** A line of mine to change within grabbing distance of a point (Draw path reshapes it rather than drawing over it). */
  function lineOfMineAt(p: Pick): Submission | null {
    const hit = tool.hitTest(p.x, p.y, grabM(p));
    return hit && hit.kind === "line" && tool.editable(hit) && !tool.isProvisional(hit) ? hit : null;
  }
  /** The drawing a press at a client pixel takes: one of mine no one else has voted on, met first along the press (its
   *  object, or its footprint on the ground), never one behind a scanned tree, a building, a bridge or a pier. */
  function grabbable(clientX: number, clientY: number, p: Pick): Submission | null {
    const first = objects?.firstHit(clientX, clientY) ?? null;
    const groundM = ground.camera.position.distanceTo(new Vector3(p.x, p.z, -p.y));
    // something stands clear of the ground in front of the press point (lane strips lie on it: the footprint decides)
    const sub = first && first.distance < groundM - 0.5 ? (first.id ? tool.subs.get(first.id) ?? null : null) : tool.hitTest(p.x, p.y, grabM(p));
    return sub && tool.editable(sub) ? sub : null;
  }
  /** The hollow circle on the node of a line of mine under the pointer (none on anything else). */
  function showNode(line: Submission | null, p: Pick | null): void {
    painter?.setNode(line && p ? tool.nodeAt(line.id, p.x, p.y, grabM(p)) : null);
  }
  /** Refused here (outside the drawable area): the not-allowed cursor, the boundary flashed near the point, a word. */
  function refuse(p: Pick): void {
    canvas.style.cursor = "not-allowed";
    ground.flashBoundary(p.x, p.y);
    app.status(`Outside the study area: ${OUTSIDE}`, "info");
  }
  /** Put the armed preset down at a point, as the ghost showed it (refused outside the drawable area). */
  function place(p: Pick): void {
    if (!p.inRegion) { refuse(p); return; }
    act(tool.placeDot(p).then(() => app.status("Cast + to place it (Esc discards it)", "info")), "Placing the proposal");
  }

  // ── the ghost: the placement to come, under the cursor (or the finger) ──
  function showGhost(p: Pick | null): void {
    ghostAt = p;
    const st = tool.style;
    objects?.setGhost(p && tool.mode === "place" && !app.state.menu
      ? { typeId: st.typeId, widthM: st.widthM, shape: st.shape, color: st.color, rotationDeg: tool.placeTurnDeg, x: p.x, y: p.y, ok: p.inRegion }
      : null);
    announcePlacing();
  }
  // the placement under way, for the live channel: heard only when it changes
  const placingListeners = new Set<(p: Placing | null) => void>();
  let placingKey = "null";
  function announcePlacing(): void {
    if (!placingListeners.size) return;
    const sel = tool.selected(), at = sel?.coords[0], st = tool.style;
    const p: Placing | null = sel && at && sel.kind === "point" && tool.isProvisional(sel)
      ? { id: sel.id, typeId: sel.typeId, label: sel.label ?? null, x: at[0], y: at[1], rotationDeg: sel.rotationDeg ?? 0, shape: sel.shape ?? "circle", widthM: sel.widthM }
      : ghostAt?.inRegion && tool.mode === "place" && !app.state.menu
        ? { typeId: st.typeId, label: null, x: ghostAt.x, y: ghostAt.y, rotationDeg: tool.placeTurnDeg, shape: st.shape, widthM: st.widthM }
        : null;
    const key = JSON.stringify(p);
    if (key === placingKey) return;
    placingKey = key;
    for (const cb of placingListeners) cb(p);
  }
  /** The ghost follows the tool: turned with it, gone when Place is not armed or its menu is open. */
  function refreshGhost(): void {
    if (!objects?.ghost && !ghostAt) return;
    showGhost(ghostAt);
  }
  app.on("menu", () => refreshGhost());
  // Shift and the wheel turn the selected shape of mine (5° a notch), saved once the wheel rests; with Place
  // armed they turn the ghost, the placement to come.
  let turnTimer: ReturnType<typeof setTimeout> | null = null;
  container.addEventListener("wheel", (ev) => {
    if (ev.shiftKey && tool.mode === "place") {
      ev.preventDefault(); ev.stopPropagation();
      tool.turnPlacement(Math.sign(ev.deltaY || ev.deltaX) * 5);
      return;
    }
    const sel = tool.selected();
    if (!ev.shiftKey || !sel || sel.kind !== "point" || !tool.editable(sel)) return;
    ev.preventDefault(); ev.stopPropagation();
    const deg = (sel.rotationDeg ?? 0) + Math.sign(ev.deltaY || ev.deltaX) * 5;
    act(tool.setRotation(deg, true), "Turning the shape");
    if (turnTimer) clearTimeout(turnTimer);
    turnTimer = setTimeout(() => { turnTimer = null; const s = tool.selected(); if (s) act(tool.setRotation(s.rotationDeg ?? 0), "Turning the shape"); }, 400);
  }, { capture: true, passive: false });

  // ── clicks: place, select ──────────────────────────────────────────────
  let down: { x: number; y: number; button: number } | null = null;
  canvas.addEventListener("pointerdown", (ev) => { down = { x: ev.clientX, y: ev.clientY, button: ev.button }; });
  canvas.addEventListener("pointerup", (ev) => {
    const d = down; down = null;
    if (!d || d.button !== 0 || Math.hypot(ev.clientX - d.x, ev.clientY - d.y) > DRAG_PX) return;
    onClick(ev.clientX, ev.clientY);
  });
  // A double-click recentres the camera, only with the select tool.
  ground.rig.recentreOnDoubleClick = () => tool.mode === "select";
  function onClick(clientX: number, clientY: number) {
    const p = ground.pick(clientX, clientY);
    if (tool.mode === "place") {
      if (!p) return;
      showGhost(null);
      place(p);
      return;
    }
    if (tool.mode !== "select") return;
    if (!p) { tool.select(null); canvas.dispatchEvent(new CustomEvent<GroundPoint | null>(GROUND_CLICK, { detail: null })); return; }
    const hit = tool.hitTest(p.x, p.y, grabM(p));
    tool.select(hit ? hit.id : null);
    canvas.dispatchEvent(new CustomEvent<GroundPoint | null>(GROUND_CLICK, { detail: { x: p.x, y: p.y, drawingId: hit?.id ?? null } }));
  }

  // ── hover: the drawing under the pointer (lifted, outlined, and listed by the hotspot step's card) ──
  let hoverFrame = false, hoverAt: { x: number; y: number } | null = null;
  function setHover(h: { id: string; x: number; y: number } | null): void {
    const id = h?.id ?? null;
    if (painter && painter.hoverId !== id) { painter.hoverId = id; painter.paint(); }
    if (objects && objects.hoverId !== id) { objects.hoverId = id; objects.render(); }
    app.setHover(h ? { id: h.id, clientX: h.x, clientY: h.y } : null);
  }
  canvas.addEventListener("pointermove", (ev) => {
    if (gesture || ev.buttons) { if (!gesture) setHover(null); return; }
    hoverAt = { x: ev.clientX, y: ev.clientY };
    if (hoverFrame) return;
    hoverFrame = true;
    requestAnimationFrame(() => {
      hoverFrame = false;
      if (!hoverAt || gesture) return;
      const { x, y } = hoverAt;
      const p = ground.pick(x, y);
      if (tool.mode === "place") {
        canvas.style.cursor = p?.inRegion ? "crosshair" : "not-allowed";
        app.setCursorTier(p ? p.tier : null);
        setHover(null);
        painter?.setNode(null);
        showGhost(p);
        return;
      }
      if (tool.mode === "path") {
        app.setCursorTier(p ? p.tier : null);
        // over a line of mine: lift it and show its kites (it can be reshaped); over open ground: where a path would start
        const near = p ? lineOfMineAt(p) : null;
        const line = near && p && grabbable(x, y, p)?.id === near.id ? near : null;
        setHoverLine(line?.id ?? null);
        setHover(line ? { id: line.id, x, y } : null);
        showNode(line, p);
        canvas.style.cursor = line ? "move" : p?.inRegion ? "crosshair" : "not-allowed";
        painter?.setCursorKite(!line && p?.inRegion ? { x: Math.round(p.x), y: Math.round(p.y) } : null);
        return;
      }
      app.setCursorTier(null);
      const hit = p ? tool.hitTest(p.x, p.y, grabM(p)) : null;
      // a line of mine to change shows the node a press would take; a place of mine moves once selected
      // (only where a press would take it: nothing standing in front)
      const grab = hit && p && tool.editable(hit) && (hit.kind === "line" || hit.id === tool.selectedId) ? grabbable(x, y, p) : null;
      const line = grab?.kind === "line" ? grab : null;
      showNode(line, p);
      canvas.style.cursor = grab ? "move" : hit ? "pointer" : "";
      setHover(hit ? { id: hit.id, x, y } : null);
      canvas.dispatchEvent(new CustomEvent<GroundPoint | null>(GROUND_HOVER, { detail: p ? { x: p.x, y: p.y, drawingId: hit?.id ?? null } : null }));
    });
  });
  function setHoverLine(id: string | null): void {
    if (!painter || painter.hoverLineId === id) return;
    painter.hoverLineId = id;
    painter.renderHandles();
  }
  canvas.addEventListener("pointerleave", () => {
    hoverAt = null; app.setCursorTier(null); setHover(null); setHoverLine(null); painter?.setCursorKite(null); painter?.setNode(null);
    canvas.dispatchEvent(new CustomEvent<GroundPoint | null>(GROUND_HOVER, { detail: null }));
    if (gesture?.kind !== "ghost") showGhost(null);
  });

  // ── the keyboard ───────────────────────────────────────────────────────
  window.addEventListener("keydown", (ev) => {
    const t = ev.target as HTMLElement | null;
    if (t && t !== document.body && !(t instanceof HTMLCanvasElement)) return;
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (ev.key === "Escape") {
      if (gesture) { endGesture(true); objects?.setGhost(null); return; }
      // the preset (and the ghost) cleared, an unconfirmed drawing discarded
      tool.select(null); app.setMenu(null); if (tool.mode !== "select") tool.setMode("select");
      showGhost(null); painter?.setCursorKite(null); setHoverLine(null);
      app.clearStatus();
      return;
    }
    if ((ev.key === "r" || ev.key === "R") && tool.mode === "place") { tool.turnPlacement(ev.shiftKey ? -15 : 15); return; }
    const sel = tool.selected();
    if ((ev.key === "Delete" || ev.key === "Backspace") && sel && tool.editable(sel)) act(tool.removeSelected(), "Deleting the drawing");
    if ((ev.key === "r" || ev.key === "R") && sel?.kind === "point" && tool.editable(sel)) act(tool.setRotation((sel.rotationDeg ?? 0) + (ev.shiftKey ? -15 : 15)), "Turning the shape");
  });

  // ── load existing, then keep in step with the room ─────────────────────
  tool.absorb(await opts.store.list());
  chrome.render();
  app.setSubmissions(tool.submissions());
  // Not absorbed while someone is mid-edit: a gesture, a field of the card or the popup (a refresh would put the
  // stored note or width back under their cursor), a Shift-wheel turn waiting to be saved; and a list asked for
  // before the tool's last change is stale.
  const editing = () => { const a = document.activeElement; return !!a && !!a.closest("#draw-card, #shape-popup") && a.matches("input, textarea, select"); };
  let retry: ReturnType<typeof setTimeout> | null = null;
  async function refresh(): Promise<void> {
    const asked = Date.now();
    const fresh = await opts.store.list();
    // the drawing in the hand was just voted on by someone else: the gesture drops, and it shows fixed
    const held = gesture?.subId ?? tool.holding();
    const now = held ? fresh.find((s) => s.id === held) : undefined;
    if (now && tool.mine(now) && tool.fixed(now)) {
      endGesture(true); tool.cancelReshape(); tool.cancelMove();
      tool.absorb(fresh);
      app.status(`Fixed: ${now.votes.length} ${now.votes.length === 1 ? "person" : "people"} voted, so it stays as it is`, "info");
      return;
    }
    if (gesture || tool.busy() || editing() || turnTimer || tool.lastChangeAt >= asked) {
      retry ??= setTimeout(() => { retry = null; void refresh().catch((e: unknown) => app.report(e, "Refreshing the drawings")); }, 1000);
      return;
    }
    tool.absorb(fresh);
  }
  let failing = false, poll: ReturnType<typeof setInterval> | null = null;
  const tick = async () => {
    try {
      await refresh();
      if (failing) { failing = false; app.clearStatus(); }
    } catch (e) {
      // Say so once while the store is unreachable, not every 3 s.
      if (!failing) app.report(e, "Refreshing the drawings");
      failing = true;
    }
  };
  const setPollMs = (ms: number) => { if (poll) clearInterval(poll); poll = ms > 0 ? setInterval(() => void tick(), ms) : null; };
  setPollMs(opts.pollMs ?? 0);

  const gestureDone = (s: Submission | null): Submission => { if (!s) throw new Error("the drawing did not change (outside the editable area, or no route)"); return s; };
  return {
    storeKind: app.state.storeKind,
    setMode: (m) => tool.setMode(m), placeDot: (p) => tool.placeDot(p), select: (id) => tool.select(id), selected: () => tool.selected(),
    setStyle: (s, quiet) => tool.setStyle(s, quiet), setNote: (t) => tool.setNote(t), vote: (d) => tool.vote(d), setShowOthers: (on) => tool.setShowOthers(on),
    setRotation: (deg) => tool.setRotation(deg), setLabel: (text) => tool.setLabel(text),
    routeStats: tool.routeStats, submissions: () => tool.submissions(), modelsSettled: () => objects!.kit.settled(),
    async drawPath(from, to) {
      if (tool.mode !== "path") tool.setMode("path");
      tool.beginPath(from);
      await tool.pathTo(to);
      return gestureDone(await tool.endPath());
    },
    bendLine: (id, grab, to) => tool.bendLine(id, grab, to),
    moveBend: (id, i, to) => tool.moveBend(id, i, to),
    extendLine: (id, end, to) => tool.extendLine(id, end, to),
    async moveShape(id, to) {
      if (!tool.beginMove(id)) throw new Error("not a placed shape of mine to change");
      tool.moveTo(to);
      return gestureDone(await tool.endMove());
    },
    removeBend: (id, i) => tool.removeBend(id, i),
    refresh, setPollMs,
    onPlacing(cb) { placingListeners.add(cb); return () => { placingListeners.delete(cb); }; },
    pictureOf: (id) => pictures.url(id),
  };
}
