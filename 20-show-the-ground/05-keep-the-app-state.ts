// The app's one shared object: typed state every step reads, typed events every step
// subscribes to, and a lifecycle (starting → ground → ready, or failed). 05-start-the-app.ts
// creates it and hands it to each step, so steps never call each other's closures: the
// drawing step announces that the submissions changed, and step 55 listens.
import type { Me, Submission } from "@vote-on-proposals/20-describe-a-submission";
import type { TopResult } from "@choose-the-top-map/00-choose-the-top-map";
import { FINAL } from "@vote-on-proposals/16-show-only-the-top";
import type { Tier } from "./25-mark-the-region";
import type { CameraState } from "./35-rig-the-camera";

/** starting: nothing shown yet; ground: the terrain is up, the structures still loading; ready: everything; failed: start-up broke. */
export type Phase = "starting" | "ground" | "ready" | "failed";
export type LayerName = "trees" | "buildings" | "bridges" | "piers" | "features";
/** A line of the status line; `action`: one button after its words (Undo after an admin's delete), which the line runs
 *  and then clears itself; with an `icon` (an inline svg) the button is that icon, named by its label. */
export interface Status { level: "info" | "busy" | "error"; text: string; action?: { label: string; run(): void; icon?: string } }
/** The one menu open at a time: the place tool's presets, the What shows menu (`eye`), the More window (`layers`, its old name), the About plate, or
 *  the top proposals' list (the rail hides while any is open on a phone). */
export type MenuName = "presets" | "layers" | "about" | "top" | "eye";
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
  /** "Show all": the map shows every proposal the turn lets the visitor see (an admin: every one), instead of the top
   *  map. What shows' "Top proposals only" switch is this, turned round (30/87). */
  showAll: boolean;
  /** Vote mode: the map shows the final turn (every proposal, every vote counted) and nothing new is made (30/87). */
  voteMode: boolean;
  /** The last top map computed (null until the first). */
  topMap: TopResult | null;
  /** The suggestion on screen, or none. */
  suggestion: Suggestion | null;
  /** The API's last answer about me (`/api/me`: my phase, what I placed and voted for, whether I am an admin), or null
   *  before it has answered. */
  me: Me | null;
  /** Admin mode is on: only ever true for an admin (30-draw-proposals/85-clear-up-as-admin.ts keeps it, per browser). */
  adminOn: boolean;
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
  "vote-mode": boolean;
  "top-map": TopResult;
  suggestion: Suggestion | null;
  me: Me | null;
  admin: boolean;
  layer: { layer: LayerName; on: boolean };
  "cursor-tier": Tier | null;
  menu: MenuName | null;
  hover: Hover | null;
  status: Status;
}


/** A request that never got an answer: the browser's own wording differs (Chrome "Failed to fetch", Safari "Load failed",
 *  Firefox "NetworkError…"), and the store's own timeout says "no answer in 8 s". */
export function isNetworkFailure(e: unknown): boolean {
  return e instanceof Error && (e.name === "NoAnswerError" || /failed to fetch|load failed|networkerror|network request failed|no answer in/i.test(e.message));
}
/** Whether an error is the server's own answer: an error status (40-store-through-the-api's HttpError, known by its name:
 *  this module is below it) or a reply that does not match its schema. */
export function isServersError(e: unknown): boolean {
  return e instanceof Error && (e.name === "HttpError" || / does not match its schema: /.test(e.message));
}
/** When the next try is, after this many failed tries in a row: 3 s, 3 s, 6 s, 12 s, then every 15 s. */
export function retryDelayMs(failures: number): number { return Math.min(15_000, 3_000 * 2 ** Math.max(0, failures - 1)); }
/** Work nobody asked for: a failed attempt says nothing, however long the server stays away (Eric, 11/21: nothing about
 *  being offline unless something he did could not be sent), and neither does the server's own error to it (11/22). */
