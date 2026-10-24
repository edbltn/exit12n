// The app's one shared object: typed state every step reads, typed events every step
// subscribes to, and a lifecycle (starting → ground → ready, or failed). 05-start-the-app.ts
// creates it and hands it to each step, so steps never call each other's closures: the
// drawing step announces that the submissions changed, the hotspot step listens; the
// hotspot step announces a selection, the describe step listens.
import type { Submission } from "@vote-on-proposals/20-describe-a-submission";
import type { Tier } from "./25-mark-the-region";
import type { CameraState } from "./35-rig-the-camera";

/** starting: nothing shown yet; ground: the terrain is up, the structures still loading; ready: everything; failed: start-up broke. */
export type Phase = "starting" | "ground" | "ready" | "failed";
export type LayerName = "google" | "trees" | "buildings" | "bridges" | "piers" | "features" | "green";
export interface Status { level: "info" | "busy" | "error"; text: string }
/** The one menu open at a time: the place tool's presets, or the layers popover (the rail hides while either is open). */
export type MenuName = "presets" | "layers";
/** The drawing under the pointer, and where the pointer is (the hover card sits beside it). */
export interface Hover { id: string; clientX: number; clientY: number }

export interface AppState {
  phase: Phase;
  terrainLoaded: boolean;
  structuresLoaded: boolean;
  /** The streets' surfaces and markings (step 15's surfaces-ground and surfaces-lines) are laid, or there were none to lay. */
  streetsLoaded: boolean;
  googleLoaded: boolean;
  googleShown: boolean;
  /** The last error any step reported (the checks read it). */
  error?: string;
  /** Terrain mesh vertices per grid (for the checks and the vertex budget). */
  vertices: Record<string, number>;
  /** "api" or "memory": which store keeps the drawings. */
  storeKind: "api" | "memory";
  submissions: readonly Submission[];
  selectedSubmissionId: string | null;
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
    phase: "starting", terrainLoaded: false, structuresLoaded: false, streetsLoaded: false, googleLoaded: false, googleShown: false,
    vertices: {}, storeKind: "memory", submissions: [], selectedSubmissionId: null, selectedHotspotId: null, cursorTier: null,
    layers: { google: false, trees: true, buildings: true, bridges: true, piers: true, features: true, green: true },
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
  selectSubmission(id: string | null): void { this.state.selectedSubmissionId = id; this.emit("submission-selected", id); }
  selectHotspot(id: string | null): void { this.state.selectedHotspotId = id; this.emit("hotspot-selected", id); }
  setLayer(layer: LayerName, on: boolean): void {
    this.state.layers[layer] = on;
    if (layer === "google") this.state.googleShown = on;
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
  status(text: string, level: Status["level"] = "info"): void { this.emit("status", { level, text }); }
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
