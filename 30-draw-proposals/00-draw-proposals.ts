// Step 30: drawing on the ground. Place a preset by clicking the ground (its ghost follows
// the cursor first; the wheel, a pinch and a second finger are always the camera's, never the ghost's or the
// selection's (Eric, 2026-11-04); on a touch screen a finger that moves pans the camera, one held still
// for 150 ms takes it (it follows the finger and goes down on release, never on a cancelled touch), a
// tap puts it down); draw a path by pressing on the ground and dragging
// (it follows the surface's shortest way, routed by the worker), its kites showing as it goes;
// reshape a line by dragging it from the node under the pointer (a hollow circle every 0.5 m
// along it, and on its bends and ends: a bend made or moved there, an end moved, its leg
// re-routed) or a kite, and click a bend to
// remove it; move a placed shape by dragging it, resize it by its selection box's corners and
// turn it by its stem, and only so (no wheel, pinch or key turns or sizes it). Every
// drawing is a Submission, saved with its author's + the moment it is put down. A refused point
// flashes the boundary near it. My drawings answer a drag whoever has voted on them; a drag on someone
// else's pans the map (a change to theirs is saved as a new drawing of mine with my + (a fork));
// either only where nothing (a scanned tree, a building) stands in front of it. What is already
// there can be proposed about too (65): in Select, a tree, court, playground, plaza or walk path
// under the pointer wears its "here today" outline and tag; a click opens its panel (Remove,
// Move); Remove saves a remove-<kind> on its footprint, Move arms a placement (or a path) of the
// same thing, saved as a move-<kind> from where it stands.
// Several proposals can be selected (2026-11-19): Shift, Ctrl or Cmd with a click toggles one, and with a drag draws a
// box that toggles what it touches (a plain drag still pans; Shift-drag no longer turns the camera); "Select several"
// (the group mode the panel's button sets on the app) makes a tap toggle and a one-finger drag draw the box, while two
// fingers still pan and pinch. The top map (step 45) decides which proposals the map shows at the phase, with "Show all".
// This front door wires the tool (40) to the pointer and the keyboard, the painter (50),
// the objects (55), the chrome (60) and what is there (65), keeps the drawings in step with
// the store, and tells the app when the submissions, the selection or the hovered drawing change.
import { Vector3 } from "three";
import { isNetworkFailure, type App } from "@show-the-ground/05-keep-the-app-state";
import type { Ground, Pick } from "@show-the-ground/00-show-the-ground";
import { PHONE } from "@show-the-ground/70-lay-out-the-chrome";
import type { Session, Way } from "@show-the-ground/06-keep-the-session";
import { AREA, FEATURES, topMapSwitchesOf } from "@show-the-ground/12-know-the-area";
import { OverlapTable, chooseTopMap, finalTurnOf, topInputOf, type TopResult } from "@choose-the-top-map/00-choose-the-top-map";
import { TYPES_BY_ID, isReportPin, nameOf, snapsToTree, type Shape } from "@vote-on-proposals/10-define-proposal-types";
import { hasSupport, changeOf, isChange, netVotes, type Joint, type Me, type Submission, type SubmissionStore } from "@vote-on-proposals/20-describe-a-submission";
import { EXAGGERATION } from "@show-the-ground/19-exaggerate-the-heights";
import { storeTrueHeights } from "./05-store-true-heights";
import { untilItAnswers } from "@vote-on-proposals/40-store-through-the-api";
import { loadSurfaceMap } from "./14-infer-the-support";
import { SurfaceRouter } from "./30-request-a-route";
import { TACTICAL, TACTICAL_LINE, tacticalOnly } from "@vote-on-proposals/14-keep-it-tactical";
import { FINAL, finalLine, withMadeHere } from "@vote-on-proposals/16-show-only-the-top";
import { suggestedStyle } from "./59-group-the-presets";
import { pressOnOf, releasedWithoutADrag, routeAPress, toggledByATap, waypointUnder, type PathOnScreen } from "./46-route-a-press";
import { pressIs, tapDoes, type PressKind } from "./47-tell-a-tap";
import { DrawingTool, OUTSIDE, boxHits, edgeResized, plainName, scaledExtent, scaledWidth, selectionBox, snapTurn, type Change, type LatLon, type Mode, type ViewerHidden } from "./40-keep-the-drawing-state";
import { keepInStep } from "./72-keep-in-step-with-the-room";
import type { Action, History } from "./45-remember-the-actions";
import { deleteAction } from "./85-clear-up-as-admin";
import { filterShown, turnShown } from "./87-vote-on-everything";
import { DrawingPainter, metresPerPixel, type HandleKind } from "./50-paint-the-drawings";
import { DrawingObjects } from "./55-raise-the-objects";
import { PresetPictures } from "./58-picture-the-presets";
import { pickWhereTheFigureStands } from "./16-place-where-the-figure-stands";
import { DrawingChrome, shortcutsApplyTo, undoKeyOf, undoKeysApplyTo, type OtherHere, type PickItem } from "./60-show-the-drawing-chrome";
import { UndoButtons } from "./62-offer-undo-and-redo";
import { loadParkThings } from "./66-find-the-park-things";
import { Pins, spotOf, type ShownPin } from "./57-pin-every-proposal";
import { ChangeObjects, loadWhatIsThere, pickStanding, thingName, thingUnderPointer, type Thing, type ThereStats, type WhatIsThere } from "./65-pick-what-is-there";
import type { Placing } from "./70-share-the-presence";
import { touchPressIs, RIG, type PanStart } from "@show-the-ground/35-rig-the-camera";
import { clickOrTap, onATouchScreen } from "@show-the-ground/76-word-it-for-the-hand";

export type { Mode };

export interface DrawOptions {
  store: SubmissionStore;
  authorId: string;
  /** The id the API labels this browser's votes with (the counting identity); defaults to authorId. */
  voterId?: string;
  /** Re-read the store this often (ms) so other participants' drawings appear live; 0 = never. */
  pollMs?: number;
  /** This tab's saved state (20/06): the undo and redo stacks and the nearby proposal's offer are written to it as they
   *  change and put back once the drawings are in, so a reload takes neither. */
  session?: Session;
}

/** What the checks drive (window.exit12n.tools): the same gestures a hand makes, without the pointer. */
export interface DrawTools {
  setMode(m: Mode): void;
  /** Put back how the hands were before a reload: grab or pointer, and the Add type that was armed (not over a selection). */
  restoreWay(way: Way | undefined): void;
  /** The tool in hand: "select" when nothing is armed (a new build waits while one is, 20-show-the-ground/16). */
  mode(): Mode;
  /** A shape is being drawn, moved or reshaped right now. */
  busy(): boolean;
  /** A handle, a ghost or a knob is being dragged (a gesture that took the pointer from the camera). */
  dragging(): boolean;
  /** Place the armed preset (Place, then a click on the ground): saved with my + and selected. */
  placeDot(p: LatLon): Promise<Submission>;
  /** Arm a create-your-own object of this name, as the Add menu's search offers what was typed (voice: "add a gate"). */
  armCustom(named: string): void;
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
  /** The selection set: select these (in this order), toggle one (as a modified click does), the ids now. */
  selectIds(ids: readonly string[]): void;
  toggleSelected(id: string): void;
  selectedIds(): readonly string[];
  /** Vote on any proposal by id (the panel's rows): recorded in the history, like vote(). */
  voteOn(id: string, dir: 1 | -1 | 0): Promise<void>;
  /** Joint votes: the joint of exactly `ids` is made if needed; dir 1 sets, 0 clears my conditional votes on `members`. */
  linkVote(mineId: string, targetId: string): Promise<void>;
  /** The offer's downvote: my − on the proposal a placement was put near, then it is selected (its view opens). */
  downvoteNearby(targetId: string): Promise<void>;
  voteJoint(ids: readonly string[], members: readonly string[], dir: 1 | 0): Promise<void>;
  joints(): readonly Joint[];
  /** The suggestion's two answers (the panel's modal calls them): "Vote for this instead" and "Keep mine". */
  takeInstead(mineId: string, targetId: string): Promise<void>;
  dismissSuggestion(): void;
  /** The offer on screen goes when it no longer holds (the other proposal is gone or already voted for). */
  checkSuggestion(): void;
  /** The proposals the window's suggestions are about (68), each with its box's tie colour: the map outlines them, dotted, while they show. */
  outlineSuggested(ties: readonly { id: string; tie: number }[]): void;
  /** The top map now, and a recompute (the switches or the phase changed). */
  topMap(): TopResult | null;
  recomputeTopMap(): TopResult | null;
  me(): Me | null;
  /** Ask the store who I am again (my phase, what I placed and voted for, whether I am an admin); null when it cannot say. */
  refreshMe(): Promise<Me | null>;
  /** Admin mode's delete (85): the proposal goes from the store with its votes, the page reads the store again, and the
   *  history takes the entry (returned) whose undo restores it and whose redo deletes it again. */
  adminDelete(id: string, name: string): Promise<Action>;
  /** The camera hook: frame these proposals inside what the panel leaves of the map (86's flyTo, wired by 05). Undo and
   *  the suggestion fly through it; none, or reduced motion, and they only apply. */
  setFlight(fly: ((ids: readonly string[]) => Promise<{ landed: boolean }>) | null): void;
  setStyle(s: { typeId?: string; widthM?: number; shape?: Shape; color?: string }, quiet?: boolean): Promise<void>;
  setNote(text: string): Promise<void>;
  /** Vote on the selection. */
  vote(dir: 1 | -1 | 0): Promise<void>;
  /** Hide everyone else's drawings while drawing (the workshop's "focus" toggle). */
  setShowOthers(on: boolean): void;
  /** How strongly each drawing shows (step 55's Mine / Others' view and width fade). */
  setOpacity(f: (s: Submission) => number): void;
  /** Who else is at a drawing's spot, for its card's "Here too" rows: the drawings stacked in its pin and the drawings whose
   *  footprints overlap it (found here), each once; `clusterMates` adds any others a step knows of (none now). */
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
  /** Take my + back from the selection (hidden, never deleted; Undo brings it back), as Backspace and the card's "−" do. */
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
  /** What stands on the map for a drawing (the checks): its meshes, the size of its box in metres, or null when nothing stands. */
  drawn(id: string): { meshes: number; vertices: number; sizeM: [number, number, number] } | null;
  /** The drawings with a pin over them now (57), for the checks. */
  /** The pins as last drawn (57): the proposal each shows, those standing in it, its point and head in client pixels. */
  pinned(): ShownPin[];
  /** This viewer's actions, for Undo and Redo (45): the buttons, the keys and the checks run it. */
  readonly history: History;
  /** Put another step's action in the same history (the Mine and Others' switches): its undo and redo. */
  remember(label: string, undo: () => void, redo: () => void): void;
  /** The drawings on the map now (the checks: a placement undone is off it). */
  visible(): Submission[];
  phaseRows(): Submission[];
  /** The proposals this visitor's turn lets them see (R3), chosen for the top map or not: what the list of every proposal holds. */
  eligibleRows(): Submission[];
  /** How many store writes are on their way. */
  writesInFlight(): number;
  /** The card's Share and its Previous and Next (86 sets them; the card shows them once set). */
  setCardActions(a: { share: (s: Submission) => void; step: (dir: 1 | -1) => void }): void;
}

