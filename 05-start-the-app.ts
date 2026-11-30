// The Vite entry (index.html points here). It creates the App (typed state and events,
// 20-show-the-ground/05-keep-the-app-state.ts), hands it to each step in story order, and
// keeps a small typed debug handle on `window.exit12n` for the headless checks. Every
// step lives in its numbered folder.
import { showPublicExamples } from "@show-the-ground/86-show-public-examples";
import "./20-show-the-ground/86-show-public-examples.css";
import type { Scene } from "three";
import { AREA, AREA_KEY, FEATURES } from "@show-the-ground/12-know-the-area";
import { startTheDownloads } from "@show-the-ground/17-start-the-downloads";
import { showTheGround, type FrameStats, type PerformanceSnapshot } from "@show-the-ground/00-show-the-ground";
import { App, type AppState } from "@show-the-ground/05-keep-the-app-state";
import type { GroundGrid, GroundGrids } from "@show-the-ground/20-load-the-ground";
import type { Region } from "@show-the-ground/25-mark-the-region";
import type { CameraRig } from "@show-the-ground/35-rig-the-camera";
import type { StructureStats, Structures } from "@show-the-ground/55-raise-the-structures";
import { drawProposals, type DrawTools } from "@draw-proposals/00-draw-proposals";
import { MemoryStore, type SubmissionStore } from "@vote-on-proposals/20-describe-a-submission";
import { API_BASE, ApiStore, SESSION_ENDED, untilItAnswers } from "@vote-on-proposals/40-store-through-the-api";
import { identifyTheVoter } from "@vote-on-proposals/30-identify-the-voter";
import { NamedStore, People, keptName, takeTheSignIn } from "@vote-on-proposals/35-name-the-voter";
import { askYourName, asksYourName, type NamePlate } from "@show-the-ground/80-ask-your-name";
import { welcomeStorage, welcomeTheFirstVisit, welcomesThisSite, type Welcome } from "@show-the-ground/83-welcome-the-first-visit";
import { showTheScale } from "@show-the-ground/72-show-the-scale";
import { showWhereTheCameraIs } from "@show-the-ground/73-show-where-the-camera-is";
import { askWhereYouAre, standWhereYouStand } from "@show-the-ground/39-find-where-you-stand";
import { nothingInProgress, takeNewBuilds, takeTheResume, type NewBuilds } from "@show-the-ground/16-take-a-new-build";
import { theSession } from "@show-the-ground/06-keep-the-session";
import { BOOT, startOnce, wearItsOwnStyle, type Starts } from "@show-the-ground/13-know-the-build";
import { showTheProposals, type ProposalView } from "@show-the-proposals/00-show-the-proposals";
import { sharePresence, type LiveStats } from "@draw-proposals/70-share-the-presence";
import { visitTheProposals, type Visits } from "@draw-proposals/86-visit-the-proposals";
import { voteOnEverything, type VoteMode } from "@draw-proposals/87-vote-on-everything";
import { SurfaceRouter } from "@draw-proposals/30-request-a-route";
import { photosInFlight } from "@draw-proposals/88-attach-a-photo";
import { speakToTheMapHere } from "@speak-to-the-map/00-speak-to-the-map";
import type { Voice } from "@speak-to-the-map/40-show-the-microphone";

