// Step 65: speak to the map. The microphone (40) mounted in the chrome's voice slot (the dock's #voice-slot), its
// actions (30's VoiceActions) made from the steps already up: the drawing step's selection, votes and placing, its
// flights to a proposal and its top proposals (30/86), the camera's named views, the first view and the layers (20).
// One call from 05-start-the-app.ts; nothing when the browser has no speech recognition.
import type { App } from "@show-the-ground/05-keep-the-app-state";
import type { Ground } from "@show-the-ground/00-show-the-ground";
import type { DrawTools } from "@draw-proposals/00-draw-proposals";
import type { Visits } from "@draw-proposals/86-visit-the-proposals";
import { nameOf } from "@vote-on-proposals/10-define-proposal-types";
import { AREA, AREA_KEY } from "@show-the-ground/12-know-the-area";
import { buildLine } from "@show-the-ground/13-know-the-build";
import { API_BASE } from "@vote-on-proposals/40-store-through-the-api";
import { speakToTheMap, type Voice } from "./40-show-the-microphone";
import type { VoiceActions } from "./30-follow-the-voice";
import { TurnLog, deviceOf, queueFor, sendToTheApi, voiceLogIsOn, type Context } from "./35-record-each-turn";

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
    startAdding: async (typeId, at) => {
      // the type armed as the Add menu arms it, and put down at the place said (else where the view is centred), as a tap there would
      tools.select(null);
      tools.setMode("place");
      await tools.setStyle({ typeId });
      const [x, y] = at ?? ground.rig.state().focus;
      try { await tools.placeDot(ground.grid.local.toLatLon(x, y)); } finally { tools.setMode("select"); }
    },
  };
}

/** Where a phone's layout starts (20-show-the-ground/90-style-the-page.css's narrow block): there the dock, and the
 *  voice slot in it, steps aside under a card, so the microphone floats on its own instead. */
export const PHONE_QUERY = "(max-width: 900px)";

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

/** Mount the microphone in `#voice-slot` at desk size, floating on a phone (or when the chrome has no slot), and move
 *  it between the two as the window changes. Typed words stand in where the browser has no speech recognition. */
export function speakToTheMapHere(app: App, ground: Ground, tools: DrawTools, visits: Visits, locationOn: () => boolean | null = () => null): Voice {
  const slot = document.getElementById("voice-slot");
  const voice = speakToTheMap(slot ?? document.body, voiceActions(app, ground, tools, visits), { turns: voiceLogIsOn() ? logTheTurns(locationOn) : undefined }); // no log, no sentence, where the build has it off
  const phone = window.matchMedia?.(PHONE_QUERY);
  const place = () => {
    const float = !slot || !!phone?.matches;
    voice.element.classList.toggle("floating", float);
    const host = float ? document.body : slot!;
    if (voice.element.parentElement !== host) host.append(voice.element);
  };
  place();
  phone?.addEventListener?.("change", place);
  return voice;
}
