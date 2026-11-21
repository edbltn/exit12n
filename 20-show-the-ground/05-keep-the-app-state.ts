// The app's one shared object: typed state every step reads, typed events every step
// subscribes to, and a lifecycle (starting → ground → ready, or failed). 05-start-the-app.ts
// creates it and hands it to each step, so steps never call each other's closures: the
// drawing step announces that the submissions changed, the hotspot step listens; the
// hotspot step announces a selection, the describe step listens.
import type { Me, Submission } from "@vote-on-proposals/20-describe-a-submission";
import type { TopResult } from "@choose-the-top-map/00-choose-the-top-map";
import type { Tier } from "./25-mark-the-region";
import type { CameraState } from "./35-rig-the-camera";

/** starting: nothing shown yet; ground: the terrain is up, the structures still loading; ready: everything; failed: start-up broke. */
export type Phase = "starting" | "ground" | "ready" | "failed";
export type LayerName = "trees" | "buildings" | "bridges" | "piers" | "features";
/** A line of the status line; `action`: one button after its words (Undo after an admin's delete), which the line runs
 *  and then clears itself. */
export interface Status { level: "info" | "busy" | "error"; text: string; action?: { label: string; run(): void } }
/** The one menu open at a time: the place tool's presets, the More window (`layers`, its old name), the About plate, or
 *  the top proposals' list (the rail hides while any is open on a phone). */
export type MenuName = "presets" | "layers" | "about" | "top";
/** The drawing under the pointer, and where the pointer is (the hover card sits beside it). */
export interface Hover { id: string; clientX: number; clientY: number }

/** The suggestion on screen: "Vote for this instead" (mine was just placed within reach of someone else's of the same
 *  kind). `distanceM` is from my centre to the other's footprint edge (0 inside it); `expiresAt` is when it goes by itself. */
/** How long a suggestion stays up (ms), counted from when it is set, not from when it was worked out. */
export const SUGGESTION_MS = 12000;
export interface Suggestion { mineId: string; targetId: string; distanceM: number; targetVotes: number; expiresAt: number }

export interface AppState {
  phase: Phase;
  terrainLoaded: boolean;
  structuresLoaded: boolean;
  /** The streets' surfaces and markings (step 15's surfaces-ground and surfaces-lines) are laid, or there were none to lay. */
  streetsLoaded: boolean;
  /** The last error any step reported (the checks read it). */
  error?: string;
  /** Terrain mesh vertices per grid (for the checks and the vertex budget). */
  vertices: Record<string, number>;
  /** "api" or "memory": which store keeps the drawings. */
  storeKind: "api" | "memory";
  submissions: readonly Submission[];
  /** The one proposal selected, or null when none or several are (the old single selection; `selectedIds` is the set). */
  selectedSubmissionId: string | null;
  /** The selection, in the order it was made (empty: none). */
  selectedIds: readonly string[];
  /** "Select several" is on (a tap toggles, a one-finger drag draws a box). */
  groupMode: boolean;
  /** This user's phase (from /api/me at start, then each placement's answer + 1). */
  myPhase: number;
  /** The phase the map and the Top view show; null follows myPhase (clamped to the top map's maxPhase). */
  mapPhase: number | null;
  /** "Show all": the map shows every proposal, as before this round, instead of the top map. */
  showAll: boolean;
  /** The last top map computed (null until the first). */
  topMap: TopResult | null;
  /** The suggestion on screen, or none. */
  suggestion: Suggestion | null;
  /** The API's last answer about me (`/api/me`: my phase, what I placed and voted for, whether I am an admin), or null
   *  before it has answered. */
  me: Me | null;
  /** Admin mode is on: only ever true for an admin (30-draw-proposals/85-clear-up-as-admin.ts keeps it, per browser). */
  adminOn: boolean;
  selectedHotspotId: string | null;
  /** The study-area tier under the cursor while a drawing tool is armed (null otherwise). */
  cursorTier: Tier | null;
  layers: Record<LayerName, boolean>;
  /** Where the camera looks (focus in local metres, heading and pitch in degrees, distance in metres), as last rendered. */
  camera: CameraState;
  /** True while the camera is on its way somewhere or a hand is on it (the scene draws lighter then). */
  moving: boolean;
  /** The menu open now (one at a time), or none. */
  menu: MenuName | null;
  /** The drawing under the pointer while nothing is being dragged. */
  hover: Hover | null;
}

export interface AppEvents {
  phase: Phase;
  submissions: readonly Submission[];
  "submission-selected": string | null;
  selection: readonly string[];
  "group-mode": boolean;
  "my-phase": number;
  "map-phase": number | null;
  "show-all": boolean;
  "top-map": TopResult;
  suggestion: Suggestion | null;
  me: Me | null;
  admin: boolean;
  "hotspot-selected": string | null;
  layer: { layer: LayerName; on: boolean };
  "cursor-tier": Tier | null;
  menu: MenuName | null;
  hover: Hover | null;
  status: Status;
}

type Listener<K extends keyof AppEvents> = (value: AppEvents[K]) => void;

export class App {
  readonly state: AppState = {
    phase: "starting", terrainLoaded: false, structuresLoaded: false, streetsLoaded: false,
    vertices: {}, storeKind: "memory", submissions: [], selectedSubmissionId: null, selectedIds: [], groupMode: false, myPhase: 1, mapPhase: null, showAll: false, topMap: null, suggestion: null, me: null, adminOn: false,
    selectedHotspotId: null, cursorTier: null,
    layers: { trees: true, buildings: true, bridges: true, piers: true, features: true },
    camera: { focus: [0, 0, 0], heading: 0, distance: 0, pitch: 0 }, moving: false, menu: null, hover: null,
  };
  // Each set holds the listeners of its event; the map's value type cannot say which, so `on` and `emit` cast.
  private readonly listeners = new Map<keyof AppEvents, Set<Listener<never>>>();

