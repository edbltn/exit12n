// Step 30: drawing on the ground. Place a preset by clicking the ground (its ghost follows
// the cursor first, turned with R, Shift+R, the wheel or a two-finger scroll over it and
// resized with a pinch over it; on a touch screen a finger that moves pans the camera, one held still
// for 150 ms takes it (it follows the finger and goes down on release, never on a cancelled touch), a
// tap puts it down, and a second finger pinches it when it starts on it, else the camera); draw a path by pressing on the ground and dragging
// (it follows the surface's shortest way, routed by the worker), its kites showing as it goes;
// reshape a line by dragging it from the node under the pointer (a hollow circle every 0.5 m
// along it, and on its bends and ends: a bend made or moved there, an end moved, its leg
// re-routed) or a kite, and click a bend to
// remove it; move a placed shape by dragging it, resize it by its selection box's corners and
// turn it by its stem (or the wheel, a two-finger scroll, a pinch, R, or the popup). Every
// drawing is a Submission, saved with its author's + the moment it is put down. A refused point
// flashes the boundary near it. My drawings answer a drag whoever has voted on them; someone
// else's once it is selected, the change saved as a new drawing of mine with my + (a fork);
// either only where nothing (a scanned tree, a building) stands in front of it. What is already
// there can be proposed about too (65): in Select, a tree, court, playground, plaza or walk path
// under the pointer wears its "here today" outline and tag; a click opens its panel (Remove,
// Move); Remove saves a remove-<kind> on its footprint, Move arms a placement (or a path) of the
// same thing, saved as a move-<kind> from where it stands.
// This front door wires the tool (40) to the pointer and the keyboard, the painter (50),
// the objects (55), the chrome (60) and what is there (65), keeps the drawings in step with
// the store, and tells the app when the submissions, the selection or the hovered drawing change.
import { Vector3 } from "three";
import type { App } from "@show-the-ground/05-keep-the-app-state";
import type { Ground, Pick } from "@show-the-ground/00-show-the-ground";
import { TYPES_BY_ID, nameOf, type Shape } from "@vote-on-proposals/10-define-proposal-types";
import { changeOf, netVotes, type Submission, type SubmissionStore } from "@vote-on-proposals/20-describe-a-submission";
import { SurfaceRouter } from "./30-request-a-route";
import { DrawingTool, OUTSIDE, plainName, scaledWidth, selectionBox, snapTurn, type Change, type LatLon, type Mode, type ViewerHidden } from "./40-keep-the-drawing-state";
import type { History } from "./45-remember-the-actions";
import { DrawingPainter, metresPerPixel, type HandleKind } from "./50-paint-the-drawings";
import { DrawingObjects } from "./55-raise-the-objects";
import { PresetPictures } from "./58-picture-the-presets";
import { DrawingChrome, shortcutsApplyTo, undoKeyOf, undoKeysApplyTo, type OtherHere, type PickItem } from "./60-show-the-drawing-chrome";
import { UndoButtons } from "./62-offer-undo-and-redo";
import { ChangeObjects, loadWhatIsThere, pickStanding, thingName, thingUnderPointer, type Thing, type ThereStats, type WhatIsThere } from "./65-pick-what-is-there";
import type { Placing } from "./70-share-the-presence";
import { touchPressIs, RIG, type PanStart } from "@show-the-ground/35-rig-the-camera";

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
  /** Place the armed preset (Place, then a click on the ground): saved with my + and selected. */
  placeDot(p: LatLon): Promise<Submission>;
  /** Press at `from`, drag to `to`, let go: a routed line, saved with my + and selected. */
  drawPath(from: LatLon, to: LatLon): Promise<Submission>;
  /** Grab a line's body at `grab` and drag it to `to`: a new bend there, both halves re-routed. */
  bendLine(subId: string, grab: LatLon, to: LatLon): Promise<Submission>;
  /** Drag the bend `index` to `to`. */
  moveBend(subId: string, index: number, to: LatLon): Promise<Submission>;
  /** Drag an end's "+" to `to`: a new leg off that end. */
  extendLine(subId: string, end: "start" | "end", to: LatLon): Promise<Submission>;
  /** Drag an end of a line to `to` (snapped to the 0.5 m grid): its first or last leg re-routed, no leg added. */
  moveEnd(subId: string, end: "start" | "end", to: LatLon): Promise<Submission>;
  /** Drag a placed shape to `to`. */
  moveShape(subId: string, to: LatLon): Promise<Submission>;
  setRotation(deg: number): Promise<void>;
  setLabel(text: string): Promise<void>;
  select(id: string | null): void;
  selected(): Submission | null;
  setStyle(s: { typeId?: string; widthM?: number; shape?: Shape; color?: string }, quiet?: boolean): Promise<void>;
  setNote(text: string): Promise<void>;
  /** Vote on the selection. */
  vote(dir: 1 | -1 | 0): Promise<void>;
  /** Hide everyone else's drawings while drawing (the workshop's "focus" toggle). */
  setShowOthers(on: boolean): void;
  /** How strongly each drawing shows (the hotspot step's Mine / Others' view and width fade). */
  setOpacity(f: (s: Submission) => number): void;
  /** Who else is at a drawing's spot, for its card's "Here too" rows: the hotspot step's cluster mates (given here), plus
   *  the drawings whose footprints overlap it (found here), each once. */
  setOthersHere(clusterMates: (id: string) => OtherHere[]): void;
  submissions(): Submission[];
  /** The drawings this viewer hid with the View window's eye (kept in this browser): not drawn, out of the heat. */
  readonly viewerHidden: ViewerHidden;
  /** Every object asked for has its model (or failed): for the checks' screenshots. */
  modelsSettled(): Promise<void>;
  routeStats: { legs: number; totalMs: number };
  /** "api" or "memory": which store is behind the drawings now (for the checks; it changes when the API answers late). */
  readonly storeKind: string;
  /** Swap the store under the drawings (the votes API answered after a start without it): what was drawn meanwhile
   *  is saved there as the author's own, then the store's list is taken as the truth. */
  setStore(next: { store: SubmissionStore; authorId: string; voterId: string }): Promise<void>;
  /** The drawings put down whose save failed so far (kept on the map, tried again). */
  unsaved(): Submission[];
  /** Try again now to save them (the app calls it when the browser is back online). */
  retrySaves(): Promise<void>;
  /** My saved drawings with no + left on them (hidden from the map); `showAgain` casts my + back on one. */
  hiddenOfMine(): Submission[];
  showAgain(id: string): Promise<void>;
  /** Take my + back from the selection (hidden, never deleted; Undo for 5 s), as Backspace and the card's "−" do. */
  withdrawSelected(): Promise<void>;
  undoWithdraw(): Promise<boolean>;
  /** Click the bend `index` of a line I may shape: it is removed and the path re-routed (null when nothing changed). */
  removeBend(subId: string, index: number): Promise<Submission | null>;
  /** Re-read the drawings now (the live channel calls it on every change): absorbed, or while someone is mid-edit tried
   *  again a second later. */
  refresh(): Promise<void>;
  /** Re-read the drawings this often (ms); 0 stops it. */
  setPollMs(ms: number): void;
  /** Hear the placement under way (the ghost under the cursor, or a place waiting for its +), null once it ends: for the live channel (70). */
  onPlacing(cb: (p: Placing | null) => void): () => void;
  /** A preset's picture (58), for the live ghosts' plates. */
  pictureOf(typeId: string): string;
  /** What is already there (65), once loaded: the index of the trees, play areas and walk paths on the board. */
  whatIsThere(): Promise<WhatIsThere>;
  /** The thing already there under a local point (a tree by its crown, a path by its strip, an area by its ring), or null. */
  thingAt(x: number, y: number): Thing | null;
  /** Select a thing already there (its here-today card: − / +), or none. */
  selectThing(t: Thing | null): void;
  selectedThing(): Thing | null;
  /** My − on the selected thing (its remove-<kind> made if there is none); the thing stays selected. */
  proposeRemoval(): Promise<Submission>;
  /** Propose to move the selected thing: Place (or Draw path) armed with it; the next placement is its move. */
  beginMoveExisting(): void;
  /** What loading the things cost and what it found, and how many objects of its own the step holds now (null until loaded). */
  thereStats(): (ThereStats & { courts: number; copies: number }) | null;
  /** This viewer's actions, for Undo and Redo (45): the buttons, the keys and the checks run it. */
  readonly history: History;
  /** Put another step's action in the same history (the Mine and Others' switches): its undo and redo. */
  remember(label: string, undo: () => void, redo: () => void): void;
  /** The drawings on the map now (the checks: a placement undone is off it). */
  visible(): Submission[];
  /** How many store writes are on their way. */
  writesInFlight(): number;
}