/** What the headless checks in check-it-works/ read and drive; filled in as the steps come up. */
export interface DebugHandle {
  state: AppState;
  /** The app, for probes that say a line in the notices under the bar (`app.status(text)`, `app.clearStatus()`; check 93). */
  app?: App;
  grid?: GroundGrid;
  grids?: GroundGrids;
  region?: Region;
  sampleHeight?(lat: number, lon: number): Promise<number>;
  /** What the last frame cost (frame time, renderer.info's calls and triangles, terrain vertices in view). */
  frameStats?: FrameStats;
  /** Draw a frame (the scene renders on demand; a probe calls this to keep it drawing). */
  requestRender?(): void;
  performanceSnapshot?(): PerformanceSnapshot;
  /** The scene, for probes that look at what stands in it (the ghosts, the trees). */
  scene?: Scene;
  /** Route one short leg in a routing worker of its own and say how many points came back: for the check that a
   *  published build's workers start (check-it-works/79). */
  tryARoute?(): Promise<number>;
  /** The watch for a newer build (20-show-the-ground/16-take-a-new-build.ts); absent when run from source. */
  builds?: NewBuilds;
  /** The camera rig, for probes and shots that frame a spot (`rig.goTo({ x, y, headingDeg, distance }, false)`). */
  rig?: CameraRig;
  /** Where a local point on the visible surface is on screen (client pixels), for probes that drive the pointer. */
  screenOf?(x: number, y: number): { x: number; y: number };
  tools?: DrawTools;
  /** Everyone's names, this browser's own (`people.myName`), and the plate that asks for it. */
  people?: People;
  namePlate?: NamePlate;
  /** The first visit's welcome (20/83), absent where the site does not welcome or `?tip=0`. */
  welcome?: Welcome;
  views?: ProposalView;
  /** The live channel's counters (step 30/70): connected, ghosts, sent, received. */
  live?: LiveStats;
  /** The proposals' visits (30/86): the address bar, the top proposals, the flights. */
  visits?: Visits;
  /** Vote mode (30/87): the map at the final turn, votes only; absent where the area has no top map. */
  voteMode?: VoteMode;
  /** The microphone (step 65), absent without speech recognition; `voice.hear(text)` acts on a line as if heard. */
  voice?: Voice;
  structures?: Structures;
  /** Rebuild the structures after step 15 rescans (it disposes the old meshes). */
  reloadStructures?(): Promise<StructureStats>;
}

declare global {
  interface Window {
    exit12n?: DebugHandle;
    /** Query-gated data for check 78; absent without `?perf=1`. */
    __x12perf?: { snapshot(): PerformanceSnapshot; requestRender(): void; frameStats: FrameStats };
  }
}

/** The API's word on who this browser is: the author id (a hash of the voter id) and the id its votes count under. */
interface ApiIds { authorId: string; countingId: string }
/** The store opened at start, and, when the API did not answer, its ids once it does (the store is swapped then). */
interface Opened { store: SubmissionStore; authorId: string; voterId: string; people: People; api: ApiStore; later: Promise<ApiIds> | null }

/** Said once everything has loaded, so the loading lines that follow do not hide it (as 80-ask-your-name does). */
function sayWhenReady(app: App, text: string, level: "info" | "error"): void {
  if (app.state.phase === "ready") { app.status(text, level); return; }
  const off = app.on("phase", (p) => { if (p === "ready") { off(); app.status(text, level); } });
}

/** The API keeps submissions and votes. When it does not answer at start (a cold start, a captive portal, `npm run
 *  dev` alone) the drawings go to a memory store meanwhile, a buffer, not a mode: the API is asked again with backoff
 *  (and when the browser comes back online), and `later` resolves when it answers, for the swap. */
async function openTheStore(app: App): Promise<Opened> {
  // a sign-in's callback lands here as #signed-in=<code>: redeemed (and a promoted browser's id rotated) before anyone
  // is asked who this is, so the drawing tools get the account from their first line
  const signIn = await takeTheSignIn(API_BASE, location, history).catch((e: unknown) => { console.warn("Taking the sign-in", e); return "failed" as const; });
  if (signIn === "signed-in") sayWhenReady(app, "Signed in", "info");
  else if (signIn === "failed") sayWhenReady(app, "The sign-in did not finish: you are still signed out", "error");
  const voter = identifyTheVoter();
  if (!voter.remembered) app.status("This browser cannot keep a voter id (storage is off): after a reload your drawings are no longer yours to edit", "error");
  const api = new ApiStore(voter.id);
  try {
    const { authorId, countingId } = await api.me();
    app.state.storeKind = "api";
    const people = new People(voter.id, authorId, true);
    return { store: new NamedStore(api, people), authorId, voterId: countingId, people, api, later: null };
  } catch (e) {
    console.warn("The votes API did not answer", e);
    sayWhenReady(app, "Can't reach the server. Your drawings are kept in this browser and will be sent when it's back.", "error");
    const people = new People(voter.id, voter.id, false);
    const later = untilItAnswers(() => api.me(), { onWake: (wake) => window.addEventListener("online", wake) });
    return { store: new NamedStore(new MemoryStore(voter.id), people), authorId: voter.id, voterId: voter.id, people, api, later };
  }
}

