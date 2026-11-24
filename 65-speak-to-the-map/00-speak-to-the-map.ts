// Step 65: speak to the map. The microphone (40) mounted in the chrome's voice slot (the top bar's #voice-slot), its
// actions (30's VoiceActions) made from the steps already up: the drawing step's selection, votes and placing, its
// flights to a proposal and its top proposals (30/86), the camera's named views, the first view and the layers (20).
// One call from 05-start-the-app.ts; nothing when the browser has no speech recognition.
import type { App } from "@show-the-ground/05-keep-the-app-state";
import type { Ground } from "@show-the-ground/00-show-the-ground";
import type { DrawTools } from "@draw-proposals/00-draw-proposals";
import type { Visits } from "@draw-proposals/86-visit-the-proposals";
import { CUSTOM_TYPE_ID, nameOf, TYPES_BY_ID, MENU_IS_LIMITED } from "@vote-on-proposals/10-define-proposal-types";
import { AREA, AREA_KEY } from "@show-the-ground/12-know-the-area";
import { buildLine } from "@show-the-ground/13-know-the-build";
import { API_BASE } from "@vote-on-proposals/40-store-through-the-api";
import { speakToTheMap, type Voice } from "./40-show-the-microphone";
import type { VoiceActions } from "./30-follow-the-voice";
import { TurnLog, deviceOf, queueFor, sendToTheApi, voiceLogIsOn, type Context } from "./35-record-each-turn";
import { hereAtTheFigure, type Here } from "./24-find-where-here-is";
import { besideThe, type Obstacle } from "./26-put-it-beside";

export function voiceActions(app: App, ground: Ground, tools: DrawTools, visits: Visits): VoiceActions {
  return {
    submissions: () => tools.submissions(),
    openProposal: () => { const s = tools.selected(); return s ? { id: s.id, name: nameOf(s) } : null; },
    // the same flight the top proposals' rows take (to the angle that shows it best), then its card
    goToProposal: (id) => { void visits.visit(id).catch((e: unknown) => app.report(e, "Going to the proposal")); },
    goToPlace: (view) => ground.setView(view),
    openTop: () => app.setMenu("top"),
    firstView: () => ground.setView("start"),
    vote: async (dir, id) => {
      if (tools.selected()?.id !== id) tools.select(id); // the proposal the vote was said back for, whatever is open now
      await tools.vote(dir);
    },
    setLayer: (layer, on) => app.setLayer(layer, on),
    // a place from the voice index: the camera keeps its heading and comes to the place's tile
    goToSpot: (x, y, distance) => ground.rig.goTo({ x, y, headingDeg: ground.rig.state().heading, distance }, true),
    focus: () => { const [x, y] = ground.rig.state().focus; return [x, y]; },
    areaViews: AREA ? Object.keys(AREA.views) : null,
    startAdding: async (typeId, at, note, label) => {
      // the type armed as the Add menu arms it, and put down at the place said (else where the view is centred), as a tap there would
      if (TYPES_BY_ID.get(typeId)?.kind === "line") throw new Error("A path needs two ends");
      tools.select(null);
      tools.setMode("place");
      // a create-your-own said by name ("a fence") is armed and saved under it, as the Add menu's search does (setStyle keeps no name)
      if (typeId === CUSTOM_TYPE_ID && label) tools.armCustom(label); else await tools.setStyle({ typeId });
      const [x, y] = at ?? ground.rig.state().focus;
      try {
        await tools.placeDot(ground.grid.local.toLatLon(x, y));
        // what was said beyond the type's name is the note; the card shows it behind Details, the map never does
        if (note) await tools.setNote(note).catch((e: unknown) => console.warn("Keeping the spoken note", e)); // it is placed whether or not the note saved
      } finally { tools.setMode("select"); }
    },
    startPath: async (typeId, from, to, note) => {
      if (MENU_IS_LIMITED || TYPES_BY_ID.get(typeId)?.kind !== "line") throw new Error("Paths are not available on this map");
      tools.select(null);
      tools.setMode("path");
      try {
        await tools.setStyle({ typeId });
        await tools.drawPath(ground.grid.local.toLatLon(...from), ground.grid.local.toLatLon(...to));
        if (note) await tools.setNote(note).catch((e: unknown) => console.warn("Keeping the spoken note", e));
      } finally { tools.setMode("select"); }
    },
    // "here": where the blue figure stands, the view's focus, as Place here puts it; the phone's location is not asked
    whereTheFigureStands: async (): Promise<Here> => hereAtTheFigure({ x: ground.rig.state().focus[0], y: ground.rig.state().focus[1] }, { contains: (x, y) => ground.region.contains(x, y) }),
    // a few metres off the edge of what stands at a place, on ground the map holds, leaning toward where the camera was
    besideThe: async (centre) => {
      const there = await tools.whatIsThere().catch(() => null);
      const obstacles: Obstacle[] = (there?.things ?? []).filter((t) => t.kind !== "tree" && t.kind !== "road" && t.kind !== "path")
        .map((t) => ({ x: t.x, y: t.y, radiusM: t.radiusM, ...(t.ring ? { ring: t.ring } : {}) }));
      const [fx, fy] = ground.rig.state().focus;
      return besideThe(centre, obstacles, (x, y) => ground.region.contains(x, y), [fx, fy]);
    },
  };
}

/** The voice log for this page load (35): who and where each record ran, sent to the votes API, with what an earlier
 *  load could not send going first. `locationOn` says whether the page has the visitor's location (never where). */
export function logTheTurns(locationOn: () => boolean | null): TurnLog {
  let storage: Storage | null = null;
  try { storage = window.localStorage; } catch { /* a private window: nothing is remembered */ }
  const { device, label } = deviceOf(storage, location.search);
  const session = crypto.randomUUID();
  const context = (): Context => ({
    session, device, label, area: AREA_KEY, clientBuild: buildLine(), ua: navigator.userAgent,
    viewport: { w: window.innerWidth, h: window.innerHeight, dpr: Math.round(window.devicePixelRatio * 100) / 100 },
    standalone: (navigator as Navigator & { standalone?: boolean }).standalone === true || !!window.matchMedia?.("(display-mode: standalone)").matches,
    locationOn: locationOn(),
  });
  const log = new TurnLog({ send: sendToTheApi(API_BASE), context, storage, queue: queueFor(API_BASE) });
  setTimeout(() => { void log.flush(); }, 4000); // after the first paint's own calls
  window.addEventListener("online", () => { void log.flush(); });
  return log;
}

/** Mount the microphone in the top bar's `#voice-slot`, at every width (Eric, 2026-11-16: in the top bar, nothing
 *  floating under it), and what it says in `#voice-says` under the bar (the chrome makes both, 20/70's `endTheBar`).
 *  Typed words stand in where the browser has no speech recognition. */
export function speakToTheMapHere(app: App, ground: Ground, tools: DrawTools, visits: Visits, locationOn: () => boolean | null = () => null): Voice {
  return speakToTheMap(document.getElementById("voice-slot")!, voiceActions(app, ground, tools, visits), { turns: voiceLogIsOn() ? logTheTurns(locationOn) : undefined, says: document.getElementById("voice-says") });
}
