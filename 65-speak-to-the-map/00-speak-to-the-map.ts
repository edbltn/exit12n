// Step 65: speak to the map. The microphone (40) mounted in the chrome's voice slot, its actions (30's VoiceActions)
// made from the steps already up: the drawing step's selection, votes and placing (30), the camera's named views and
// layers (20), the hotspot step's list (55). One call from 05-start-the-app.ts; nothing when the browser has no
// speech recognition.
import type { App } from "@show-the-ground/05-keep-the-app-state";
import type { Ground } from "@show-the-ground/00-show-the-ground";
import type { DrawTools } from "@draw-proposals/00-draw-proposals";
import type { HotspotView } from "@show-hotspots/00-show-hotspots";
import { nameOf } from "@vote-on-proposals/10-define-proposal-types";
import { speakToTheMap, type Voice } from "./40-show-the-microphone";
import type { VoiceActions } from "./30-follow-the-voice";

/** How far the camera stands from a proposal it flies to (metres). */
const PROPOSAL_DISTANCE_M = 140;

export function voiceActions(app: App, ground: Ground, tools: DrawTools, hotspots: HotspotView): VoiceActions {
  return {
    submissions: () => tools.submissions(),
    openProposal: () => { const s = tools.selected(); return s ? { id: s.id, name: nameOf(s) } : null; },
    goToProposal: (id) => {
      const s = tools.submissions().find((d) => d.id === id);
      if (!s) return;
      tools.select(id);
      const n = s.coords.length;
      const x = s.coords.reduce((a, c) => a + c[0], 0) / n, y = s.coords.reduce((a, c) => a + c[1], 0) / n;
      ground.rig.goTo({ x, y, headingDeg: ground.rig.state().heading, distance: PROPOSAL_DISTANCE_M });
    },
    goToPlace: (view) => ground.setView(view),
    openTop: () => hotspots.setFolded(false),
    firstView: () => ground.setView("default"),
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
export function speakToTheMapHere(app: App, ground: Ground, tools: DrawTools, hotspots: HotspotView): Voice | null {
  const slot = document.getElementById("voice-slot");
  const host = slot ?? document.body;
  const voice = speakToTheMap(host, voiceActions(app, ground, tools, hotspots));
  if (voice && !slot) voice.element.classList.add("floating");
  return voice;
}