  /** Subscribe; returns the unsubscribe. */
  on<K extends keyof AppEvents>(event: K, listener: Listener<K>): () => void {
    let set = this.listeners.get(event);
    if (!set) { set = new Set(); this.listeners.set(event, set); }
    const held = listener as Listener<never>;
    set.add(held);
    return () => { set.delete(held); };
  }

  private emit<K extends keyof AppEvents>(event: K, value: AppEvents[K]): void {
    // A listener that throws is reported, and the others still hear the event.
    for (const listener of this.listeners.get(event) ?? []) {
      try { (listener as Listener<K>)(value); } catch (e) { if (event === "status") console.error(e); else this.report(e, `while handling "${event}"`); }
    }
  }

  setPhase(phase: Phase): void { this.state.phase = phase; this.emit("phase", phase); }
  setSubmissions(subs: readonly Submission[]): void { this.state.submissions = subs; this.emit("submissions", subs); }
  /** Select these proposals, in this order. `selectedSubmissionId` and `submission-selected` keep their old meaning: the one
   *  id when exactly one is selected, else null, so every listener of today goes on working. A same list says nothing. */
  select(ids: readonly string[]): void {
    const was = this.state.selectedIds;
    const same = was.length === ids.length && was.every((id, i) => id === ids[i]);
    if (same) return;
    this.state.selectedIds = [...ids];
    this.state.selectedSubmissionId = ids.length === 1 ? ids[0]! : null;
    this.emit("selection", this.state.selectedIds);
    this.emit("submission-selected", this.state.selectedSubmissionId);
  }
  /** The single selection of today, as select(id ? [id] : []). An id of a thing that is there ("existing:…") is the one
   *  selection too: it is not a proposal, but the listeners hear it as before. */
  selectSubmission(id: string | null): void { this.select(id ? [id] : []); }
  setGroupMode(on: boolean): void { if (on === this.state.groupMode) return; this.state.groupMode = on; this.emit("group-mode", on); }
  setMyPhase(n: number): void { if (n === this.state.myPhase) return; this.state.myPhase = n; this.emit("my-phase", n); }
  setMapPhase(n: number | null): void { if (n === this.state.mapPhase) return; this.state.mapPhase = n; this.emit("map-phase", n); }
  setShowAll(on: boolean): void { if (on === this.state.showAll) return; this.state.showAll = on; this.emit("show-all", on); }
  setTopMap(r: TopResult): void { if (r === this.state.topMap) return; this.state.topMap = r; this.emit("top-map", r); }
  setSuggestion(s: Suggestion | null): void {
    const was = this.state.suggestion;
    if (s === was || (s && was && s.mineId === was.mineId && s.targetId === was.targetId)) return;
    this.state.suggestion = s && { ...s, expiresAt: Date.now() + SUGGESTION_MS };
    s = this.state.suggestion;
    this.emit("suggestion", s);
  }
  setMe(me: Me | null): void { this.state.me = me; this.emit("me", me); }
  setAdminOn(on: boolean): void { if (on === this.state.adminOn) return; this.state.adminOn = on; this.emit("admin", on); }
  selectHotspot(id: string | null): void { this.state.selectedHotspotId = id; this.emit("hotspot-selected", id); }
  setLayer(layer: LayerName, on: boolean): void {
    this.state.layers[layer] = on;
    this.emit("layer", { layer, on });
  }
  setCursorTier(tier: Tier | null): void {
    if (tier === this.state.cursorTier) return;
    this.state.cursorTier = tier;
    this.emit("cursor-tier", tier);
  }

  /** Open a menu, closing whichever was open (null closes it). */
  setMenu(menu: MenuName | null): void {
    if (menu === this.state.menu) return;
    this.state.menu = menu;
    this.emit("menu", menu);
  }
  setHover(hover: Hover | null): void {
    const was = this.state.hover;
    if (!hover && !was) return;
    if (hover && was && hover.id === was.id && hover.clientX === was.clientX && hover.clientY === was.clientY) return;
    this.state.hover = hover;
    this.emit("hover", hover);
  }

  /** Show a line in the chrome's status line (busy and info clear with `clear`). */
  status(text: string, level: Status["level"] = "info", action?: Status["action"]): void { this.emit("status", action ? { level, text, action } : { level, text }); }
  clearStatus(): void { this.emit("status", { level: "info", text: "" }); }

  /** Every caught error ends here: the console, the state (for the checks) and the status line. */
  report(error: unknown, context: string): void {
    const message = error instanceof Error ? error.message : String(error);
    const text = `${context}: ${message}`;
    console.error(text, error);
    this.state.error = text;
    this.emit("status", { level: "error", text });
  }
}

/** Open at the latest phase without pinning a new visitor behind their later placements. */
export function followInitialLatestPhase(app: App, latest: number): void {
  if (latest <= app.state.myPhase) { app.setMapPhase(null); return; }
  app.setMapPhase(latest);
  const stopMine = app.on("my-phase", (phase) => {
    if (phase < latest) return;
    stopMine(); stopChoice();
    app.setMapPhase(null);
  });
  // Any subsequent phase choice belongs to the visitor, not this opening default.
  const stopChoice = app.on("map-phase", () => { stopMine(); stopChoice(); });
}
