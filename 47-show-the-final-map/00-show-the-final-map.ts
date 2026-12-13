// The page at https://exit12n.org/final/ (Eric, 11/21): the map once every vote is counted, and nothing to place. The
// ground, its structures and streets come up as on the editor (20); on it stand only the proposals of the final map
// (10: the top map at the last phase, its ties searched), drawn by step 30's painter and objects. A tap on one opens
// its card (20): For and Against, sent by the votes API's vote route under this browser's voter id (the editor's own, so
// a vote here is the same vote there); the map then chooses again. No Add, no drawing tool, no handles, no undo, no
// microphone, no shortcut, no address that makes or changes a proposal: the store behind the drawings takes votes only.
//
// The requests it makes: the page's own files and the data beside it (same folder), and three API routes production
// has had all along: GET /me (the counting id, to show my vote), GET /submissions (at start and every 5 s while the tab
// is shown) and POST /submissions/{id}/vote. Nothing else (no joints, phases, people, session, presence or photos).
import { Vector3 } from "three";
import { showTheGround, type Pick as GroundPick } from "@show-the-ground/00-show-the-ground";
import type { App } from "@show-the-ground/05-keep-the-app-state";
import { showTheScale } from "@show-the-ground/72-show-the-scale";
import { showWhereTheCameraIs } from "@show-the-ground/73-show-where-the-camera-is";
import { RIG } from "@show-the-ground/35-rig-the-camera";
import { DrawingTool, distanceTo } from "@draw-proposals/40-keep-the-drawing-state";
import { DrawingPainter, metresPerPixel } from "@draw-proposals/50-paint-the-drawings";
import { DrawingObjects } from "@draw-proposals/55-raise-the-objects";
import { Pins } from "@draw-proposals/57-pin-the-small-things";
import { PresetPictures } from "@draw-proposals/58-picture-the-presets";
import { ChangeObjects, loadWhatIsThere } from "@draw-proposals/65-pick-what-is-there";
import { loadParkThings } from "@draw-proposals/66-find-the-park-things";
import { identifyTheVoter } from "@vote-on-proposals/30-identify-the-voter";
import { API_BASE, retrying } from "@vote-on-proposals/40-store-through-the-api";
import { FinalApi } from "./15-ask-the-votes-api";
import { hasSupport, type Submission, type SubmissionStore } from "@vote-on-proposals/20-describe-a-submission";
import { OverlapTable, type TopResult } from "@choose-the-top-map/00-choose-the-top-map";
import { collisionsAmongSubmissions } from "@choose-the-top-map/40-find-the-collisions";
import { chooseTheFinalMap, finalMapOf, type FinalMap } from "./10-choose-the-final-map";
import { FinalChooser } from "./12-keep-the-map-chosen";
import { FinalCard } from "./20-open-a-proposal";
import "./90-style-the-final-map.css";

/** How often the page reads the proposals again while it is shown (ms): others' votes come in. */
export const POLL_MS = 5000;
/** The author id the tool is given: nobody's, so nothing on the map is "mine" to shape and every proposal is drawn by
 *  the final map's choice alone (the editor always shows my own). */
export const NOBODY = "final-map-nobody";
const REFUSED = "The final map takes votes only";

/** A store that reads the proposals and casts votes, and refuses everything else: the last line under "no placing". */
export function voteOnly(api: Pick<SubmissionStore, "list" | "vote">): SubmissionStore {
  const no = () => Promise.reject(new Error(REFUSED));
  return {
    list: () => api.list(), vote: (id, voterId, dir) => api.vote(id, voterId, dir),
    joints: () => Promise.resolve([]), saveJoint: no, voteJoint: no, instead: no, undoInstead: no, me: no,
    add: no, update: no, remove: no, adminDelete: no, adminRestore: no,
  };
}

export interface FinalDebug {
  map(): FinalMap | null;
  top(): TopResult | null;
  open(id: string): boolean;
  openId(): string | null;
  /** Where a proposal's middle is on screen now (client px), for a check's tap; null when it is not on the map. */
  screenOfProposal(id: string): { x: number; y: number } | null;
  /** The pairs among what the page draws now that collide by the top map's own rule (45/40): none on a sound map. */
  collisions(): { a: string; b: string; share: number }[];
  /** Time the final map's computation on the proposals loaded: `runs` cold (a new overlap table each) and warm. */
  time(runs: number): { cold: { median: number; worst: number }; warm: { median: number; worst: number }; proposals: number; selected: number; samples: { cold: number[]; warm: number[] } };
}