/** Select mode, the pointer over or a click on the ground: dispatched on the canvas with the spot in local metres and the
 *  drawing there (null over empty ground), or null when the pointer leaves the ground. Step 55 lifts the cluster there. */
export interface GroundPoint { x: number; y: number; drawingId: string | null }
export const GROUND_HOVER = "exit12n-ground-hover", GROUND_CLICK = "exit12n-ground-click";

const DRAG_PX = 5;
/** A grab on a drawing counts within this many screen pixels of it. */
const GRAB_PX = 8;
/** How far from a tap a tree still takes a report on it (m). */
const SNAP_TO_TREE_M = 10;
/** Said when a drawing's first save failed: it is kept, and saved when the API answers. */
const NOT_SAVED_YET = "Not saved yet: the votes API did not answer. It stays on the map and is saved when it does";

export async function drawProposals(app: App, ground: Ground, opts: DrawOptions): Promise<DrawTools> {
  const { grid, grids, region } = ground;
  /** The store behind the drawings now (swapped by setStore when the API answers late), its heights the ground's as
   *  drawn (05: the store keeps the measured ones). */
  const groundLift = EXAGGERATION.k === 1 ? null : (x: number, y: number) => EXAGGERATION.liftOnShown(grids.heightAtLocal(x, y));
  let store = storeTrueHeights(opts.store, groundLift);
  /** The proposals this page reads: all of them, or on Exit 12N Tactical those of a tactical type (40/14). */
  const listShown = async () => tacticalOnly(await store.list());
  // Drawing reaches the whole neighbourhood: route on the 1 m inner grid or the 2 m one around it.
  const router = new SurfaceRouter(grids.list.slice(0, 2), await loadSurfaceMap(region));
  const act = (p: Promise<unknown>, what: string) => { p.catch((e: unknown) => app.report(e, what)); };

  let painter: DrawingPainter | null = null, objects: DrawingObjects | null = null, chrome: DrawingChrome | null = null;
  let changes: ChangeObjects | null = null;
  /** The things already there (65), once loaded. */
  let there: WhatIsThere | null = null, thereStats: ThereStats | null = null;
  /** Where the pointer last put the ghost (the placement to come). */
  let ghostAt: Pick | null = null;
  /** A path chosen in a tap's Add (47): its first waypoint, the tapped point; the next tap is its second. */
  let secondFor: Pick | null = null;
  function endSecondWait(): void {
    secondFor = null;
    delete document.body.dataset.secondWaypoint;
    chrome?.setPromptLine(null);
  }
  /** A copy under way (the card's Copy, or Cmd/Ctrl+V): the type armed for it, and the note and name the copy gets. */
  let copying: { typeId: string; note: string | null; label: string | null; lengthM?: number } | null = null;
  /** The one line a copy under way shows (Eric, 2026-11-16: nothing else, and nothing else moves), or null. */
  let copyText: string | null = null;
  /** While a copy is placed: the chrome shows that line and looks as it did before the Copy; the phone's dock, hidden under the
   *  card the copy was tapped on, stays hidden (a `data-copying` on the page, read by 90-style-the-page.css). */
  function syncCopyChrome(): void {
    const line = copying ? copyText : null;
    if (line === (chrome?.copyLine ?? null)) return;
    chrome?.setCopyLine(line);
    if (line) document.body.dataset.copying = copyFromCard ? "from-card" : "on"; else delete document.body.dataset.copying;
  }
  let copyFromCard = false;
  /** Leave copy mode without placing: the same as Escape. */
  function cancelCopy(): void {
    tool.select(null); app.setMenu(null); if (tool.mode !== "select") tool.setMode("select");
    showGhost(null); painter?.setCursorKite(null); setHoverLine(null);
    app.clearStatus();
  }
  /** The drawing Cmd/Ctrl+C remembered, for Cmd/Ctrl+V. */
  let copiedId: string | null = null;
  /** The camera hook for flights (set by `setFlight`): the suggestion frames both proposals through it. */
  let flyThere: ((ids: readonly string[]) => Promise<{ landed: boolean }>) | null = null;
  /** How the hands are, written down for a reload: the tool in hand, whether select several is on, the armed Add type.
   *  Only when it changed (the chrome refreshes far more often than the hands move). */
  let wayWas = "";
  /** Not before the page has put the last way back (`restoreWay`): a reload again during the start must find it still there. */
  let wayRestored = false;
  const keepWay = (): void => {
    if (!wayRestored) return;
    const way: Way = { mode: tool.mode, group: app.state.groupMode, typeId: tool.mode === "select" ? null : tool.style.typeId };
    const now = JSON.stringify(way);
    if (now === wayWas) return;
    wayWas = now;
    opts.session?.keep({ way });
  };
  const onChange = (c: Change) => {
    // a copy under way ends when its placement is no longer armed (Escape, Select, another preset, or it was put down)
    if (copying && (tool.mode === "select" || tool.style.typeId !== copying.typeId)) copying = null;
    syncCopyChrome();
    // a path chosen at a tap waits for its second waypoint only while its draft and Draw path last (Escape, Cancel, Select)
    if (secondFor && (tool.mode !== "path" || !tool.draft)) endSecondWait();
    if (c.paint) { painter?.paint(); objects?.render(); changes?.render(tool.visibleChanges()); }
    if (c.handles) { painter?.renderHandles(); objects?.render(); refreshGhost(); }
    // a vote with others changes what a pin wears (its conditional mark), and nothing else on the map
    if (c.joints && !c.paint && !c.handles) objects?.render();
    if (c.chrome) {
      keepWay();
      // the selection's card, a drawing's or (here today) a thing's, by the same code (60)
      chrome?.render();
      // the tag over the selected or hovered thing follows its votes: "· removal leads" while more would remove it
      const tagged = tool.selectedThing ?? painter?.hoverThing ?? null;
      changes?.setTag(tagged, !!tagged && tool.removalLeads(tagged));
      ground.setArmed(tool.mode !== "select");
      if (tool.mode !== "path" && painter) { painter.setCursorKite(null); painter.hoverLineId = null; }
    }
    if (c.selection) {
      // a thing already there, selected, takes the rail as a drawing would (whatever else is in the rail steps aside)
      const chosen = tool.selectedIds();
      app.select(chosen.length ? chosen : tool.selectedThing ? [`existing:${tool.selectedThing.id}`] : []);
      if (chosen.length || tool.selectedThing) app.setMenu(null);
      const tagged = tool.selectedThing ?? painter?.hoverThing ?? null;
      changes?.setTag(tagged, !!tagged && tool.removalLeads(tagged));
    }
    if (c.submissions || (FEATURES.topMap && c.selection)) app.setSubmissions(tool.submissions());
    if (c.submissions || c.joints) scheduleTopMap();
    // the rail's "Yours, hidden: N" line (20/70): my drawings left with no +, each brought back with my +
    // the rail's "Yours, hidden · Show again" line is gone (Eric, 2026-11-04): the View window's Proposals list carries them
    announcePlacing();
  };
  const tool = new DrawingTool({
    store, authorId: opts.authorId, voterId: opts.voterId ?? opts.authorId,
    route: (a, b, widthM, anyway) => router.route(a, b, widthM, anyway),
    toXYZ: (p, z) => grids.toLocal(p.lat, p.lon, z),
    toLatLon: ([x, y]) => grid.local.toLatLon(x, y),
    inRegion: (x, y) => region.contains(x, y),
    onChange, onError: (e, what) => app.report(e, what),
    suggest: FEATURES.suggestInstead,
    onSuggestion: (sg, restored) => {
      app.setSuggestion(sg); if (FEATURES.topMap) app.setSubmissions(tool.submissions());
      opts.session?.keep({ offer: sg ? tool.keptOffer() : null });
      if (sg && !restored) void flyThere?.([sg.mineId, sg.targetId]);   // a restored one is where the camera already is
    },
    onPhase: (n) => app.setMyPhase(n),
    votesOnly: () => app.state.voteMode,   // Vote mode (87): nothing new is made
  });
  // a phone votes on someone else's drawing; shaping it (a fork) is the desk's (mobile-minimal, 2026-11-10), and nobody's in Vote mode
  tool.forksOthers = () => !window.matchMedia(PHONE).matches && !app.state.voteMode;
  painter = new DrawingPainter(ground, tool, startHandleDrag);
  objects = new DrawingObjects(ground, tool, (e, what) => app.report(e, what));
  const pictures = new PresetPictures(objects.kit);
  /** Who I am to the API (read below, once the tools stand): a pin's conditional mark asks for my counting id. */
  let me: Me | null = null;
  // every proposal wears a pin at every zoom (57: its type's icon in its family's colour); a tap on one selects it (onClick)
  // (a removal's pin is the selection's while the thing it would take away is selected: that thing's card holds the vote)
  const pins = new Pins(ground, (s) => ({ selected: tool.selectedIds().includes(s.id) || (!!tool.selectedThing && s.existing?.id === tool.selectedThing.id),
    vote: tool.myMarkOn(s, me?.countingId ?? null), strength: tool.objectStrength(s), topM: objects!.topOf(s.id) }),
    (id) => { const s = tool.subs.get(id); if (s && tool.mode === "select") pickPinned(s); });
  pins.onSelectedPin = (at, risePx) => objects!.rideThePin(at, risePx);
  objects.pins = pins;
  chrome = new DrawingChrome(app, ground, tool, act, pictures);
  // the proposals standing in the selection's pin (a stack shows one and counts the rest): the card lists them as "Here too"
  const stackMates = (id: string) => pins.stackedWith(id).flatMap((sid) => { const o = tool.subs.get(sid); return o ? [{ id: o.id, name: nameOf(o), net: netVotes(o), color: o.color }] : []; });
  chrome.setOthersHere(stackMates);
  chrome.onCopy = (s) => beginCopy(s);
  chrome.onCancelCopy = () => cancelCopy();
  chrome.onHere = () => placeWhereTheFigureStands();
  const undoButtons = new UndoButtons(app, tool, act);
  changes = new ChangeObjects(ground, objects.kit);
  // the things already there load beside the structures (the same tree table, the play areas, the walk paths)
  const thereReady = loadWhatIsThere(ground, loadParkThings(ground)).then((r) => { there = r.there; thereStats = r.stats; changes?.setThings(r.there); return r.there; });
  thereReady.catch((e: unknown) => app.report(e, "What is there"));
  // the existing courts' objects only near enough (the tiles paint the courts from afar)
  ground.onFrame(() => { if (changes?.setZoom(ground.rig.pose.distance)) ground.requestRender(); });

  /** The box's readout while it is sized: "4.0 m" for a square, "4.0 × 6.5 m" for a rectangle (width × length). */
  const extentWords = (w: number, l: number) => (Math.abs(w - l) < 0.05 ? `${w.toFixed(1)} m` : `${w.toFixed(1)} × ${l.toFixed(1)} m`);
  const grabM = (p: Pick) => Math.max(0.75, GRAB_PX * metresPerPixel(ground, p.x, p.y));

  // ── gestures that take the pointer from the camera: a path, a reshape, a move, a knob ──
  const canvas = ground.canvas;
  const container = canvas.parentElement ?? canvas;
  // "ghost": a finger holding the placement to come (it goes down on release)
  // "box": a selection box (a modified press, or any press in group mode)
  type GestureKind = "path" | "reshape" | "move" | "ghost" | "box" | HandleKind;
  /** The gesture under way, the drawing as it was when it began (Escape puts it back), where it was pressed (and by
   *  which pointer), whether it has moved further than a click would, the box corner grabbed, and the selection before
   *  the press (a press that turns out a click puts it back first). */
  let gesture: { kind: GestureKind; subId: string | null; base: Submission | null; framed: boolean; last: PointerEvent | null; from: { x: number; y: number }; pointerId: number; dragged: boolean;
    lead?: { x: number; y: number }; corner: [number, number] | null; side: number | null; press: { x: number; y: number; t: number } | null; selBefore: string | null } | null = null;
  let pressSel: string | null = null;
  /** Whether the press under way (or the last one) was taken by a gesture: its double-click does not recentre the camera. */
  let pressTaken = false;
  /** Whether the last press on the map was a finger's (a pin gives a finger a few pixels more: 57's TAP_SLOP). */
  let lastPressTouch = false;
  function take(ev: PointerEvent, kind: GestureKind, subId: string | null, corner: [number, number] | null = null, side: number | null = null, lead?: { x: number; y: number }): void {
    ev.stopPropagation(); ev.preventDefault();
    ground.rig.enabled = false;
    // a grab during a flight (Previous or Next, the location button) stops it where it is, as a press on the ground does:
    // the camera must not carry the map from under the hand
    ground.rig.stopFlight();
    pressTaken = true;
    gesture = { kind, subId, base: subId ? tool.subs.get(subId) ?? null : null, framed: false, last: null, from: { x: ev.clientX, y: ev.clientY }, pointerId: ev.pointerId, dragged: kind === "ghost", corner, side, press: null, selBefore: pressSel, ...(lead ? { lead } : {}) };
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
    if (ev.pointerId !== g.pointerId) return;
    // a finger whose hold was called on a stalled frame, but whose own events say it moved first: it was a pan
    if (g.kind === "ghost" && g.press) {
      const is = touchPressIs(Math.hypot(ev.clientX - g.press.x, ev.clientY - g.press.y), ev.timeStamp - g.press.t);
      if (is === "pan") { ghostToCamera(ev); return; }
      if (is === "hold") g.press = null;
    }
    g.last = ev;
    // a press that has not left the click's few pixels is still a click (on a bend: it removes it)
    if (!g.dragged && Math.hypot(ev.clientX - g.from.x, ev.clientY - g.from.y) <= (ev.pointerType === "touch" ? RIG.touchTapSlopPx : DRAG_PX)) return;
    g.dragged = true;
    if (g.framed) return; // one pick a frame: a drag sends far more moves than frames
    g.framed = true;
    requestAnimationFrame(() => { if (gesture === g) { g.framed = false; if (g.last) follow(g, g.last); } });
  }
  /** A line's reshape: a grab on its body or a kite. */
  const reshapes = (k: GestureKind) => k === "reshape" || k === "start" || k === "end";
  function follow(g: NonNullable<typeof gesture>, ev: PointerEvent): void {
    const { kind, subId } = g;
    if (kind === "box") { painter?.setSelectBox({ x0: g.from.x, y0: g.from.y, x1: ev.clientX, y1: ev.clientY }); return; }
    // a pin is dragged by its point, which stands this far from the pointer (a body: none)
    const p = ground.pick(ev.clientX - (g.lead?.x ?? 0), ev.clientY - (g.lead?.y ?? 0));
    if (!p) return;
    app.setCursorTier(p.tier);
    // a drag that lands outside the drawable area stops there: the boundary near it flashes
    if (!p.inRegion && kind !== "rotate" && kind !== "corner" && kind !== "edge") { refuse(p); if (kind === "ghost") showGhost(p); return; }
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
      } else if (kind === "corner" && g.corner && g.base.shape === "square") {
        // a square's corner: width and length together (a rectangle keeps its proportions)
        const e = scaledExtent(g.base, g.corner, [p.x, p.y]);
        act(tool.setExtent({ ...e, centre: null }, true), "Resizing the shape");
        painter?.setReadout({ x: p.x, y: p.y, text: extentWords(e.widthM, e.lengthM) });
      } else if (kind === "corner" && g.corner) {
        const w = scaledWidth(g.base, g.corner, [p.x, p.y]);
        act(tool.setStyle({ widthM: w }, true), "Resizing the shape");
        painter?.setReadout({ x: p.x, y: p.y, text: `${w.toFixed(1)} m` });
      } else if (kind === "edge" && g.side !== null) {
        // an edge's midpoint: that edge only moves (the opposite one stays), making the square a rectangle
        const e = edgeResized(g.base, g.side, [p.x, p.y]);
        act(tool.setExtent(e, true), "Resizing the shape");
        painter?.setReadout({ x: p.x, y: p.y, text: extentWords(e.widthM, e.lengthM) });
      }
    }
  }
  function onGestureUp(ev: PointerEvent): void {
    const g = gesture;
    // another pointer's lift is not this gesture's
    if (g && ev.pointerId !== g.pointerId) return;
    // a cancelled touch (an edge swipe, a notification, a palm) puts nothing down
    if (g?.kind === "box" && ev.type === "pointercancel") { endGesture(true); return; }
    if (g?.kind === "ghost" && ev.type === "pointercancel") { endGesture(true); objects?.setGhost(null); changes?.setGhost(null); showGhost(null); return; }
    // a finger lifted from the ghost puts it down where it was (or is refused there)
    if (g?.kind === "ghost") { const p = ground.pick(ev.clientX, ev.clientY); endGesture(true); objects?.setGhost(null); changes?.setGhost(null); if (p) place(p); return; }
    endGesture(false);
  }
  /** A second finger is the camera's, always (Eric, 2026-11-04: "scroll and pinch ... should move the camera
   *  instead"): a first finger still undecided is let go; one holding the ghost drops it, and one pressing the selected
   *  place lets go of the move; then the rig pans from the first finger and the second goes on to it (a pinch zooms). */
  function secondFinger(ev: PointerEvent): void {
    if (touch && ev.pointerId !== touch.pointerId) { disarmTouch(); return; }
    const g = gesture;
    if (!g || ev.pointerType !== "touch" || ev.pointerId === g.pointerId || (g.kind !== "ghost" && g.kind !== "move" && g.kind !== "box" && !reshapes(g.kind))) return;
    const first: PanStart = { pointerId: g.pointerId, clientX: g.last?.clientX ?? g.from.x, clientY: g.last?.clientY ?? g.from.y, timeStamp: ev.timeStamp };
    if (g.kind === "ghost") { ghostToCamera(first); return; }
    // group mode: two fingers are the camera's (pan and pinch), so the box one finger began is let go, drawing nothing
    if (g.kind === "box") { endGesture(true); ground.rig.beginPan(first); return; }
    // a press on an object or a path's waypoint that two fingers turn out to be pinching selected nothing, and the
    // object or path goes back as it was: the selection goes back
    const back = !g.dragged ? g.selBefore : undefined;
    endGesture(true);
    if (back !== undefined) tool.reselectQuietly(back);
    ground.rig.beginPan(first);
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
    const boxed = g.kind === "rotate" || g.kind === "corner" || g.kind === "edge";
    if (g.kind === "box") {
      painter?.setSelectBox(null);
      if (cancel) return;
      // let go: a box over what it touches, or (not moved past a click's few pixels) a toggle of the proposal pressed
      if (g.dragged && g.last) toggleInBox({ x0: g.from.x, y0: g.from.y, x1: g.last.clientX, y1: g.last.clientY });
      else toggleAt(g.from.x, g.from.y);
      return;
    }
    if (cancel) {
      tool.cancelDraft(); tool.cancelReshape(); tool.cancelMove();
      if (boxed && g.base) tool.restore(g.base);
      return;
    }
    if (g.kind === "path") { const copy = copying; act(tool.endPath(copy ? `place a copy of ${plainName(copy)}` : undefined).then((s) => { if (s && copy) void finishCopy(s, copy); app.status(s ? (tool.isUnsaved(s) ? NOT_SAVED_YET : "Saved with your +") : "Press on the ground and drag to draw a path", "info"); }), "Drawing the path"); }
    // a press on a line's body or on a place let go without a drag is a click (it selects what is under it, another
    // drawing first), not a reshape or a move; so is a press on a waypoint of a path not selected (it selects the path,
    // and a bend there stays); on the selected path a bend pressed and let go is removed, an end stays (46)
    else if (!g.dragged && (g.kind === "move" || (reshapes(g.kind) && releasedWithoutADrag(tool.reshaping()?.kind ?? "bend", g.selBefore === g.subId) === "click"))) {
      const onWaypoint = reshapes(g.kind) && tool.reshaping()?.kind !== "bend" ? (g.subId ? tool.subs.get(g.subId) ?? null : null) : null;
      tool.cancelReshape(); tool.cancelMove();
      tool.reselectQuietly(g.selBefore);
      // a waypoint can lie a fingertip from the path's line: the path itself is what the tap meant
      if (onWaypoint) pickPinned(onWaypoint);
      else onClick(g.from.x, g.from.y);
    }
    else if (reshapes(g.kind)) act(tool.endReshape(), "Saving the line");
    else if (g.kind === "move") act(tool.endMove(), "Moving the shape");
    // the box's handles preview quietly: one save of the whole shape (its turn with it); a handle pressed and
    // let go without a drag saves nothing
    else if (boxed && g.dragged) { const s = tool.selected(); if (s) act(tool.setStyle({ widthM: s.widthM }), "Shaping the shape"); }
  }
  // Before the camera rig hears it (capture on the scene's container): a press that starts a gesture is ours.
  container.addEventListener("pointerdown", (ev) => {
    pressSel = tool.selectedId; // a grab selects what it takes; a press that turns out a click puts this back first
    if (ev.isPrimary) pressTaken = false;
    secondFinger(ev);
    // In Select several a press on a handle (it can overlap a neighbour on a phone) belongs to the selection beneath it,
    // not to editing the selected drawing. The same on every area (Eric, 11/24: same behaviour as Exit 12N).
    const severalMode = FEATURES.multiSelect && app.state.groupMode, modifier = FEATURES.multiSelect && modified(ev);
    if (severalMode && tool.mode === "select" && !app.state.menu
      && ev.button === 0 && ev.isPrimary && !gesture && ev.target instanceof Element && ev.target.closest(".handle")
      && routeAPress({ mode: "select", severalMode, modifier, pointer: pointerOf(ev), on: "handle" }) === "box") {
      take(ev, "box", null);
      return;
    }
    if (ev.target !== canvas || ev.button !== 0 || !ev.isPrimary || gesture) return;
    // a selection box: Shift, Ctrl or Cmd held, or "Select several" on (a tap toggles, a drag draws it); otherwise the camera has the press
    if (tool.mode === "select" && !app.state.menu && routeAPress({ mode: "select", severalMode, modifier, pointer: pointerOf(ev), on: "empty" }) === "box") {
      take(ev, "box", null);
      return;
    }
    // Shift held with a place or a path armed: not the tool's press (the camera pans)
    if (ev.shiftKey) return;
    if (tool.mode === "place" && ev.pointerType !== "mouse" && !app.state.menu) {
      // a finger: the camera has it until it is held still (then the ghost is in the hand, put down on release)
      armTouch(ev);
      return;
    }
    // a path waiting for its second waypoint: the press is the camera's (a drag pans), and its tap is that waypoint (onClick)
    if (tool.mode === "path" && secondFor) return;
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
    // A press on a waypoint of a path I may reshape (an end or a bend, selected or not, a fingertip off its dot) takes
    // that waypoint before anything else there (Eric, 11/23: "waypoint drags take priority"): its kite stands above the
    // dot and the end circles only on the selected path, so a press on the dot itself, below the kite or on a path not
    // selected reached the camera. A press on the selected path's body bends it there. A press on one of my placed
    // objects takes it (it is selected, and a drag carries it from where it was grabbed; let go without a drag it only
    // selects); anywhere else the map keeps the press, with or without a selection. A box's resize and turn begin at
    // its own handles, which stop propagation before this listener.
    // The pin stands above its object and is as much a handle as the body: the pin's proposal first, as a click takes it.
    const wp = waypointAt(ev.clientX, ev.clientY, pointerOf(ev));
    const pinId = pins.hitAt(ev.clientX, ev.clientY, ev.pointerType === "touch");
    const pinned = pinId ? tool.subs.get(pinId) ?? null : null;
    const p = ground.pick(ev.clientX, ev.clientY);
    const hit = pinned ? null : p ? grabbable(ev.clientX, ev.clientY, p) : null;
    const under = pinned ?? hit;
    const on = pressOnOf(under ? { id: under.id, kind: under.kind === "line" ? "line" : "point", mine: under.kind === "line" ? reshapeable(under) : tool.editable(under) } : null, null, tool.selectedId, wp?.id ?? null);
    const goes = routeAPress({ mode: "select", severalMode, modifier, pointer: pointerOf(ev), on });
    if (goes === "reshape") {
      const line = wp ? tool.subs.get(wp.id) : under;
      const last = (line?.waypoints?.length ?? 0) - 1;
      if (wp) startHandleDrag(ev, wp.id, wp.index === 0 ? "start" : wp.index === last ? "end" : "bend", wp.index);
      else if (line && p && tool.beginReshape(line.id, p, grabM(p))) take(ev, "reshape", line.id);
      return;
    }
    if (!under || goes !== "move") return;
    // A body is grabbed at the ground point under the press. A pin is held by its head, which stands above and away from
    // its object: the object follows the ground under the pointer less that gap (as the pin stood on press), so it does not
    // jump to the head.
    const centre = pinned?.coords[0] ? clientOf(pinned.coords[0][0], pinned.coords[0][1]) : null;
    const lead = pinned && centre ? { x: ev.clientX - centre[0], y: ev.clientY - centre[1] } : undefined;
    if ((pinned ? !!centre : !!p) && tool.beginMove(under.id, !pinned && p ? { lat: p.lat, lon: p.lon } : undefined)) take(ev, "move", under.id, null, null, lead);
  }, { capture: true });
  const pointerOf = (ev: PointerEvent): "mouse" | "touch" | "pen" => ev.pointerType === "touch" ? "touch" : ev.pointerType === "pen" ? "pen" : "mouse";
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
    take(ev, kind, subId, kind === "corner" ? selectionBox(s).corners[index] ?? null : null, kind === "edge" ? index : null);
  }
  /** Whether a press asks for a selection box: Shift, Ctrl or Cmd held (Cmd is a Mac's Ctrl; its Ctrl-click also fires a
   *  context menu, which the canvas suppresses). */
  const modified = (ev: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => ev.shiftKey || ev.ctrlKey || ev.metaKey;
  /** The client pixel of a local point, or null behind the camera. */
  function clientOf(x: number, y: number): [number, number] | null {
    const v = new Vector3(x, ground.surfaceHeightAt(x, y), -y).project(ground.camera);
    if (!(v.z <= 1) || !Number.isFinite(v.x)) return null;
    const r = canvas.getBoundingClientRect();
    return [r.left + ((v.x + 1) / 2) * r.width, r.top + ((1 - v.y) / 2) * r.height];
  }
  /** A box with a modifier (or in group mode) toggles every shown proposal it touches: the same rule as a modified click,
   *  so it can deselect too. Removals and things that are there are not box-selected. */
  function toggleInBox(box: { x0: number; y0: number; x1: number; y1: number }): void {
    tool.toggleIds(boxHits(tool.visible(), box, (x, y) => clientOf(x, y)));
  }
  /** A modified click or a tap in group mode: toggle the proposal under the point; on empty ground, nothing. Where several lie
   *  there (a crowd's pin stands for all of them, an object may stand on a path) each tap takes the next one not yet selected,
   *  and once all are in it takes the first out (46). */
  function toggleAt(clientX: number, clientY: number): void {
    // a pin first, as a click does; a change to what is there is never one of several (the box leaves them out too)
    const pinned = pins.hitAt(clientX, clientY, lastPressTouch), onPin = pinned ? tool.subs.get(pinned) : undefined;
    if (onPin) {
      if (isChange(onPin)) return;
      const crowd = [onPin.id, ...pins.stackedWith(onPin.id)].filter((id) => { const s = tool.subs.get(id); return !!s && !isChange(s); });
      tool.toggleIds(toggledByATap(crowd, tool.selectedIds()));
      return;
    }
    const p = ground.pick(clientX, clientY);
    if (!p) return;
    tool.toggleIds(toggledByATap(drawingsUnder(clientX, clientY, p).map((s) => s.id), tool.selectedIds()));
  }
  /** A line of mine to change within grabbing distance of a point (Draw path reshapes it rather than drawing over it). */
  function lineOfMineAt(p: Pick): Submission | null {
    const hit = tool.hitTest(p.x, p.y, grabM(p));
    return hit && hit.kind === "line" && tool.editable(hit) && !tool.isProvisional(hit) ? hit : null;
  }
  /** A path whose waypoints a press takes: one I may shape (mine, or someone else's selected on a desk), saved already. */
  const reshapeable = (s: Submission) => s.kind === "line" && (s.waypoints?.length ?? 0) >= 2 && tool.shapeable(s) && !tool.isProvisional(s);
  /** The waypoint of a path I may reshape under a client pixel, within the pointer's reach (46's waypointUnder). */
  function waypointAt(clientX: number, clientY: number, pointer: "mouse" | "touch" | "pen"): { id: string; index: number } | null {
    const paths: PathOnScreen[] = tool.visible().filter(reshapeable).map((s) => ({
      id: s.id, selected: s.id === tool.selectedId,
      waypoints: s.waypoints!.map((w) => { const c = clientOf(w[0], w[1]); return c ? { x: c[0], y: c[1] } : null; }),
    }));
    return paths.length ? waypointUnder({ x: clientX, y: clientY }, paths, pointer) : null;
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
  /** Refused here (outside the drawable area): the not-allowed cursor, the boundary flashed near the point, a word. */
  function refuse(p: Pick): void {
    canvas.style.cursor = "not-allowed";
    ground.flashBoundary(p.x, p.y);
    app.status(`Outside the study area: ${OUTSIDE}`, "info");
  }
  /** A type that reports on a tree (an area's `snapToTree`) goes on the nearest tree within a few metres of the point; any other, or no tree near, as it was. */
  /** A report pin (an area's `pin` types: bathroom wanted, bathroom problem, ponding) tapped on a park building goes on the
   *  building: the ray meets its footprint's box in front of the ground, so the pin is put at the building's middle, not on the
   *  ground behind it. Any other type, or a tap not on a building, as it was. */
  function onTheBuilding(p: Pick, clientX: number | null, clientY: number | null): Pick {
    if (clientX === null || clientY === null || !isReportPin(tool.style.typeId) || !there) return p;
    const hit = pickStanding(ground, there, clientX, clientY, false);
    if (!hit || hit.thing.kind !== "building" || hit.distance >= ground.camera.position.distanceTo(new Vector3(p.x, p.z, -p.y)) - 0.5) return p;
    const b = hit.thing, ll = grids.inner.local.toLatLon(b.x, b.y);
    return { ...p, lat: ll.lat, lon: ll.lon, x: b.x, y: b.y, z: grids.heightAtLocal(b.x, b.y) };
  }
  function onTheTree(p: Pick): Pick {
    if (!snapsToTree(tool.style.typeId) || !there) return p;
    const tree = there.at(p.x, p.y, SNAP_TO_TREE_M, (t) => t.kind === "tree");
    // by the trunk (a tap under a wide crown finds the tree, not necessarily a near one), and only onto a tree that stands on the board
    if (!tree || Math.hypot(tree.x - p.x, tree.y - p.y) > SNAP_TO_TREE_M || region.tierAt(tree.x, tree.y) > 1) return p;
    const ll = grids.inner.local.toLatLon(tree.x, tree.y);
    return { ...p, lat: ll.lat, lon: ll.lon, x: tree.x, y: tree.y, z: grids.heightAtLocal(tree.x, tree.y) };
  }
  /** "Place here": the armed type where the blue figure stands, the view's focus (20/73); the browser's location is not
   *  asked. Outside the drawable area it is refused in the usual words, as a tap there would be. */
  function placeWhereTheFigureStands(): void {
    place(pickWhereTheFigureStands(ground.rig.pose, { toLatLon: (x, y) => grids.inner.local.toLatLon(x, y), heightAt: (x, y) => grids.heightAtLocal(x, y), tierAt: (x, y) => region.tierAt(x, y) }));
  }
  /** Put the armed preset down at a point, as the ghost showed it (refused outside the drawable area). A save that
   *  fails keeps it on the map: said so, and tried again. */
  function place(at: Pick, clientX: number | null = null, clientY: number | null = null): void {
    if (!at.inRegion) { refuse(at); return; }
    const onBuilding = onTheBuilding(at, clientX, clientY), p = onTheTree(onBuilding), onTree = p !== onBuilding;
    const moving = tool.movingThing, copy = copying;
    act(tool.placeDot(p, copy ? `place a copy of ${plainName(copy)}` : undefined).then(async (s) => {
      app.status(tool.isUnsaved(s) ? NOT_SAVED_YET : moving ? `Proposed: move the ${moving.label} here, with your +` : copy ? "Placed a copy, with your +" : onTree ? "Placed on the nearest tree, with your +" : onBuilding !== at ? "Placed on the building, with your +" : "Placed, with your +", tool.isUnsaved(s) ? "error" : "info");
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
    copyFromCard = tool.selectedId !== null; // the card the copy was tapped on hides the phone's dock; it stays hidden
    tool.select(null);
    tool.setMode(src.kind === "line" ? "path" : "place");
    act(tool.pickType(type), "Copying the proposal");
    act(tool.setStyle({ widthM: src.widthM, shape: src.shape, color: src.color }), "Copying the proposal");
    if (src.kind === "point") { tool.placeTurnDeg = 0; tool.turnPlacement(src.rotationDeg ?? 0); }
    copying = { typeId: src.typeId, note: src.note ?? null, label: src.label ?? null, ...(src.shape === "square" && src.lengthM ? { lengthM: src.lengthM } : {}) };
    app.setMenu(null);
    // one line and nothing else: the object's own name, and how to put it down (the notice carries it, with its Cancel)
    copyText = `Placing a copy of ${plainName(src)}. ${src.kind === "line" ? "Press on the map and drag to draw it." : `${onATouchScreen() ? "Tap" : "Click"} on the map to put it down.`}`;
    syncCopyChrome();
    canvas.focus({ preventScroll: true });
    refreshGhost();
  }
  /** The copy is down: it gets the original's note, name and a rectangle's length in one save of the drawing as it
   *  stands (whatever is selected now). A copy whose first save is still retrying takes them on the map at once, and its
   *  retry carries them (40's save keeps a change to a drawing not saved yet and sends it when it lands). */
  async function finishCopy(s: Submission, copy: NonNullable<typeof copying>): Promise<void> {
    const now = tool.subs.get(s.id);
    if (!now || (!copy.note && !copy.label && !copy.lengthM)) return;
    await tool.save({ ...now, note: copy.note ?? now.note ?? null, label: copy.label ?? now.label ?? null, ...(copy.lengthM && now.shape === "square" ? { lengthM: copy.lengthM } : {}) });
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
  app.on("menu", (m) => { refreshGhost(); if (m !== "presets") painter?.setSpot(null); });
  // The wheel, a two-finger scroll and a trackpad pinch (ctrl and the wheel) are the camera's everywhere, over the
  // ghost and the selection too: a drawing is turned and sized only by its selection box (Eric, 2026-11-04).

  // ── clicks: place, select ──────────────────────────────────────────────
  let down: { x: number; y: number; button: number } | null = null;
  canvas.addEventListener("pointerdown", (ev) => { down = { x: ev.clientX, y: ev.clientY, button: ev.button }; });
  // A tap or a drag (47): the press's farthest wander, its time and the most fingers down at once, from the window's capture
  // (before the dropdown and the list hear the press and close), with what was open and selected when it came down.
  const fingersDown = new Set<number>();
  let trace: { id: number; x: number; y: number; t: number; movedPx: number; fingers: number; pointer: "mouse" | "touch" | "pen"; openBefore: boolean; selected: boolean } | null = null;
  window.addEventListener("pointerdown", (ev) => {
    // a first pointer starts afresh (a release outside the window may never have been heard)
    if (ev.isPrimary) fingersDown.clear();
    fingersDown.add(ev.pointerId);
    if (trace && ev.pointerId !== trace.id && fingersDown.has(trace.id)) { trace.fingers = Math.max(trace.fingers, fingersDown.size); return; }
    trace = ev.target === canvas ? { id: ev.pointerId, x: ev.clientX, y: ev.clientY, t: ev.timeStamp, movedPx: 0, fingers: fingersDown.size, pointer: pointerOf(ev),
      openBefore: !!app.state.menu || !!chrome?.pickListOpen, selected: tool.selectedIds().length > 0 || !!tool.selectedThing } : null;
  }, { capture: true });
  window.addEventListener("pointermove", (ev) => { if (trace && ev.pointerId === trace.id) trace.movedPx = Math.max(trace.movedPx, Math.hypot(ev.clientX - trace.x, ev.clientY - trace.y)); }, { capture: true });
  const lift = (ev: PointerEvent) => { fingersDown.delete(ev.pointerId); if (ev.type === "pointercancel" && trace?.id === ev.pointerId) trace = null; };
  window.addEventListener("pointerup", lift, { capture: true });
  window.addEventListener("pointercancel", lift, { capture: true });
  /** What the press now being let go was (47), or null when it was not one that began on the map. */
  const pressNow = (ev: PointerEvent): PressKind | null => trace && trace.id === ev.pointerId
    ? pressIs({ pointer: trace.pointer, movedPx: Math.max(trace.movedPx, Math.hypot(ev.clientX - trace.x, ev.clientY - trace.y)), ms: ev.timeStamp - trace.t, fingers: trace.fingers })
    : null;
  // After a finger's tap opens Add, the browser's own mouse events for that tap follow: their press on the map must not
  // take the focus from the search (the keyboard would go down again). Kept off for a moment after such a tap.
  let keepFocusUntil = 0;
  window.addEventListener("mousedown", (ev) => { if (ev.timeStamp < keepFocusUntil && ev.target === canvas) ev.preventDefault(); }, { capture: true });
  // whether the last press was a finger's (a pin gives a finger a few pixels more than a mouse: 57's TAP_SLOP)
  container.addEventListener("pointerdown", (ev) => { lastPressTouch = ev.pointerType === "touch"; }, { capture: true });
  canvas.addEventListener("pointerup", (ev) => {
    const d = down; down = null;
    const kind = pressNow(ev);
    const facts = trace && trace.id === ev.pointerId ? { openBefore: trace.openBefore, selected: trace.selected } : null;
    trace = null;
    if (!d || d.button !== 0 || Math.hypot(ev.clientX - d.x, ev.clientY - d.y) > (ev.pointerType === "touch" ? RIG.touchTapSlopPx : DRAG_PX)) return;
    onClick(ev.clientX, ev.clientY, kind === "tap" && facts ? { ...facts, touch: ev.pointerType !== "mouse", timeStamp: ev.timeStamp } : null);
  });
  // A double-click recentres the camera, only with the select tool.
  ground.rig.recentreOnDoubleClick = () => tool.mode === "select" && !pressTaken; // not a double-click on a waypoint or an object
  /** A click, or a tap let go on the map. `tap` is set for a short still press that began on the map (47): what was open and
   *  selected when it came down. */
  function onClick(clientX: number, clientY: number, tap: { openBefore: boolean; selected: boolean; touch: boolean; timeStamp: number } | null = null) {
    const p = ground.pick(clientX, clientY);
    // a path chosen at a tap: this tap (or click) is its second waypoint, wherever it lands
    if (secondFor && tool.mode === "path") {
      if (!p) return;
      if (tapDoes({ mode: "path", groupMode: false, on: "nothing", selected: false, openBefore: false, inRegion: p.inRegion, awaitingSecond: true }) === "refuse") { refuse(p); return; }
      secondWaypoint(p);
      return;
    }
    if (tool.mode === "place") {
      if (!p) return;
      showGhost(null);
      place(p, clientX, clientY);
      return;
    }
    if (tool.mode !== "select") return;
    // a pin first: a tap on a proposal's pin selects it exactly as a tap on its object does (a stack's pin: the one it shows)
    const pinned = pins.hitAt(clientX, clientY, lastPressTouch), onPin = pinned ? tool.subs.get(pinned) : undefined;
    if (onPin) { pickPinned(onPin); return; }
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
    // a tap on empty ground with nothing selected and nothing open opens Add there (47); outside the drawable area it is refused
    const does = tap && !hit ? tapDoes({ mode: "select", groupMode: !!(FEATURES.multiSelect && app.state.groupMode), on: "nothing", selected: tap.selected, openBefore: tap.openBefore, inRegion: p.inRegion, awaitingSecond: false }) : null;
    if (does === "open-add" || does === "refuse") {
      tool.select(null);
      canvas.dispatchEvent(new CustomEvent<GroundPoint | null>(GROUND_CLICK, { detail: { x: p.x, y: p.y, drawingId: null } }));
      if (does === "refuse") refuse(p); else openAddHere(p, clientX, clientY, tap!);
      return;
    }
    tool.select(hit ? hit.id : null);
    canvas.dispatchEvent(new CustomEvent<GroundPoint | null>(GROUND_CLICK, { detail: { x: p.x, y: p.y, drawingId: hit?.id ?? null } }));
  }

  /** Open Add at a tapped point (47): a grey kite marks the spot while the menu is open, and what is chosen goes down there,
   *  through the same placement as a click with it armed (the same refusals, save, undo and nearby offer); a path starts
   *  there and waits for its second waypoint. Called in the pointerup that was the tap, so the search's focus is the
   *  gesture's (a phone's keyboard comes up). */
  function openAddHere(at: Pick, clientX: number, clientY: number, tap: { touch: boolean; timeStamp: number }): void {
    if (!chrome) return;
    painter?.setSpot({ x: at.x, y: at.y });
    if (tap.touch) keepFocusUntil = tap.timeStamp + 1000;
    chrome.openPresetsAt({ x: clientX, y: clientY }, (kind) => {
      painter?.setSpot(null);
      canvas.focus({ preventScroll: true }); // the keys (Escape) are the map's again, and a phone's keyboard goes
      if (kind === "point") {
        // where the tap was on the screen now (the camera may have moved since): a report pin goes on a building there
        const c = clientOf(at.x, at.y);
        showGhost(null);
        place(at, c?.[0] ?? null, c?.[1] ?? null);
        return;
      }
      if (!at.inRegion) { refuse(at); return; }
      tool.beginPath(at);
      secondFor = at;
      promptSecond();
    });
  }
  function promptSecond(): void {
    // the kites and pins let the press through to the map meanwhile: the live end's kite sits under the cursor (90's CSS)
    document.body.dataset.secondWaypoint = "";
    chrome?.setPromptLine({ text: `${clickOrTap(undefined, true)} to place the second waypoint`, cancel: () => { tool.setMode("select"); app.clearStatus(); } });
  }
  /** The second waypoint of a path chosen at a tap: the path between the two, routed as a drag would route it, saved with
   *  my + and selected. Too near the first (under half a metre), or no way found, and it waits for another tap. */
  function secondWaypoint(p: Pick): void {
    const first = secondFor;
    if (!first) return;
    if (Math.hypot(p.x - first.x, p.y - first.y) < 0.5) { app.status(`${clickOrTap(undefined, true)} a little further from the first waypoint`, "info"); return; }
    endSecondWait();
    const copy = copying;
    act((async () => {
      await tool.pathTo(p);
      const s = await tool.endPath(copy ? `place a copy of ${plainName(copy)}` : undefined);
      if (s) { if (copy) await finishCopy(s, copy); app.status(tool.isUnsaved(s) ? NOT_SAVED_YET : "Saved with your +", tool.isUnsaved(s) ? "error" : "info"); return; }
      // no way there: the path starts again at the first waypoint and waits for another tap
      if (tool.mode !== "path") return;
      tool.beginPath(first);
      secondFor = first;
      promptSecond();
      app.status(`No way found to there: ${clickOrTap()} another spot`, "info");
    })(), "Drawing the path");
  }

  /** Select what a pin stands for, as a click on the thing itself does: the proposal; for a removal, the thing it would
   *  take away (a removal is never what a press takes: the thing's "here today" card holds the vote), when that thing
   *  is still there to select. */
  function pickPinned(s: Submission): void {
    const gone = changeOf(s.typeId)?.action === "remove" ? there?.things.find((t) => t.id === s.existing?.id) : undefined;
    if (gone) { tool.selectExisting(gone); canvas.dispatchEvent(new CustomEvent<GroundPoint | null>(GROUND_CLICK, { detail: null })); return; }
    tool.select(s.id);
    const at = spotOf(s);
    canvas.dispatchEvent(new CustomEvent<GroundPoint | null>(GROUND_CLICK, { detail: { x: at[0], y: at[1], drawingId: s.id } }));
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

  // ── hover: the drawing under the pointer (lifted and outlined) ──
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
      if (tool.mode === "path" && secondFor) {
        // waiting for the second waypoint: the path follows the cursor from the first, as a drag shows it
        app.setCursorTier(p ? p.tier : null);
        setHoverThing(null);
        setHover(null);
        canvas.style.cursor = p?.inRegion ? "crosshair" : "not-allowed";
        if (p?.inRegion) act(tool.pathTo(p), "Routing the path");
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
      // over a waypoint of a path I may reshape: its circle and cue, as a press there takes it (before a pin or a body)
      const wp = waypointAt(x, y, "mouse");
      const wpLine = wp ? tool.subs.get(wp.id) : undefined, wpAt = wpLine?.waypoints?.[wp!.index];
      if (wp && wpAt) {
        painter?.setNode({ x: wpAt[0], y: wpAt[1], waypoint: wp.index }, wp.id);
        canvas.style.cursor = "grab";
        setHover({ id: wp.id, x, y });
        setHoverThing(null);
        canvas.dispatchEvent(new CustomEvent<GroundPoint | null>(GROUND_HOVER, { detail: { x: wpAt[0], y: wpAt[1], drawingId: wp.id } }));
        return;
      }
      const under = p ? tool.hitTest(p.x, p.y, grabM(p)) : null;
      // over another proposal's pin: that proposal is the one under the pointer, whatever lies on the ground behind it
      // (over its own drawing's pin the drawing answers as before: a path of mine shows the node a press would take)
      const pinned = pins.hitAt(x, y), onPin = pinned && pinned !== under?.id ? tool.subs.get(pinned) : undefined;
      if (onPin) {
        showNode(null, p);
        canvas.style.cursor = onPin.kind === "point" && tool.shapeable(onPin) && tool.editable(onPin) ? "grab" : "pointer"; // my place's pin is a handle for carrying it
        setHover({ id: onPin.id, x, y });
        setHoverThing(null);
        const at = spotOf(onPin);
        canvas.dispatchEvent(new CustomEvent<GroundPoint | null>(GROUND_HOVER, { detail: { x: at[0], y: at[1], drawingId: onPin.id } }));
        return;
      }
      // over no drawing, a thing already there (a tree standing in front, or the court or path on the ground) wears its
      // "here today" outline; a drawing under a crown is still the one under the pointer (a crown never takes it)
      const thing = p ? thingUnder(x, y, p, under) : null;
      const hit = thing ? null : under;
      // the selected path I may shape shows the node a press would bend; a place of mine is carried by a press, selected or
      // not (only where a press would take it: nothing standing in front); the body of a path not selected pans, as does
      // someone else's place, and keeps the plain pointer (its waypoints are taken above)
      const grab = hit && p && tool.shapeable(hit) && (hit.kind === "line" ? hit.id === tool.selectedId && reshapeable(hit) : tool.editable(hit)) ? grabbable(x, y, p) : null;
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
      // and it leaves Select several: a plain drag pans again (Eric's A4, 2026-11-20; debug-a3a4/causes.md)
      if (app.state.groupMode) app.setGroupMode?.(false);
      // the preset (and the ghost) cleared, an unconfirmed drawing discarded
      cancelCopy();
      return;
    }
    const sel = tool.selected();
    // Delete and Backspace take my + back (hidden, never deleted; Undo brings it back), the same as the card's "−"
    if ((ev.key === "Delete" || ev.key === "Backspace") && sel && tool.editable(sel)) { ev.preventDefault(); act(chrome!.withdrawSelected(), "Taking your + back"); }
  });

  // ── the top map: which proposals the map shows at the phase (step 45), recomputed when votes, joints or the phase change ──
  const overlaps = new OverlapTable();
  const switches = topMapSwitchesOf(AREA, window.location.search);
  let topQueued = false;
  function recomputeTopMap(): TopResult | null {
    // an area without turns (Riverside) shows every proposal unless Top proposals only is on (87, Eric 11/24: the same menus)
    if (!FEATURES.topMap && app.state.showAll) { tool.setTopFilter(null); return null; }
    const { proposals, votes, ghosts } = topInputOf(tool.submissions(), tool.joints());
    // the turn the map shows (87): mine, the one an admin browses, or in Vote mode the final turn, where every proposal is seen;
    // without turns it is always the final one
    const admin = !!app.state.me?.admin, voteMode = app.state.voteMode || !FEATURES.topMap;
    const phase = turnShown({ voteMode, turnBased: FEATURES.phases, admin, mapPhase: app.state.mapPhase, myPhase: app.state.myPhase, finalTurn: finalTurnOf(proposals, votes, ghosts) });
    const top = chooseTopMap(proposals, votes, ghosts, { ...switches, viewerId: opts.authorId, viewerOwnIds: tool.placementIds(), phase, overlaps });
    app.setTopMap(top);
    // the admin browsing a turn (the stepper) sees that turn's map and nothing else, their own losers included; so does
    // Vote mode with Top proposals only; with it off, every proposal the turn lets the visitor see (87)
    const own = new Set(tool.placementIds());
    const mine = (s: Submission) => s.authorId === opts.authorId || own.has(s.id);
    const filter = filterShown(top, { voteMode: voteMode || !FEATURES.phases, admin, browsing: admin && app.state.mapPhase !== null, showAll: app.state.showAll }, tool.submissions(), mine);
    tool.setTopFilter(filter && { ...filter, selected: withMadeHere(filter.selected, tool.submissions(), mine) });   // on the final map, what I added there stays (40/16)
    return top;
  }
  /** Once per burst of changes (a poll that brings many, a vote and its answer), as soon as the call stack is clear. */
  function scheduleTopMap(): void {
    if (topQueued) return;
    topQueued = true;
    queueMicrotask(() => { topQueued = false; try { recomputeTopMap(); } catch (e) { app.report(e, "Choosing the top map"); } });
  }
  app.on("my-phase", scheduleTopMap); app.on("map-phase", scheduleTopMap); app.on("show-all", scheduleTopMap); app.on("vote-mode", scheduleTopMap);
  // the joints and my phase: from the API at start (an older API without them reads as none, phase 0)
  const readJoints = async () => { try { tool.absorbJoints(await store.joints()); } catch { /* an API without joints */ } };
  try { me = await store.me(); tool.setMyPhase(me.phase); tool.setPlacements(me.placementIds ?? []); app.setMe(me); } catch { /* an API without /me: phase 0, counted from the placements this page makes */ }
  await readJoints();

  // ── load existing, then keep in step with the room ─────────────────────
  // The first read is asked until it answers. Who-am-I answered a moment ago, so an answer lost here (a 500, none in
  // time, a dropped connection) is the moment's trouble, and giving up on it was the whole start lost: "Failed to
  // start", no tools and no proposals until a reload. A refusal (a 4xx) or a reply that fails its schema still fails it.
  tool.absorb(await untilItAnswers(() => listShown(), { baseMs: 500, maxMs: 8000, onWake: (wake) => window.addEventListener("online", wake) }));
  // Exit 12N Tactical and the final map say which map this is (40/14, 40/16), once the map shows: the loading line would take the place of an earlier one
  if (TACTICAL || FINAL) { let said = false; const say = () => { if (!said) { said = true; app.status(TACTICAL ? TACTICAL_LINE : finalLine(app.state.topMap?.selected.length ?? 0, tool.submissions().filter(hasSupport).length)); } }; if (app.state.phase === "ready") say(); else app.on("phase", (p) => { if (p === "ready") say(); }); }
  chrome.render();
  app.setSubmissions(tool.submissions());
  // what a reload took: the undo and redo stacks and the nearby proposal's offer come back with the drawings (20/06), before
  // the bar and the strip first draw; each change is written down from here on
  app.on("group-mode", () => keepWay());
  const session = opts.session;
  // only with the real store, and only for the same author: a start on the memory buffer (the API asleep) sees no rows, so it
  // would drop every entry and write the empty stacks over the kept ones; a sign-out reloads as another author
  if (session && app.state.storeKind === "api") {
    if (session.kept.who === opts.authorId) {
      tool.restoreActions(session.kept.actions);
      tool.restoreOffer(session.kept.offer);
    }
    const keepActions = () => session.keep({ who: opts.authorId, actions: tool.savedActions() });
    keepActions();
    tool.history.onChange(keepActions);
  }
  // Not absorbed while someone is mid-edit: a gesture, a field of the card or the popup (a refresh would put the
  // stored note or width back under their cursor), a write still on its
  // way (the list may carry the old version); and a list asked for before the tool's last change is stale.
  const editing = () => { const a = document.activeElement; return !!a && !!a.closest("#draw-card, #shape-popup") && a.matches("input, textarea, select"); };
  // when the list is read and taken in is 72's: one read at a time, the newest answer only, none while a hand is busy
  const { refresh, setPollMs } = keepInStep<Submission[]>({
    list: () => listShown(),
    absorb: async (fresh) => {
      tool.absorb(fresh);
      await readJoints();
      const askedMe = Date.now();
      me = await store.me(); tool.absorbMe(me, askedMe); app.setMe(me);   // a /me asked before a placement of mine landed must not set the turn back
    },
    inHand: () => !!gesture || tool.busy() || editing() || tool.writesInFlight() > 0,
    lastChangeAt: () => tool.lastChangeAt,
    // the store answers: the line about what could not be sent goes, and the drawings whose save failed get another go
    answered: () => { app.requestAnswered(); if (tool.unsavedDrawings().length) void tool.retrySaves(); },
    // a failed poll is not said (nothing the visitor did is waiting on it): the app keeps it quiet (20/05)
    report: (e) => app.report(e, "Refreshing the proposals"),
    isNetworkFailure,
  });
  setPollMs(opts.pollMs ?? 0);
  // back online: the drawings not saved yet go now, not at the next backoff
  window.addEventListener("online", () => { if (tool.unsavedDrawings().length) void tool.retrySaves(); });

  const gestureDone = (s: Submission | null): Submission => { if (!s) throw new Error("the proposal did not change (outside the editable area, or no route)"); return s; };
  return {
    get storeKind() { return app.state.storeKind; },
    async setStore(next) {
      store = storeTrueHeights(next.store, groundLift);
      next = { ...next, store };
      void store.me().then((m) => { me = m; app.setMe(m); }, () => { /* an API without /me */ });
      await tool.setStore(next);
      tool.absorb(await listShown());
      app.setSubmissions(tool.submissions());
    },
    unsaved: () => tool.unsavedDrawings(), retrySaves: () => tool.retrySaves(),
    hiddenOfMine: () => tool.hiddenOfMine(), showAgain: (id) => tool.showAgain(id),
    withdrawSelected: () => chrome!.withdrawSelected(), undoWithdraw: () => tool.undoWithdraw(),
    restoreWay(way) {
      wayRestored = true;
      if (way && way.mode === "select") { if (way.group) app.setGroupMode(true); }
      // a selection (the panel's view landed on a proposal) is where the hands were last: it wins over an armed Add
      else if (way && !tool.selectedIds().length && !tool.selectedThing) {
        const type = way.typeId ? TYPES_BY_ID.get(way.typeId) : undefined;
        tool.setMode(way.mode);
        if (type && type.kind === (way.mode === "path" ? "line" : "point")) void tool.pickType(type);
      }
      keepWay();
    },
    setMode: (m) => tool.setMode(m), mode: () => tool.mode, busy: () => tool.busy(), dragging: () => !!gesture, placeDot: (p) => tool.placeDot(p), armCustom: (named) => { tool.setMode("place"); tool.style = suggestedStyle("point", named); }, select: (id) => tool.select(id), selected: () => tool.selected(),
    selectIds: (ids) => tool.selectIds(ids), toggleSelected: (id) => tool.toggleSelected(id), selectedIds: () => tool.selectedIds(),
    voteOn: (id, dir) => tool.voteOn(id, dir), voteJoint: (ids, members, dir) => tool.voteJoint(ids, members, dir), linkVote: (mine, target) => tool.linkVote(mine, target), downvoteNearby: (id) => tool.downvoteNearby(id), joints: () => tool.joints(),
    takeInstead: (mineId, targetId) => tool.takeInstead(mineId, targetId), dismissSuggestion: () => tool.dismissSuggestion(), checkSuggestion: () => tool.checkSuggestion(), outlineSuggested: (ties) => tool.outlineSuggested(ties),
    topMap: () => app.state.topMap, recomputeTopMap, me: () => me,
    setFlight(fly) { flyThere = fly; tool.setFlight(FEATURES.undoFlight ? fly : null); },
    setStyle: (s, quiet) => tool.setStyle(s, quiet), setNote: (t) => tool.setNote(t), vote: (d) => tool.vote(d), setShowOthers: (on) => tool.setShowOthers(on), setOpacity: (f) => tool.setOpacity(f),
    setOthersHere: (mates) => chrome?.setOthersHere((id) => { const s = tool.subs.get(id); const out = [...mates(id)]; const seen = new Set(out.map((o) => o.id)); for (const o of stackMates(id)) if (!seen.has(o.id)) { seen.add(o.id); out.push(o); } if (s) for (const o of tool.allWithin(s.coords[0]![0], s.coords[0]![1], 0.5)) if (o.id !== id && !seen.has(o.id)) { seen.add(o.id); out.push({ id: o.id, name: nameOf(o), net: netVotes(o), color: o.color }); } return out; }),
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
    drawn: (id) => objects?.stats(id) ?? null,
    pinned: () => objects?.pins?.shown?.() ?? [],
    refreshMe: async () => { try { const asked = Date.now(); me = await store.me(); tool.absorbMe(me, asked); app.setMe(me); return me; } catch { return null; } },
    async adminDelete(id, name) {
      // the page reads the store again at once (the live channel says "deleted" too, a moment later)
      const reread = async () => { tool.absorb(await listShown()); await readJoints(); };
      await store.adminDelete(id);
      const action = deleteAction(store, { id }, name, reread);
      tool.history.record(action);
      await reread();
      return action;
    },
    history: tool.history, remember: (label, undo, redo) => tool.remember(label, undo, redo),
    visible: () => tool.visible(), phaseRows: () => tool.phaseRows(), eligibleRows: () => tool.eligibleRows(), writesInFlight: () => tool.writesInFlight(),
    setCardActions(a) { chrome!.onShare = a.share; chrome!.onStep = a.step; chrome!.render(); },
  };
}
