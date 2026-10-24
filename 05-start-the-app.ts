// The Vite entry (index.html points here). It creates the App (typed state and events,
// 20-show-the-ground/05-keep-the-app-state.ts), hands it to each step in story order, and
// keeps a small typed debug handle on `window.exit12n` for the headless checks. Every
// step lives in its numbered folder.
import type { Scene } from "three";
import { showTheGround, type FrameStats } from "@show-the-ground/00-show-the-ground";
import { App, type AppState } from "@show-the-ground/05-keep-the-app-state";
import type { GroundGrid, GroundGrids } from "@show-the-ground/20-load-the-ground";
import type { Region } from "@show-the-ground/25-mark-the-region";
import type { CameraRig } from "@show-the-ground/35-rig-the-camera";
import type { StructureStats, Structures } from "@show-the-ground/55-raise-the-structures";
import { drawProposals, type DrawTools } from "@draw-proposals/00-draw-proposals";
import { MemoryStore, type SubmissionStore } from "@vote-on-proposals/20-describe-a-submission";
import { ApiStore } from "@vote-on-proposals/40-store-through-the-api";
import { identifyTheVoter } from "@vote-on-proposals/30-identify-the-voter";
import { showHotspots, type HotspotView } from "@show-hotspots/00-show-hotspots";
import { describeHotspots, type Describer } from "@describe-hotspots/00-describe-hotspots";

/** What the headless checks in check-it-works/ read and drive; filled in as the steps come up. */
export interface DebugHandle {
  state: AppState;
  grid?: GroundGrid;
  grids?: GroundGrids;
  region?: Region;
  sampleHeight?(lat: number, lon: number): Promise<number>;
  /** What the last frame cost (frame time, renderer.info's calls and triangles, terrain vertices in view). */
  frameStats?: FrameStats;
  /** Draw a frame (the scene renders on demand; a probe calls this to keep it drawing). */
  requestRender?(): void;
  /** The scene, for probes that look at what stands in it (the ghosts, the trees). */
  scene?: Scene;
  /** The camera rig, for probes and shots that frame a spot (`rig.goTo({ x, y, headingDeg, distance }, false)`). */
  rig?: CameraRig;
  /** Where a local point on the visible surface is on screen (client pixels), for probes that drive the pointer. */
  screenOf?(x: number, y: number): { x: number; y: number };
  tools?: DrawTools;
  hotspots?: HotspotView;
  describer?: Describer;
  structures?: Structures;
  /** Rebuild the structures after step 15 rescans (it disposes the old meshes). */
  reloadStructures?(): Promise<StructureStats>;
}

declare global {
  interface Window { exit12n?: DebugHandle }
}

/** The API keeps submissions and votes; without it (e.g. `npm run dev` alone) drawings live in memory. */
async function openTheStore(app: App): Promise<{ store: SubmissionStore; authorId: string; voterId: string }> {
  const voter = identifyTheVoter();
  if (!voter.remembered) app.status("This browser cannot keep a voter id (storage is off): after a reload your drawings are no longer yours to edit", "error");
  const api = new ApiStore(voter.id);
  try {
    const { authorId, countingId } = await api.me();
    app.state.storeKind = "api";
    return { store: api, authorId, voterId: countingId };
  } catch (e) {
    app.status(`Votes API not reachable (${e instanceof Error ? e.message : String(e)}): drawings stay in this browser`, "error");
    return { store: new MemoryStore(), authorId: voter.id, voterId: voter.id };
  }
}

async function main(app: App, debug: DebugHandle) {
  const el = (id: string) => { const e = document.getElementById(id); if (!e) throw new Error(`index.html has no #${id}`); return e; };
  const ground = await showTheGround(app, el("scene"), el("chrome"), el("rail"));
  Object.assign(debug, { grid: ground.grid, grids: ground.grids, region: ground.region, sampleHeight: ground.sampleHeight, frameStats: ground.frameStats, requestRender: ground.requestRender, screenOf: ground.screenOf, scene: ground.scene, rig: ground.rig });
  const { store, authorId, voterId } = await openTheStore(app);
  // The rail shows one card at a time: the selection's (step 30), else the hotspots (step 55).
  const tools = await drawProposals(app, ground, { store, authorId, voterId, pollMs: app.state.storeKind === "api" ? 3000 : 0 });
  const hotspots = showHotspots(app, ground);
  app.setSubmissions(tools.submissions());
  const describer = describeHotspots(app, hotspots, { placeName: "Exit 12N, W 125th St & Riverside Dr", openWindow: !new URLSearchParams(location.search).has("nowindow") });
  Object.assign(debug, { tools, hotspots, describer });
  // The structures come once the ground has shown, so the first paint neither waits for them nor shares the line with them.
  if (!app.state.terrainLoaded) {
    const phase = await new Promise<string>((resolve) => { const off = app.on("phase", (p) => { if (p === "ground" || p === "failed") { off(); resolve(p); } }); });
    if (phase === "failed") return; // the ground's failure is already in the status line
  }
  const structures = await ground.raiseStructures();
  Object.assign(debug, { structures, reloadStructures: async () => { await structures.reload(); return structures.stats; } });
  app.setPhase("ready");
}

const app = new App();
const debug: DebugHandle = { state: app.state };
window.exit12n = debug;
main(app, debug).catch((err: unknown) => {
  app.setPhase("failed");
  app.report(err, "Failed to start");
});
