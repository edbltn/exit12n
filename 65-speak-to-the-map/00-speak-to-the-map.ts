// Step 65: speak to the map. The microphone (40) mounted in the chrome's voice slot (the dock's #voice-slot), its
// actions (30's VoiceActions) made from the steps already up: the drawing step's selection, votes and placing, its
// flights to a proposal and its top proposals (30/86), the camera's named views, the first view and the layers (20).
// One call from 05-start-the-app.ts; nothing when the browser has no speech recognition.
import type { App } from "@show-the-ground/05-keep-the-app-state";
import type { Ground } from "@show-the-ground/00-show-the-ground";
import type { DrawTools } from "@draw-proposals/00-draw-proposals";
import type { Visits } from "@draw-proposals/86-visit-the-proposals";
import { nameOf } from "@vote-on-proposals/10-define-proposal-types";
import { speakToTheMap, type Voice } from "./40-show-the-microphone";
import type { VoiceActions } from "./30-follow-the-voice";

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
    startAdding: async (typeId) => {
      // the type armed as the Add menu arms it, and put down where the view is centred, as a tap there would
      tools.select(null);
      tools.setMode("place");
      await tools.setStyle({ typeId });
      const [x, y] = ground.rig.state().focus;
      try { await tools.placeDot(ground.grid.local.toLatLon(x, y)); } finally { tools.setMode("select"); }
    },
  };
}

/** Mount the microphone in `#voice-slot` when the chrome has one, else floating at the bottom right. */
export function speakToTheMapHere(app: App, ground: Ground, tools: DrawTools, visits: Visits): Voice | null {
  const slot = document.getElementById("voice-slot");
  const host = slot ?? document.body;
  const voice = speakToTheMap(host, voiceActions(app, ground, tools, visits));
  if (voice && !slot) voice.element.classList.add("floating");
  return voice;
}