const BACKGROUND = new Set(["Refreshing the proposals", "Connecting to the votes API", "The live channel", "Photos", "What is there", "Choosing the top map", "Asking your name", "The tree models"]);
/** What a visitor just did, said in words about it: what happens next. */
const KEPT = "Your proposal is kept on this device and will be saved when the server is back.";
const AGAIN = "That didn't go through. Please try again.";
const ACTION_WORDS: Record<string, string> = {
  "Saving the proposal": KEPT, "Drawing the path": KEPT, "Saving the line": KEPT, "Moving the shape": KEPT, "Resizing the shape": KEPT,
  "Turning the shape": KEPT, "Shaping the shape": KEPT, "Reshaping the line": KEPT, "Copying the proposal": KEPT,
  "Voting together": "Your vote didn't go through. Please try again.", "Voting on a nearby proposal": "Your vote didn't go through. Please try again.",
  "Taking your + back": "Your + was not taken back. Please try again.",
  "Saving your name": "Your name was not saved. Please try again.",
  "Signing in": "Couldn't sign you in. Please try again.", "Signing out": "Couldn't sign you out. Please try again.", "Logging out": "Couldn't sign you out. Please try again.",
  "Deleting the proposal": "The proposal was not deleted. Please try again.",
  "Undoing": "The undo did not go through. Please try again.", "Redoing": "The redo did not go through. Please try again.",
};

type Listener<K extends keyof AppEvents> = (value: AppEvents[K]) => void;

export class App {
  readonly state: AppState = {
    phase: "starting", terrainLoaded: false, structuresLoaded: false, streetsLoaded: false,
    vertices: {}, storeKind: "memory", submissions: [], selectedSubmissionId: null, selectedIds: [], groupMode: false, myPhase: 0, mapPhase: null, showAll: false, voteMode: false, topMap: null, suggestion: null, me: null, adminOn: false,
    cursorTier: null,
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
    if (event === "status") this.lastLine = (value as Status).text;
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
  /** Every proposal, or the top map only; the final map (40/16) is always the top map. */
  setShowAll(asked: boolean): void { const on = asked && !FINAL; if (on === this.state.showAll) return; this.state.showAll = on; this.emit("show-all", on); }
  setVoteMode(on: boolean): void { if (on === this.state.voteMode) return; this.state.voteMode = on; this.emit("vote-mode", on); }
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
  /** A layer on or off. The buildings carry the bridges: their decks, their piers and the site's outlines follow the
   *  Buildings switch (Eric, 2026-11-21: "include bridges as buildings"), whoever turns it (the eye, the voice, a URL). */
  setLayer(layer: LayerName, on: boolean): void {
    this.state.layers[layer] = on;
    this.emit("layer", { layer, on });
    if (layer === "buildings") for (const carried of ["bridges", "piers", "features"] as const) this.setLayer(carried, on);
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

  private lastLine = "";
  /** The line the network's trouble put up for something the visitor did, so recovery clears that and no other. */
  private netLine: string | null = null;

  /** The server answered: the line about what could not be sent, if it is still the one shown, goes. */
  requestAnswered(): void {
    const line = this.netLine; this.netLine = null;
    if (line && this.lastLine === line) this.clearStatus();
  }

  /** Every caught error ends here: the console, the state (for the checks) and the status line. A request that got no
   *  answer never shows the browser's words: work nobody asked for says nothing, and what the visitor just did
   *  is said in words about it. */
  report(error: unknown, context: string): void {
    if (isNetworkFailure(error)) {
      console.warn(`${context}: ${(error as Error).message}`);
      if (BACKGROUND.has(context)) return;
      const text = ACTION_WORDS[context] ?? AGAIN;
      this.state.error = `${context}: ${(error as Error).message}`;
      this.netLine = text;
      this.emit("status", { level: "error", text });
      return;
    }
    const message = error instanceof Error ? error.message : String(error);
    const text = `${context}: ${message}`;
    // The server's own error to work nobody asked for is not shown either (Eric, 11/22: "on coupe l'affichage des
    // erreurs"): there is nothing the visitor can do about it, and the work is tried again. The console and the state keep it.
    if (BACKGROUND.has(context) && isServersError(error)) { console.warn(text); this.state.error = text; return; }
    console.error(text, error);
    this.state.error = text;
    this.emit("status", { level: "error", text });
  }
}