export async function showTheFinalMap(app: App, debug: Record<string, unknown>): Promise<void> {
  const el = (id: string) => { const e = document.getElementById(id); if (!e) throw new Error(`index.html has no #${id}`); return e; };
  document.title = "Exit 12N: the final map";
  document.body.dataset.view = "final";
  const voter = identifyTheVoter();
  const api = new FinalApi(API_BASE, voter.id);
  // who this browser counts as: the card shows my vote by it, so it is asked again (three tries) before voting is offered
  const ids = retrying(() => api.me(), { tries: 3, baseMs: 800 }).catch((e: unknown) => { app.report(e, "Asking the votes API who this is: voting is off on this page until it is reloaded"); return null; });
  const first = api.list().catch((e: unknown) => { app.report(e, "Reading the proposals"); return [] as Submission[]; });
  const ground = await showTheGround(app, el("scene"), el("chrome"), el("rail"));
  showTheScale(ground, { figure: false });
  showWhereTheCameraIs(ground);
  Object.assign(debug, { grid: ground.grid, grids: ground.grids, region: ground.region, frameStats: ground.frameStats, requestRender: ground.requestRender, performanceSnapshot: ground.performanceSnapshot, screenOf: ground.screenOf, scene: ground.scene, rig: ground.rig });

  const me = await ids;
  const voterId = me?.countingId ?? voter.id;
  const { grid, grids, region } = ground;
  let painter: DrawingPainter | null = null, objects: DrawingObjects | null = null, changes: ChangeObjects | null = null, card: FinalCard | null = null;
  const overlaps = new OverlapTable();
  let top: TopResult | null = null;
  // chosen once per burst of changes and only when the proposals or their votes changed (12: never for its own filter);
  // only the chosen are drawn: no faint losers, none of "mine" (NOBODY)
  let chooser: FinalChooser | null = null;
  const choose = () => chooser!.choose();
  const chosen = (t: TopResult) => {
    top = t;
    app.setTopMap(t);
    app.setSubmissions(tool.submissions());
    setCount();
  };
  const tool: DrawingTool = new DrawingTool({
    store: voteOnly(api), authorId: NOBODY, voterId,
    route: () => Promise.reject(new Error(REFUSED)),
    toXYZ: (p, z) => grids.toLocal(p.lat, p.lon, z),
    toLatLon: ([x, y]) => grid.local.toLatLon(x, y),
    inRegion: () => false, // nothing is placed here
    onChange: (c) => {
      if (c.paint) { painter?.paint(); objects?.render(); changes?.render(tool.visibleChanges()); }
      if (c.handles) { painter?.renderHandles(); objects?.render(); }
      if (c.submissions) chooser?.changed();
      const open = card?.openId();
      if (open) card!.update(tool.subs.get(open) ?? null);
    },
    onError: (e, what) => app.report(e, what),
  });
  tool.forksOthers = () => false;
  chooser = new FinalChooser(tool, overlaps, chosen, (f) => queueMicrotask(() => { try { f(); } catch (e) { app.report(e, "Choosing the final map"); } }));
  painter = new DrawingPainter(ground, tool, () => { /* no handles here */ });
  objects = new DrawingObjects(ground, tool, (e, what) => app.report(e, what));
  const pictures = new PresetPictures(objects.kit);
  changes = new ChangeObjects(ground, objects.kit);
  void loadWhatIsThere(ground, loadParkThings(ground)).then((r) => { changes?.setThings(r.there); changes?.render(tool.visibleChanges()); }, (e: unknown) => app.report(e, "What is there"));
  ground.onFrame(() => { if (changes?.setZoom(ground.rig.pose.distance)) ground.requestRender(); });

  card = new FinalCard(document.body, {
    myVote: (s) => tool.myVoteOn(s),
    canVote: () => me !== null,
    shown: (id) => !!top?.selected.includes(id),
    vote: (id, dir) => tool.voteOn(id, dir),
    onClose: () => { tool.select(null); app.select([]); },
  });
  const openCard = (id: string): boolean => {
    const s = tool.subs.get(id);
    if (!s || !top?.selected.includes(id)) return false;
    tool.select(id);
    app.select([id]); // the bar's first hint ("Tap a proposal to vote + or −") goes once one is open
    card!.open(s);
    return true;
  };
  objects.pins = new Pins(ground, (typeId) => pictures.url(typeId), (id) => { openCard(id); });

  // a tap (not a drag) on the map: the shown proposal under it, an object in front first, then a footprint
  const canvas = ground.canvas;
  const grabM = (p: GroundPick) => Math.max(0.75, 8 * metresPerPixel(ground, p.x, p.y));
  let down: { x: number; y: number; button: number } | null = null;
  canvas.addEventListener("pointerdown", (ev) => { down = { x: ev.clientX, y: ev.clientY, button: ev.button }; });
  canvas.addEventListener("pointerup", (ev) => {
    const d = down; down = null;
    if (!d || d.button !== 0 || Math.hypot(ev.clientX - d.x, ev.clientY - d.y) > (ev.pointerType === "touch" ? RIG.touchTapSlopPx : 5)) return;
    const p = ground.pick(ev.clientX, ev.clientY);
    const hit = p ? proposalUnder(ev.clientX, ev.clientY, p) : null;
    if (hit) openCard(hit.id); else card?.close();
  });
  function proposalUnder(clientX: number, clientY: number, p: GroundPick): Submission | null {
    const shown = new Set(top?.selected ?? []);
    const groundM = ground.camera.position.distanceTo(new Vector3(p.x, p.z, -p.y));
    for (const h of objects?.allHits(clientX, clientY) ?? []) {
      if (h.id && h.distance < groundM - 0.5 && shown.has(h.id)) return tool.subs.get(h.id) ?? null;
    }
    const near = tool.allWithin(p.x, p.y, grabM(p)).find((s) => shown.has(s.id));
    if (near) return near;
    // a removal or a move is never what the editor's press takes (the thing under it is); here it is a proposal like any
    let best: Submission | null = null, bd = Infinity;
    for (const s of tool.visibleChanges()) {
      if (!shown.has(s.id)) continue;
      const dm = distanceTo(s, p.x, p.y);
      if (dm <= grabM(p) && dm < bd) { bd = dm; best = s; }
    }
    return best;
  }

  // the line under the bar: what this page is
  const line = document.createElement("p");
  line.id = "final-line";
  line.className = "plate final-line"; // in a plate of its own under the bar, like the bar's other windows
  document.body.appendChild(line);
  function setCount(): void {
    const n = top?.selected.length ?? 0, of = tool.submissions().filter(hasSupport).length; // the count every page gives (Eric, 2026-12-13)
    line.textContent = `The final map: ${n} of ${of} proposals, every vote counted.`;
  }

  tool.absorb(await first);
  choose();
  // others' votes come in: read again while the tab is shown (a vote's own answer is absorbed at once)
  let polling = false;
  setInterval(() => {
    if (document.hidden || polling || tool.writesInFlight() > 0) return;
    polling = true;
    const asked = Date.now();
    // a list asked for before my last vote landed may carry the vote before it: dropped, the next one has it
    api.list().then((fresh) => { if (tool.writesInFlight() === 0 && tool.lastChangeAt < asked) tool.absorb(fresh); }, () => { /* the next one */ }).finally(() => { polling = false; });
  }, POLL_MS);

  const final: FinalDebug = {
    map: () => finalMapOf(tool.submissions(), null, [], overlaps),
    top: () => top,
    collisions: () => collisionsAmongSubmissions(tool.submissions(), [...tool.visible(), ...tool.visibleChanges()].map((s) => s.id)).map((c) => ({ a: c.a, b: c.b, share: c.share })),
    open: openCard,
    openId: () => card?.openId() ?? null,
    screenOfProposal: (id) => {
      const s = tool.subs.get(id);
      if (!s || !top?.selected.includes(id)) return null;
      const c = s.kind === "point" ? s.coords[0]! : s.coords[Math.floor(s.coords.length / 2)]!;
      return ground.screenOf(c[0], c[1]);
    },
    time: (runs) => {
      const subs = tool.submissions();
      const stats = (ms: number[]) => { const s = [...ms].sort((a, b) => a - b); return { median: s[Math.floor(s.length / 2)]!, worst: s[s.length - 1]! }; };
      const cold: number[] = [], warm: number[] = [];
      const kept = new OverlapTable();
      chooseTheFinalMap(subs, [], kept);
      let selected = 0;
      for (let i = 0; i < runs; i++) {
        const t0 = performance.now(); selected = chooseTheFinalMap(subs, [], new OverlapTable()).selected.length; cold.push(performance.now() - t0);
        const t1 = performance.now(); chooseTheFinalMap(subs, [], kept); warm.push(performance.now() - t1);
      }
      return { cold: stats(cold), warm: stats(warm), proposals: subs.length, selected, samples: { cold, warm } };
    },
  };
  Object.assign(debug, { final, objects, painter, tool });
  // the structures once the ground has shown, as on the editor
  if (!app.state.terrainLoaded) {
    if (app.state.phase === "failed") return;
    await new Promise<void>((resolve) => { const off = app.on("phase", (ph) => { if (ph === "ground") { off(); resolve(); } }); });
  }
  const structures = await ground.raiseStructures();
  Object.assign(debug, { structures });
  app.setPhase("ready");
}