/** Select mode, the pointer over or a click on the ground: dispatched on the canvas with the spot in local metres and the
 *  drawing there (null over empty ground), or null when the pointer leaves the ground. Step 55 lifts the cluster there. */
export interface GroundPoint { x: number; y: number; drawingId: string | null }
export const GROUND_HOVER = "exit12n-ground-hover", GROUND_CLICK = "exit12n-ground-click";

const DRAG_PX = 5;
/** A grab on a drawing counts within this many screen pixels of it. */
const GRAB_PX = 8;
/** Said when a drawing's first save failed: it is kept, and saved when the API answers. */
const NOT_SAVED_YET = "Not saved yet: the votes API did not answer. It stays on the map and is saved when it does";

export async function drawProposals(app: App, ground: Ground, opts: DrawOptions): Promise<DrawTools> {
  const { grid, grids, region } = ground;
  /** The store behind the drawings now (swapped by setStore when the API answers late). */
  let store = opts.store;
  // Drawing reaches the whole neighbourhood: route on the 1 m inner grid or the 2 m one around it.
  const router = new SurfaceRouter(grids.list.slice(0, 2));
  const act = (p: Promise<unknown>, what: string) => { p.catch((e: unknown) => app.report(e, what)); };

  let painter: DrawingPainter | null = null, objects: DrawingObjects | null = null, chrome: DrawingChrome | null = null;
  let changes: ChangeObjects | null = null;
  /** The things already there (65), once loaded. */
  let there: WhatIsThere | null = null, thereStats: ThereStats | null = null;
  /** Where the pointer last put the ghost (the placement to come). */
  let ghostAt: Pick | null = null;
  /** A copy under way (the card's Copy, or Cmd/Ctrl+V): the type armed for it, and the note and name the copy gets. */
  let copying: { typeId: string; note: string | null; label: string | null } | null = null;
  /** The drawing Cmd/Ctrl+C remembered, for Cmd/Ctrl+V. */
  let copiedId: string | null = null;
  const onChange = (c: Change) => {
    // a copy under way ends when its placement is no longer armed (Escape, Select, another preset, or it was put down)
    if (copying && (tool.mode === "select" || tool.style.typeId !== copying.typeId)) copying = null;
    if (c.paint) { painter?.paint(); objects?.render(); changes?.render(tool.visibleChanges()); }
    if (c.handles) { painter?.renderHandles(); objects?.render(); refreshGhost(); }
    if (c.chrome) {
      // the selection's card, a drawing's or (here today) a thing's, by the same code (60)
      chrome?.render();
      // the tag over the selected or hovered thing follows its votes: "· removal leads" while more would remove it
      const tagged = tool.selectedThing ?? painter?.hoverThing ?? null;
      changes?.setTag(tagged, !!tagged && tool.removalLeads(tagged));
      ground.setArmed(tool.mode !== "select");
      if (tool.mode !== "path" && painter) { painter.setCursorKite(null); painter.hoverLineId = null; }
    }
    if (c.selection) {
      // a thing already there, selected, takes the rail as a drawing would (the hotspot card steps aside)
      app.selectSubmission(tool.selectedId ?? (tool.selectedThing ? `existing:${tool.selectedThing.id}` : null));
      if (tool.selectedId || tool.selectedThing) app.setMenu(null);
      const tagged = tool.selectedThing ?? painter?.hoverThing ?? null;
      changes?.setTag(tagged, !!tagged && tool.removalLeads(tagged));
    }
    if (c.submissions) app.setSubmissions(tool.submissions());
    // the rail's "Yours, hidden: N" line (20/70): my drawings left with no +, each brought back with my +
    // the rail's "Yours, hidden · Show again" line is gone (Eric, 2026-11-04): the View window's Proposals list carries them
    announcePlacing();
  };
  const tool = new DrawingTool({
    store, authorId: opts.authorId, voterId: opts.voterId ?? opts.authorId,
    route: (a, b) => router.route(a, b),
    toXYZ: (p, z) => grids.toLocal(p.lat, p.lon, z),
    toLatLon: ([x, y]) => grid.local.toLatLon(x, y),
    inRegion: (x, y) => region.contains(x, y),
    onChange, onError: (e, what) => app.report(e, what),
  });
  painter = new DrawingPainter(ground, tool, startHandleDrag);
  objects = new DrawingObjects(ground, tool, (e, what) => app.report(e, what));
  const pictures = new PresetPictures(objects.kit);
  chrome = new DrawingChrome(app, ground, tool, act, pictures);
  chrome.onCopy = (s) => beginCopy(s);
  const undoButtons = new UndoButtons(app, tool, act);
  changes = new ChangeObjects(ground, objects.kit);
  // the things already there load beside the structures (the same tree table, the play areas, the walk paths)
  const thereReady = loadWhatIsThere(ground).then((r) => { there = r.there; thereStats = r.stats; changes?.setThings(r.there); return r.there; });
  thereReady.catch((e: unknown) => app.report(e, "What is there"));
  // the existing courts' objects only near enough (the tiles paint the courts from afar)
  ground.onFrame(() => { if (changes?.setZoom(ground.rig.pose.distance)) ground.requestRender(); });

  const grabM = (p: Pick) => Math.max(0.75, GRAB_PX * metresPerPixel(ground, p.x, p.y));

  // ── gestures that take the pointer from the camera: a path, a reshape, a move, a knob ──
  const canvas = ground.canvas;
  const container = canvas.parentElement ?? canvas;
  // "ghost": a finger holding the placement to come (it goes down on release); "pinch": two fingers resizing and
  // turning the ghost or the selected place
  type GestureKind = "path" | "reshape" | "move" | "ghost" | "pinch" | HandleKind;
  /** Two fingers on the ghost or the selection: where each is, how far apart and at what angle they began, and the
   *  width and turn then. */
  interface Pinch { at: Map<number, { x: number; y: number }>; sep: number; angle: number; widthM: number; turnDeg: number }
  /** The gesture under way, the drawing as it was when it began (Escape puts it back), where it was pressed (and by
   *  which pointer), whether it has moved further than a click would, the box corner grabbed, and a pinch. */
  let gesture: { kind: GestureKind; subId: string | null; base: Submission | null; framed: boolean; last: PointerEvent | null; from: { x: number; y: number }; pointerId: number; dragged: boolean;
    corner: [number, number] | null; pinch: Pinch | null; press: { x: number; y: number; t: number } | null; selBefore: string | null } | null = null;
  let pressSel: string | null = null;
  function take(ev: PointerEvent, kind: GestureKind, subId: string | null, corner: [number, number] | null = null): void {
    ev.stopPropagation(); ev.preventDefault();
    ground.rig.enabled = false;
    gesture = { kind, subId, base: subId ? tool.subs.get(subId) ?? null : null, framed: false, last: null, from: { x: ev.clientX, y: ev.clientY }, pointerId: ev.pointerId, dragged: kind === "ghost", corner, pinch: null, press: null, selBefore: pressSel };
    setHover(null);
    setHoverThing(null);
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
    if (g.pinch) { pinchTo(g.pinch, ev); return; }
    if (ev.pointerId !== g.pointerId) return;
    // a finger whose hold was called on a stalled frame, but whose own events say it moved first: it was a pan
    if (g.kind === "ghost" && g.press) {
      const is = touchPressIs(Math.hypot(ev.clientX - g.press.x, ev.clientY - g.press.y), ev.timeStamp - g.press.t);
      if (is === "pan") { ghostToCamera(ev); return; }
      if (is === "hold") g.press = null;
    }
    g.last = ev;
    // a press that has not left the click's few pixels is still a click (on a bend: it removes it)
    if (!g.dragged && Math.hypot(ev.clientX - g.from.x, ev.clientY - g.from.y) <= DRAG_PX) return;
    g.dragged = true;
    if (g.framed) return; // one pick a frame: a drag sends far more moves than frames
    g.framed = true;
    requestAnimationFrame(() => { if (gesture === g) { g.framed = false; if (g.last) follow(g, g.last); } });
  }
  /** A line's reshape: a grab on its body or a kite. */
  const reshapes = (k: GestureKind) => k === "reshape" || k === "start" || k === "end";
  function follow(g: NonNullable<typeof gesture>, ev: PointerEvent): void {
    const { kind, subId } = g;
    const p = ground.pick(ev.clientX, ev.clientY);
    if (!p) return;
    app.setCursorTier(p.tier);
    // a drag that lands outside the drawable area stops there: the boundary near it flashes
    if (!p.inRegion && kind !== "rotate" && kind !== "corner") { refuse(p); if (kind === "ghost") showGhost(p); return; }
    canvas.style.cursor = "";
    if (kind === "ghost") showGhost(p);
    else if (kind === "path") act(tool.pathTo(p), "Routing the path");
    else if (reshapes(kind)) act(tool.reshapeTo(p), "Reshaping the line");
    else if (kind === "move") tool.moveTo(p);
    else if (subId && g.base) {
      const c = g.base.coords[0];
      if (!c) return;
      if (kind === "rotate") {
        // the stem points where the pointer is, clockwise from north, on 5° (Shift: 15°) steps
        const deg = snapTurn((Math.atan2(p.x - c[0], p.y - c[1]) * 180) / Math.PI, ev.shiftKey);
        act(tool.setRotation(deg, true), "Turning the shape");
        painter?.setReadout({ x: p.x, y: p.y, text: `${deg}°` });
      } else if (kind === "corner" && g.corner) {
        const w = scaledWidth(g.base, g.corner, [p.x, p.y]);
        act(tool.setStyle({ widthM: w }, true), "Resizing the shape");
        painter?.setReadout({ x: p.x, y: p.y, text: `${w.toFixed(1)} m` });
      }
    }
  }
  function onGestureUp(ev: PointerEvent): void {
    const g = gesture;
    // a pinch ends when either finger lifts; another pointer's lift is not this gesture's
    if (g && !g.pinch && ev.pointerId !== g.pointerId) return;
    // a cancelled touch (an edge swipe, a notification, a palm) puts nothing down
    if (g?.kind === "ghost" && ev.type === "pointercancel") { endGesture(true); objects?.setGhost(null); changes?.setGhost(null); showGhost(null); return; }
    // a finger lifted from the ghost puts it down where it was (or is refused there)
    if (g?.kind === "ghost") { const p = ground.pick(ev.clientX, ev.clientY); endGesture(true); objects?.setGhost(null); changes?.setGhost(null); if (p) place(p); return; }
    // a pinched ghost is resized, not put down: the next touch shows it again
    if (g?.kind === "pinch" && !g.base) { endGesture(false); showGhost(null); return; }
    endGesture(false);
  }
  /** A second finger while the first holds the ghost (both on it) or the selected place (or presses it): the two pinch
   *  it. A second finger anywhere else, or while the first is still undecided, goes on to the camera with the first. */
  function startPinch(ev: PointerEvent): boolean {
    if (touch && ev.pointerId !== touch.pointerId) { disarmTouch(); return false; }
    const g = gesture;
    if (!g || g.pinch || ev.pointerType !== "touch" || (g.kind !== "ghost" && g.kind !== "move")) return false;
    if (g.kind === "ghost" && !overGhost(ground.pick(ev.clientX, ev.clientY))) {
      ghostToCamera({ pointerId: g.pointerId, clientX: g.last?.clientX ?? g.from.x, clientY: g.last?.clientY ?? g.from.y, timeStamp: ev.timeStamp });
      return false;
    }
    ev.stopPropagation(); ev.preventDefault();
    if (g.kind === "move") tool.cancelMove();
    const first = { x: g.last?.clientX ?? g.from.x, y: g.last?.clientY ?? g.from.y }, second = { x: ev.clientX, y: ev.clientY };
    const sel = g.kind === "move" ? tool.selected() : null;
    g.pinch = { at: new Map([[g.pointerId, first], [ev.pointerId, second]]), sep: Math.max(1, Math.hypot(second.x - first.x, second.y - first.y)),
      angle: Math.atan2(second.y - first.y, second.x - first.x), widthM: sel ? sel.widthM : tool.style.widthM, turnDeg: sel ? sel.rotationDeg ?? 0 : tool.placeTurnDeg };
    g.kind = "pinch";
    g.base = sel;
    return true;
  }
  function pinchTo(pn: Pinch, ev: PointerEvent): void {
    const at = pn.at.get(ev.pointerId);
    if (!at || !gesture) return;
    at.x = ev.clientX; at.y = ev.clientY;
    gesture.dragged = true;
    const [a, b] = [...pn.at.values()] as [{ x: number; y: number }, { x: number; y: number }];
    const factor = Math.hypot(b.x - a.x, b.y - a.y) / pn.sep;
    // fingers turning clockwise on the screen turn the shape clockwise on the map
    const turn = pn.turnDeg + ((Math.atan2(b.y - a.y, b.x - a.x) - pn.angle) * 180) / Math.PI;
    if (gesture?.base) {
      act(tool.setRotation(turn, true), "Turning the shape");
      act(tool.setStyle({ widthM: pn.widthM * factor }, true), "Resizing the shape");
    } else {
      tool.resizePlacement((pn.widthM * factor) / tool.style.widthM);
      tool.turnPlacement(turn - tool.placeTurnDeg);
    }
  }
  /** The finger holding the ghost goes to the camera instead (a pan after all, or a second finger off the ghost): the
   *  ghost is dropped, nothing is put down, and the rig pans from where the finger is. */
  function ghostToCamera(first: PanStart): void {
    endGesture(true); objects?.setGhost(null); changes?.setGhost(null); showGhost(null);
    ground.rig.beginPan(first);
  }
  // A finger with an object armed: the camera has it (and pans) until it is held still for RIG.touchHoldMs; then the
  // ghost is in the hand and goes down where it is lifted. A tap places through the click; a cancel places nothing.
  let touch: { pointerId: number; x: number; y: number; t: number; last: PointerEvent; timer: ReturnType<typeof setTimeout> } | null = null;
  function armTouch(ev: PointerEvent): void {
    disarmTouch();
    const t = { pointerId: ev.pointerId, x: ev.clientX, y: ev.clientY, t: ev.timeStamp, last: ev, timer: setTimeout(() => { if (touch === t) holdTouch(t.last); }, RIG.touchHoldMs) };
    touch = t;
    // in the capture phase, before the rig hears the move: a hold decided on it takes the move from the camera
    window.addEventListener("pointermove", onTouchMove, true);
    window.addEventListener("pointerup", onTouchEnd);
    window.addEventListener("pointercancel", onTouchEnd);
  }
  function disarmTouch(): void {
    if (!touch) return;
    clearTimeout(touch.timer);
    touch = null;
    window.removeEventListener("pointermove", onTouchMove, true);
    window.removeEventListener("pointerup", onTouchEnd);
    window.removeEventListener("pointercancel", onTouchEnd);
  }
  function onTouchMove(ev: PointerEvent): void {
    const t = touch;
    if (!t || ev.pointerId !== t.pointerId) return;
    t.last = ev;
    const is = touchPressIs(Math.hypot(ev.clientX - t.x, ev.clientY - t.y), ev.timeStamp - t.t);
    if (is === "pan") disarmTouch(); // the camera keeps it
    else if (is === "hold") holdTouch(ev);
  }
  function onTouchEnd(ev: PointerEvent): void { if (touch && ev.pointerId === touch.pointerId) disarmTouch(); }
  /** Held still: the ghost under the finger, taken from the camera (and no click when it lifts). */
  function holdTouch(ev: PointerEvent): void {
    const t = touch;
    if (!t || gesture || tool.mode !== "place" || app.state.menu) { disarmTouch(); return; }
    disarmTouch();
    down = null;
    take(ev, "ghost", null);
    gesture!.press = { x: t.x, y: t.y, t: t.t };
    showGhost(ground.pick(ev.clientX, ev.clientY));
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
    painter?.setReadout(null);
    if (!g) return;
    const boxed = g.kind === "rotate" || g.kind === "corner" || (g.kind === "pinch" && !!g.base);
    if (cancel) {
      tool.cancelDraft(); tool.cancelReshape(); tool.cancelMove();
      if (boxed && g.base) tool.restore(g.base);
      return;
    }
    if (g.kind === "path") { const copy = copying; act(tool.endPath(copy ? `place a copy of ${plainName(copy)}` : undefined).then((s) => { if (s && copy) void finishCopy(s, copy); app.status(s ? (tool.isUnsaved(s) ? NOT_SAVED_YET : "Saved with your +") : "Press on the ground and drag to draw a path", "info"); }), "Drawing the path"); }
    // a press on a line's body or on the selected place let go without a drag is a click (it selects what is under
    // it, another drawing first), not a reshape or a move; a press on a bend let go removes the bend
    else if (!g.dragged && (g.kind === "move" || (g.kind === "reshape" && tool.reshaping()?.kind === "bend"))) {
      tool.cancelReshape(); tool.cancelMove();
      tool.reselectQuietly(g.selBefore);
      onClick(g.from.x, g.from.y);
    }
    else if (reshapes(g.kind)) act(tool.endReshape(), "Saving the line");
    else if (g.kind === "move") act(tool.endMove(), "Moving the shape");
    // the box's handles and a pinch preview quietly: one save of the whole shape (its turn with it); a handle pressed and
    // let go without a drag saves nothing
    else if (boxed && g.dragged) { const s = tool.selected(); if (s) act(tool.setStyle({ widthM: s.widthM }), "Shaping the shape"); }
  }
  // Before the camera rig hears it (capture on the scene's container): a press that starts a gesture is ours.
  container.addEventListener("pointerdown", (ev) => {
    pressSel = tool.selectedId; // a grab selects what it takes; a press that turns out a click puts this back first
    if (startPinch(ev)) return;
    if (ev.target !== canvas || ev.button !== 0 || ev.shiftKey || !ev.isPrimary || gesture) return;
    if (tool.mode === "place" && ev.pointerType !== "mouse" && !app.state.menu) {
      // a finger: the camera has it until it is held still (then the ghost is in the hand, put down on release)
      armTouch(ev);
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
      const want = kind === "bend" ? "move" : `move-${kind}`;
      if (!w || tool.beginReshape(subId, grid.local.toLatLon(w[0], w[1]), 0.01) !== want) { tool.cancelReshape(); return; }
      take(ev, kind === "bend" ? "reshape" : kind, subId);
      return;
    }
    take(ev, kind, subId, kind === "corner" ? selectionBox(s).corners[index] ?? null : null);
  }
  /** A line of mine to change within grabbing distance of a point (Draw path reshapes it rather than drawing over it). */
  function lineOfMineAt(p: Pick): Submission | null {
    const hit = tool.hitTest(p.x, p.y, grabM(p));
    return hit && hit.kind === "line" && tool.editable(hit) && !tool.isProvisional(hit) ? hit : null;
  }
  /** The drawing a press at a client pixel takes: one of mine no one else has voted on, met first along the press (its
   *  object, or its footprint on the ground), never one behind a bridge or a pier (a crown or a building never hides one). */
  function grabbable(clientX: number, clientY: number, p: Pick): Submission | null {
    const first = objects?.firstHit(clientX, clientY) ?? null;
    const groundM = ground.camera.position.distanceTo(new Vector3(p.x, p.z, -p.y));
    // a drawing's object, or a bridge or pier standing clear of the ground in front of the press point (55's pressPick:
    // a crown or a building never blocks a drawing); else the footprint at the ground point decides (lane strips lie on it)
    const sub = first && first.distance < groundM - 0.5 ? (first.id ? tool.subs.get(first.id) ?? null : null) : tool.hitTest(p.x, p.y, grabM(p));
    return sub && tool.shapeable(sub) ? sub : null;
  }
  /** The hollow circle on the node of a line I may shape under the pointer (none on anything else). */
  function showNode(line: Submission | null, p: Pick | null): void {
    painter?.setNode(line && p ? tool.nodeAt(line.id, p.x, p.y, grabM(p)) : null);
  }
  /** Whether a local point is over the placement to come (the ghost) or the selected place I may shape. */
  function overGhost(p: Pick | null): boolean {
    return !!p && !!ghostAt && tool.mode === "place" && Math.hypot(p.x - ghostAt.x, p.y - ghostAt.y) <= tool.style.widthM / 2 + grabM(p);
  }
  function overSelection(p: Pick | null): Submission | null {
    const sel = tool.selected();
    if (!p || !sel || sel.kind !== "point" || tool.mode !== "select" || !tool.shapeable(sel) || tool.isProvisional(sel)) return null;
    return tool.hitTest(p.x, p.y, grabM(p))?.id === sel.id ? sel : null;
  }
  /** Refused here (outside the drawable area): the not-allowed cursor, the boundary flashed near the point, a word. */
  function refuse(p: Pick): void {
    canvas.style.cursor = "not-allowed";
    ground.flashBoundary(p.x, p.y);
    app.status(`Outside the study area: ${OUTSIDE}`, "info");
  }
  /** Put the armed preset down at a point, as the ghost showed it (refused outside the drawable area). A save that
   *  fails keeps it on the map: said so, and tried again. */
  function place(p: Pick): void {
    if (!p.inRegion) { refuse(p); return; }
    const moving = tool.movingThing, copy = copying;
    act(tool.placeDot(p, copy ? `place a copy of ${plainName(copy)}` : undefined).then(async (s) => {
      app.status(tool.isUnsaved(s) ? NOT_SAVED_YET : moving ? `Proposed: move the ${moving.label} here, with your +` : copy ? "Placed a copy, with your +" : "Placed, with your +", tool.isUnsaved(s) ? "error" : "info");
      if (copy) await finishCopy(s, copy);
    }), "Placing the proposal");
  }
  /** Copy a drawing (mine or not): Place (a line: Draw path) armed with its type, shape, size, turn and colour, and its
   *  note and name kept for the copy; the next click puts down a new drawing of mine, with my + (the ordinary placement).
   *  Escape cancels. A change to what is there (a removal, a move) is not copied. */
  function beginCopy(src: Submission): void {
    const type = TYPES_BY_ID.get(src.typeId);
    if (!type || changeOf(src.typeId)) return;
    chrome?.closePickList();
    tool.select(null);
    tool.setMode(src.kind === "line" ? "path" : "place");
    act(tool.pickType(type), "Copying the proposal");
    act(tool.setStyle({ widthM: src.widthM, shape: src.shape, color: src.color }), "Copying the proposal");
    if (src.kind === "point") { tool.placeTurnDeg = 0; tool.turnPlacement(src.rotationDeg ?? 0); }
    copying = { typeId: src.typeId, note: src.note ?? null, label: src.label ?? null };
    app.setMenu(null);
    app.status(`Placing a copy of ${plainName(src)} · ${src.kind === "line" ? "press on the ground and drag to draw it" : "click the map to put it down"} · Escape cancels`, "info");
    canvas.focus({ preventScroll: true });
    refreshGhost();
  }
  /** The copy is down: it gets the original's note and name in one save of the drawing as it stands (whatever is
   *  selected now). A copy whose first save is still retrying takes them on the map at once, and its retry carries them
   *  (40's save keeps a change to a drawing not saved yet and sends it when it lands). */
  async function finishCopy(s: Submission, copy: NonNullable<typeof copying>): Promise<void> {
    const now = tool.subs.get(s.id);
    if (!now || (!copy.note && !copy.label)) return;
    await tool.save({ ...now, note: copy.note ?? now.note ?? null, label: copy.label ?? now.label ?? null });
  }
  /** The thing already there a client pixel points at (65's thingUnderPointer): none over a drawing, else a bridge's road
   *  by its deck or a tree standing in front of the point (by the ray), else the thing on the ground there; no tree at all
   *  while the Trees layer is off. Null before the things have loaded. */
  function thingUnder(clientX: number, clientY: number, p: Pick, hit: Submission | null): Thing | null {
    if (!there) return null;
    const treesShown = app.state.layers.trees;
    return thingUnderPointer({ there, standing: hit ? null : pickStanding(ground, there, clientX, clientY, treesShown),
      groundM: ground.camera.position.distanceTo(new Vector3(p.x, p.z, -p.y)), drawingUnder: !!hit, treesShown, x: p.x, y: p.y, toleranceM: grabM(p), inRegion: p.inRegion });
  }

  // ── the ghost: the placement to come, under the cursor (or the finger) ──
  function showGhost(p: Pick | null): void {
    ghostAt = p;
    const st = tool.style, moving = tool.movingThing;
    const on = !!p && tool.mode === "place" && !app.state.menu;
    if (moving) {
      // the thing being moved: its own copy and footprint under the cursor, never the type's object
      objects?.setGhost(null);
      changes?.setGhost(on && p ? { thing: moving, x: p.x, y: p.y, ok: p.inRegion } : null);
      if (painter) { painter.ghostThing = on && p ? { thing: moving, x: p.x, y: p.y } : null; painter.paint(); }
    } else {
      changes?.setGhost(null);
      if (painter?.ghostThing) { painter.ghostThing = null; painter.paint(); }
      objects?.setGhost(on && p ? { typeId: st.typeId, widthM: st.widthM, shape: st.shape, color: st.color, rotationDeg: tool.placeTurnDeg, x: p.x, y: p.y, ok: p.inRegion } : null);
    }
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
    if (!objects?.ghost && !ghostAt && !painter?.ghostThing) return;
    showGhost(ghostAt);
  }
  app.on("menu", () => refreshGhost());
  // Over the ghost or the selected place I may shape, the wheel (a two-finger scroll) turns it, 9° a mouse notch (0.09° a pixel), and a
  // pinch (a trackpad sends it as ctrl and the wheel) resizes it; a change to the selection is saved once the wheel
  // rests. Shift and the wheel turn them from anywhere; elsewhere the wheel and the pinch are the camera's.
  let turnTimer: ReturnType<typeof setTimeout> | null = null;
  container.addEventListener("wheel", (ev) => {
    if (gesture) return;
    const p = tool.mode === "select" || tool.mode === "place" ? ground.pick(ev.clientX, ev.clientY) : null;
    const px = (Math.abs(ev.deltaY) >= Math.abs(ev.deltaX) ? ev.deltaY : ev.deltaX) * (ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? 400 : 1);
    const deg = ev.shiftKey ? Math.sign(px) * 5 : px * 0.09, factor = Math.exp(-ev.deltaY * 0.01);
    if (tool.mode === "place" && (ev.shiftKey || overGhost(p))) {
      ev.preventDefault(); ev.stopPropagation();
      if (ev.ctrlKey) tool.resizePlacement(factor); else tool.turnPlacement(deg);
      return;
    }
    const sel = tool.selected();
    const over = ev.shiftKey && sel?.kind === "point" && tool.shapeable(sel) && !tool.isProvisional(sel) ? sel : overSelection(p);
    if (!over) return;
    ev.preventDefault(); ev.stopPropagation();
    if (ev.ctrlKey) act(tool.resizeSelection(factor, true), "Resizing the shape");
    else act(tool.setRotation((over.rotationDeg ?? 0) + deg, true), "Turning the shape");
    if (turnTimer) clearTimeout(turnTimer);
    turnTimer = setTimeout(() => { turnTimer = null; const s = tool.selected(); if (s) act(tool.setStyle({ widthM: s.widthM }), "Shaping the shape"); }, 400);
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
    // two or more drawings under the click: the topmost is selected and its card lists the others as "Here too"
    // (Eric, 2026-11-04: "just select the top one and make the others here appear in the modal"; the list at the
    // pointer, openPickList, is kept for a later look)
    const under = drawingsUnder(clientX, clientY, p);
    // a click that also meets the drawing already selected takes another one there (Eric, 2026-11-04: "when I click to
    // select another proposal, it deselects the one I'm on"); on the selection alone it stays
    const hit = under.find((s) => s.id !== tool.selectedId) ?? under[0] ?? null;
    // a thing already there (a tree in front, or the court or path on the ground): its panel, and no cluster selected
    const thing = thingUnder(clientX, clientY, p, hit);
    if (thing) { tool.selectExisting(thing); canvas.dispatchEvent(new CustomEvent<GroundPoint | null>(GROUND_CLICK, { detail: null })); return; }
    tool.select(hit ? hit.id : null);
    canvas.dispatchEvent(new CustomEvent<GroundPoint | null>(GROUND_CLICK, { detail: { x: p.x, y: p.y, drawingId: hit?.id ?? null } }));
  }

  /** Every drawing a click at a client pixel could mean: those whose objects the ray meets in front of the ground
   *  point (55's allHits, the topmost first; a bridge or a pier hides what is behind it), then those whose footprint
   *  holds the ground point (40's allWithin, the nearest edge first), each once. */
  function drawingsUnder(clientX: number, clientY: number, p: Pick): Submission[] {
    const groundM = ground.camera.position.distanceTo(new Vector3(p.x, p.z, -p.y));
    const out: Submission[] = [];
    const shown = new Set(tool.visible().map((s) => s.id));
    for (const h of objects?.allHits(clientX, clientY) ?? []) {
      const s = h.id && h.distance < groundM - 0.5 && shown.has(h.id) ? tool.subs.get(h.id) : undefined;
      if (s && !out.includes(s)) out.push(s);
    }
    for (const s of tool.allWithin(p.x, p.y, grabM(p))) if (!out.includes(s)) out.push(s);
    return out;
  }
  /** The list at the pointer: each drawing (its type, author, net, a swatch in its colour), then a thing that is there
   *  under the point ("Here today"); a row chosen selects it as a click on it alone does. */
  function openPickList(clientX: number, clientY: number, p: Pick, under: Submission[]): void {
    const thing = thingUnder(clientX, clientY, p, null);
    const items: PickItem[] = under.map((s) => ({ id: s.id, colour: s.color, type: plainName(s), author: s.authorName ?? null, net: netVotes(s) }));
    if (thing) items.push({ id: `existing:${thing.id}`, colour: null, type: thingName(thing), author: null, net: 0, hereToday: true });
    setHover(null);
    chrome?.openPickList({ x: clientX, y: clientY }, items, (id) => {
      if (thing && id === `existing:${thing.id}`) { tool.selectExisting(thing); canvas.dispatchEvent(new CustomEvent<GroundPoint | null>(GROUND_CLICK, { detail: null })); return; }
      if (!tool.subs.has(id)) return;
      tool.select(id);
      canvas.dispatchEvent(new CustomEvent<GroundPoint | null>(GROUND_CLICK, { detail: { x: p.x, y: p.y, drawingId: id } }));
    });
  }

  // ── hover: the drawing under the pointer (lifted, outlined, and listed by the hotspot step's card) ──
  let hoverFrame = false, hoverAt: { x: number; y: number } | null = null;
  function setHover(h: { id: string; x: number; y: number } | null): void {
    const id = h?.id ?? null;
    if (painter && painter.hoverId !== id) { painter.hoverId = id; painter.paint(); }
    if (objects && objects.hoverId !== id) { objects.hoverId = id; objects.render(); }
    app.setHover(h ? { id: h.id, clientX: h.x, clientY: h.y } : null);
  }
  /** The thing already there under the pointer: its "here today" outline and tag (none when the selection has them). */
  function setHoverThing(t: Thing | null): void {
    if (!painter || (painter.hoverThing?.id ?? null) === (t?.id ?? null)) return;
    painter.hoverThing = t;
    painter.paint();
    const tagged = tool.selectedThing ?? t;
    changes?.setTag(tagged, !!tagged && tool.removalLeads(tagged));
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
        setHoverThing(null);
        painter?.setNode(null);
        showGhost(p);
        return;
      }
      if (tool.mode === "path") {
        app.setCursorTier(p ? p.tier : null);
        setHoverThing(null);
        // over a line of mine: lift it and show its kites (it can be reshaped); over open ground: where a path would start
        const near = p ? lineOfMineAt(p) : null;
        const line = near && p && grabbable(x, y, p)?.id === near.id ? near : null;
        setHoverLine(line?.id ?? null);
        setHover(line ? { id: line.id, x, y } : null);
        showNode(line, p);
        canvas.style.cursor = line ? "grab" : p?.inRegion ? "crosshair" : "not-allowed"; // a path node is grabbed (path-cues, 2026-11-03)
        painter?.setCursorKite(!line && p?.inRegion ? { x: Math.round(p.x), y: Math.round(p.y) } : null);
        return;
      }
      app.setCursorTier(null);
      const under = p ? tool.hitTest(p.x, p.y, grabM(p)) : null;
      // over no drawing, a thing already there (a tree standing in front, or the court or path on the ground) wears its
      // "here today" outline; a drawing under a crown is still the one under the pointer (a crown never takes it)
      const thing = p ? thingUnder(x, y, p, under) : null;
      const hit = thing ? null : under;
      // a line of mine to change shows the node a press would take; a place of mine moves once selected
      // (only where a press would take it: nothing standing in front)
      const grab = hit && p && tool.shapeable(hit) && (hit.kind === "line" || hit.id === tool.selectedId) ? grabbable(x, y, p) : null;
      const line = grab?.kind === "line" ? grab : null;
      showNode(line, p);
      canvas.style.cursor = grab ? "grab" : hit || thing ? "pointer" : "";
      setHover(hit ? { id: hit.id, x, y } : null);
      setHoverThing(thing);
      canvas.dispatchEvent(new CustomEvent<GroundPoint | null>(GROUND_HOVER, { detail: p ? { x: p.x, y: p.y, drawingId: hit?.id ?? null } : null }));
    });
  });
  function setHoverLine(id: string | null): void {
    if (!painter || painter.hoverLineId === id) return;
    painter.hoverLineId = id;
    painter.renderHandles();
  }
  canvas.addEventListener("pointerleave", () => {
    hoverAt = null; app.setCursorTier(null); setHover(null); setHoverThing(null); setHoverLine(null); painter?.setCursorKite(null); painter?.setNode(null);
    canvas.dispatchEvent(new CustomEvent<GroundPoint | null>(GROUND_HOVER, { detail: null }));
    if (gesture?.kind !== "ghost") showGhost(null);
  });

  // ── the keyboard ───────────────────────────────────────────────────────
  window.addEventListener("keydown", (ev) => {
    // Cmd/Ctrl+Z undoes this viewer's last action, Cmd/Ctrl+Shift+Z (or Y) redoes it: on the page, the canvas or a button,
    // never in a text field (there it undoes the typing); not while a gesture is under way
    const undoKey = undoKeyOf(ev);
    if (undoKey) {
      if (!undoKeysApplyTo(ev.target as HTMLElement | null) || gesture || tool.busy()) return;
      ev.preventDefault();
      chrome?.closePickList(); // a replay changes what the list shows: close it first, as Escape does
      undoButtons.run(undoKey);
      return;
    }
    // never in a text field or on a button: Backspace there edits text; Delete and Backspace take the + back, not the drawing
    if (!shortcutsApplyTo(ev.target as HTMLElement | null)) return;
    // Cmd/Ctrl+C remembers the selection, Cmd/Ctrl+V arms a copy of it (as the card's Copy does); never in a field
    if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey && (ev.key === "c" || ev.key === "C")) {
      const sel = tool.selected();
      if (sel && !changeOf(sel.typeId)) { copiedId = sel.id; app.status(`Copied: ${ev.metaKey ? "⌘" : "Ctrl+"}V puts down another like it`, "info"); }
      return;
    }
    if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && !ev.shiftKey && (ev.key === "v" || ev.key === "V")) {
      const src = copiedId ? tool.subs.get(copiedId) : undefined;
      if (src) { ev.preventDefault(); beginCopy(src); }
      return;
    }
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (ev.key === "Escape" && chrome?.pickListOpen) { chrome.closePickList(); return; }
    if (ev.key === "Escape") {
      if (gesture) { endGesture(true); objects?.setGhost(null); changes?.setGhost(null); return; }
      // the preset (and the ghost) cleared, an unconfirmed drawing discarded
      tool.select(null); app.setMenu(null); if (tool.mode !== "select") tool.setMode("select");
      showGhost(null); painter?.setCursorKite(null); setHoverLine(null);
      app.clearStatus();
      return;
    }
    if ((ev.key === "r" || ev.key === "R") && tool.mode === "place") { tool.turnPlacement(ev.shiftKey ? -15 : 15); return; }
    const sel = tool.selected();
    // Delete and Backspace take my + back (hidden, never deleted; Undo in the notice for 5 s), the same as the card's "−"
    if ((ev.key === "Delete" || ev.key === "Backspace") && sel && tool.editable(sel)) { ev.preventDefault(); act(chrome!.withdrawSelected(), "Taking your + back"); }
    if ((ev.key === "r" || ev.key === "R") && sel?.kind === "point" && tool.shapeable(sel)) act(tool.setRotation((sel.rotationDeg ?? 0) + (ev.shiftKey ? -15 : 15)), "Turning the shape");
  });

  // ── load existing, then keep in step with the room ─────────────────────
  tool.absorb(await store.list());
  chrome.render();
  app.setSubmissions(tool.submissions());
  // Not absorbed while someone is mid-edit: a gesture, a field of the card or the popup (a refresh would put the
  // stored note or width back under their cursor), a Shift-wheel turn waiting to be saved, a write still on its
  // way (the list may carry the old version); and a list asked for before the tool's last change is stale.
  const editing = () => { const a = document.activeElement; return !!a && !!a.closest("#draw-card, #shape-popup") && a.matches("input, textarea, select"); };
  let retry: ReturnType<typeof setTimeout> | null = null;
  async function refresh(): Promise<void> {
    const asked = Date.now();
    const fresh = await store.list();
    if (gesture || tool.busy() || editing() || turnTimer || tool.writesInFlight() > 0 || tool.lastChangeAt >= asked) {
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
      // the store answers: the drawings whose save failed get another go
      if (tool.unsavedDrawings().length) void tool.retrySaves();
    } catch (e) {
      // Say so once while the store is unreachable, not every 3 s.
      if (!failing) app.report(e, "Refreshing the drawings");
      failing = true;
    }
  };
  const setPollMs = (ms: number) => { if (poll) clearInterval(poll); poll = ms > 0 ? setInterval(() => void tick(), ms) : null; };
  setPollMs(opts.pollMs ?? 0);
  // back online: the drawings not saved yet go now, not at the next backoff
  window.addEventListener("online", () => { if (tool.unsavedDrawings().length) void tool.retrySaves(); });

  const gestureDone = (s: Submission | null): Submission => { if (!s) throw new Error("the drawing did not change (outside the editable area, or no route)"); return s; };
  return {
    get storeKind() { return app.state.storeKind; },
    async setStore(next) {
      store = next.store;
      await tool.setStore(next);
      tool.absorb(await store.list());
      app.setSubmissions(tool.submissions());
    },
    unsaved: () => tool.unsavedDrawings(), retrySaves: () => tool.retrySaves(),
    hiddenOfMine: () => tool.hiddenOfMine(), showAgain: (id) => tool.showAgain(id),
    withdrawSelected: () => chrome!.withdrawSelected(), undoWithdraw: () => tool.undoWithdraw(),
    setMode: (m) => tool.setMode(m), placeDot: (p) => tool.placeDot(p), select: (id) => tool.select(id), selected: () => tool.selected(),
    setStyle: (s, quiet) => tool.setStyle(s, quiet), setNote: (t) => tool.setNote(t), vote: (d) => tool.vote(d), setShowOthers: (on) => tool.setShowOthers(on), setOpacity: (f) => tool.setOpacity(f),
    setOthersHere: (mates) => chrome?.setOthersHere((id) => { const s = tool.subs.get(id); const out = mates(id); const seen = new Set(out.map((o) => o.id)); if (s) for (const o of tool.allWithin(s.coords[0]![0], s.coords[0]![1], 0.5)) if (o.id !== id && !seen.has(o.id)) { seen.add(o.id); out.push({ id: o.id, name: nameOf(o), net: netVotes(o), color: o.color }); } return out; }),
    setRotation: (deg) => tool.setRotation(deg), setLabel: (text) => tool.setLabel(text),
    routeStats: tool.routeStats, submissions: () => tool.submissions(), viewerHidden: tool.viewerHidden, modelsSettled: () => objects!.kit.settled(),
    async drawPath(from, to) {
      if (tool.mode !== "path") tool.setMode("path");
      tool.beginPath(from);
      await tool.pathTo(to);
      return gestureDone(await tool.endPath());
    },
    bendLine: (id, grab, to) => tool.bendLine(id, grab, to),
    moveBend: (id, i, to) => tool.moveBend(id, i, to),
    extendLine: (id, end, to) => tool.extendLine(id, end, to),
    moveEnd: (id, end, to) => tool.moveEnd(id, end, to),
    async moveShape(id, to) {
      if (!tool.beginMove(id)) throw new Error("not a placed shape of mine to change");
      tool.moveTo(to);
      return gestureDone(await tool.endMove());
    },
    removeBend: (id, i) => tool.removeBend(id, i),
    refresh, setPollMs,
    onPlacing(cb) { placingListeners.add(cb); return () => { placingListeners.delete(cb); }; },
    pictureOf: (id) => pictures.url(id),
    whatIsThere: () => thereReady,
    thingAt: (x, y) => there?.at(x, y, 0.5) ?? null,
    selectThing: (t) => tool.selectExisting(t), selectedThing: () => tool.selectedThing,
    proposeRemoval: () => tool.proposeRemoval(), beginMoveExisting: () => tool.beginMoveExisting(),
    thereStats: () => (thereStats && changes ? { ...thereStats, ...changes.counts } : null),
    history: tool.history, remember: (label, undo, redo) => tool.remember(label, undo, redo),
    visible: () => tool.visible(), writesInFlight: () => tool.writesInFlight(),
  };
}