const CONNECTING = "Connecting to the votes API…";

/** The camera's pose, written down as it settles (and once more as the page goes), for the next load of this tab (20/06):
 *  a moving camera is written at most every 400 ms, and only when it moved. */
function keepTheCamera(ground: Awaited<ReturnType<typeof showTheGround>>, session: ReturnType<typeof theSession>): void {
  let was = "", timer: ReturnType<typeof setTimeout> | null = null;
  const write = (): void => {
    timer = null;
    const p = ground.rig.pose;
    const now = `${p.x.toFixed(2)}/${p.y.toFixed(2)}/${p.headingDeg.toFixed(1)}/${p.distance.toFixed(1)}`;
    if (now === was) return;
    was = now;
    session.keep({ camera: { x: p.x, y: p.y, headingDeg: p.headingDeg, distance: p.distance } });
  };
  ground.onFrame(() => { timer ??= setTimeout(write, 400); });
  window.addEventListener("pagehide", write);
}

async function main(app: App, debug: DebugHandle) {
  if (AREA) { document.title = AREA.name; document.body.dataset.area = AREA.key; const logo = document.querySelector("#toolbar .logo b"); if (logo) logo.textContent = AREA.shortName ?? AREA.name; } // an area's page says where it is, and takes the larger controls (12-know-the-area)
  const el = (id: string) => { const e = document.getElementById(id); if (!e) throw new Error(`index.html has no #${id}`); return e; };
  // The store and the name plate come up while the ground loads behind them; a slow API is said after 1.5 s. The map does
  // not wait for the API (20/46: it scales to zero, and its first answer after a quiet spell takes seconds): it shows when
  // its own parts are in, and the proposals, the tools, Add and the microphone join when the API has answered (who this
  // is, the sign-in session, the proposals: three answers, one after another). Until they are in (`joined`, below) the
  // line goes on saying so, also after the ground has cleared the line to show the map.
  let shown = "", connecting: "quiet" | "slow" | "over" = "quiet";
  app.on("status", (s) => {
    shown = s.text;
    if (connecting === "slow" && !s.text && app.state.terrainLoaded) queueMicrotask(() => { if (connecting === "slow" && !shown) app.status(CONNECTING, "busy"); });
  });
  window.addEventListener(SESSION_ENDED, () => location.reload()); // the API refused this page's session (40): reload signed out
  startTheDownloads(); // everything the first look needs, at once, before any step asks (20/17)
  const opened = openTheStore(app);
  const slow = setTimeout(() => { connecting = "slow"; app.status(CONNECTING, "busy"); }, 1500);
  const joined = () => { clearTimeout(slow); connecting = "over"; if (shown === CONNECTING) app.clearStatus(); };
  app.on("phase", (p) => { if (p === "failed") joined(); }); // a start that failed says so itself: the line about the API must not come up over it
  const named = opened.then(({ people }) => askYourName(app, people, { asks: asksYourName(AREA), key: AREA_KEY })).then((namePlate) => { debug.namePlate = namePlate; },
    (e: unknown) => app.report(e, "Asking your name"));
  // the browser's question about the visitor's position goes up now, while the ground loads (39)
  const whereYouAre = askWhereYouAre();
  let locationOn: boolean | null = null; // whether the browser gave a position (for the voice log: whether, never where)
  void whereYouAre.then((r) => { locationOn = "fix" in r; });
  const ground = await showTheGround(app, el("scene"), el("chrome"), el("rail"));
  // a page reloaded for a new build (16) opens where it was: the camera now, the open proposal once the drawings are up
  let resume: ReturnType<typeof takeTheResume> = null;
  try { resume = takeTheResume(window.sessionStorage); } catch { /* storage off */ }
  // a reload for any reason (Vite's on a file change, a build taken, the visitor's own) opens where the camera was (20/06)
  const session = theSession();
  const wasAt = resume ?? session.kept.camera;
  if (wasAt) ground.rig.goTo({ x: wasAt.x, y: wasAt.y, headingDeg: wasAt.headingDeg, distance: wasAt.distance }, false);
  keepTheCamera(ground, session);
  // The person on the map is the camera's (Eric, 2026-11-20), where the area has the one bar (Exit 12N): a white figure
  // on the ground under the camera (20/73), so the corner's scale is the bar alone and where the phone is is a pin.
  const cameraFigure = FEATURES.oneBar;
  standWhereYouStand(app, ground, whereYouAre, AREA?.shortName ?? AREA?.name ?? "Exit 12N", cameraFigure ? "pin" : "person"); // the locate button, and the opening view (39)
  showTheScale(ground, { figure: !cameraFigure }); // the scale bar, and the standing figure beside it where no person stands on the map (20/72)
  if (cameraFigure) showWhereTheCameraIs(ground);
  Object.assign(debug, { grid: ground.grid, grids: ground.grids, region: ground.region, sampleHeight: ground.sampleHeight, frameStats: ground.frameStats, requestRender: ground.requestRender, performanceSnapshot: ground.performanceSnapshot, screenOf: ground.screenOf, scene: ground.scene, rig: ground.rig });
  if (new URLSearchParams(location.search).get("perf") === "1") window.__x12perf = { snapshot: ground.performanceSnapshot, requestRender: ground.requestRender, frameStats: ground.frameStats };
  const { store, authorId, voterId, people, api, later } = await opened;
  debug.people = people;
  await named;
  const tools = await drawProposals(app, ground, { store, authorId, voterId, pollMs: app.state.storeKind === "api" ? 3000 : 0, session });
  const views = showTheProposals(app, ground, { eligibleRows: FEATURES.topMap ? () => tools.eligibleRows() : undefined, me: { authorId, voterId }, selectDrawing: (id) => tools.select(id), hidden: tools.viewerHidden, hiddenOfMine: () => tools.hiddenOfMine(), showAgain: (id) => tools.showAgain(id),
    remember: (label, undo, redo) => tools.remember(label, undo, redo), fileKey: AREA_KEY });
  views.onLooks(() => tools.setOpacity((s) => views.opacityOf(s)));
  tools.setOthersHere(() => []); // the card's "Here too" rows: the proposals stacked or overlapping at its spot, no cluster mates
  // the address bar's proposal (`?p=`), Back and Forward, the top proposals and the flights (mobile-minimal, 11/10)
  debug.visits = visitTheProposals(app, ground, tools, { structures: () => debug.structures ?? null, voterId });
  tools.setFlight(debug.visits.flyTo); // undo and the suggestion fly through the visits, framing inside what the panel leaves (contract 9)
  // Vote mode: the hamburger's row, What shows' "Top proposals only" and the address's `?mode=vote` (30/87)
  debug.voteMode = voteOnEverything(app, ground, { mode: () => tools.mode(), setMode: (m) => tools.setMode(m), submissions: () => tools.submissions() }, FEATURES);
  showPublicExamples(app, AREA?.publicPlan ?? null, tools);
  tools.restoreWay(session.kept.way); // grab or pointer, and the armed Add type, as they were (20/06); from here the way is written down again
  // Others' placements as ghosts, the placement effect, and event-driven refreshes (step 30/70); only with the API.
  const goLive = () => {
    const live = sharePresence(app, ground, tools, { name: () => people.myName });
    Object.assign(debug, { live: live.stats });
  };
  if (app.state.storeKind === "api") goLive();
  // The API answers after all: the drawings made meanwhile go to it as this person's own (and a name they chose), the
  // poll and the live channel start, and the standing notice (step 30/60) clears itself.
  else later?.then(async (ids) => {
    people.connect(ids.authorId);
    if (keptName()) people.setMine(people.myName).catch((e: unknown) => console.warn("Keeping your name on the server", e));
    app.state.storeKind = "api";
    await tools.setStore({ store: new NamedStore(api, people), authorId: ids.authorId, voterId: ids.countingId });
    tools.setPollMs(3000);
    goLive();
    app.status(tools.unsaved().length ? `The votes API answers: ${tools.unsaved().length} drawing(s) still to save` : "The votes API answers: your drawings are saved", "info");
  }).catch((e: unknown) => app.report(e, "Connecting to the votes API"));
  app.setSubmissions(tools.submissions());
  Object.assign(debug, { tools, views });
  debug.voice = speakToTheMapHere(app, ground, tools, debug.visits, () => locationOn) ?? undefined; // the microphone (step 65)
  joined(); // the controls are in: the line about the API goes
  // a first visit is told what a tap does, now that a tap does it (Add opens at the point; 20/83)
  debug.welcome = welcomeTheFirstVisit(app, { key: AREA_KEY, storage: welcomeStorage(), suppressed: new URLSearchParams(location.search).get("tip") === "0", welcomes: welcomesThisSite(AREA) }) ?? undefined;
  debug.tryARoute = async () => {
    const [x, y] = ground.rig.state().focus;
    const leg = await new SurfaceRouter(ground.grids.list.slice(0, 2)).route(ground.grid.local.toLatLon(x, y), ground.grid.local.toLatLon(x + 25, y + 25));
    return leg.points.length;
  };
  if (resume?.selected && tools.submissions().some((s) => s.id === resume!.selected)) tools.select(resume.selected);
  // the build this page runs, small in the More menu, and a newer one taken when nothing is in progress (16)
  debug.builds = takeNewBuilds({
    say: (line) => sayWhenReady(app, line, "info"),
    // nothing in the visitor's hands and nothing on its way (16's `nothingInProgress`): the voice idle, no tool armed, no shape
    // being drawn, moved, reshaped or dragged, no save or photo still going to the API or failed and waiting to go again, the
    // camera still, and no suggestion waiting for a decision (the nearby proposal's offer)
    atRest: () => nothingInProgress({ voice: debug.voice?.view().state ?? "idle", mode: tools.mode(), drawing: tools.busy(), dragging: tools.dragging(), writes: tools.writesInFlight(),
      unsaved: tools.unsaved().length, photos: photosInFlight(), moving: app.state.moving, asking: app.state.suggestion !== null }),
    camera: () => { const c = ground.rig.state(); return { x: c.focus[0], y: c.focus[1], headingDeg: c.heading, distance: c.distance }; },
    selected: () => tools.selected()?.id ?? null,
  }) ?? undefined;
  // The structures come once the ground has shown, so the first paint neither waits for them nor shares the line with
  // them (the ground sets terrainLoaded before it announces "ground", so the wait cannot miss it; a ground that failed
  // to start is already in the status line).
  if (!app.state.terrainLoaded) {
    if (app.state.phase === "failed") return;
    await new Promise<void>((resolve) => { const off = app.on("phase", (p) => { if (p === "ground") { off(); resolve(); } }); });
  }
  const structures = await ground.raiseStructures();
  Object.assign(debug, { structures, reloadStructures: async () => { await structures.reload(); return structures.stats; } });
  app.setPhase("ready");
}

// The app starts once. The loader (03-load-the-build.ts) may have put a second build's script in the page when the first
// was slow to come, and a script once in the page runs whenever its bytes arrive: one copy is the app (13-know-the-build
// says which), and it settles the page's stylesheet to its own build's.
const started = startOnce(window as unknown as Starts, () => {
  wearItsOwnStyle(BOOT);
  const app = new App();
  const debug: DebugHandle = { state: app.state, app };
  window.exit12n = debug;
  main(app, debug).catch((err: unknown) => {
    app.setPhase("failed");
    app.report(err, "Failed to start");
  });
});
if (!started) console.warn("exit12n: another copy of the app was loaded; this one did not start now");
