// What the voice controls show for where voice mode is (Eric, 2026-11-21: "when I click voice mode, I would like the voice
// icon to stay anchored on the right, just a new one to pop to the middle"). The microphone in the map's cluster never
// moves: in voice mode it is pressed. The live controls (mute, send, leave) stand in the middle of the map for as long
// as the mode lasts. Kept apart from the DOM so what is shown is tested (the page's browser check, 43, tests where).

export interface VoiceWhere { inVoice: boolean; muted: boolean; typing: boolean }

export interface VoiceControls {
  /** The cluster's microphone: pressed while voice mode is on. */
  mic: { pressed: boolean; label: string };
  /** Whether the live controls are there. */
  live: boolean;
  /** The live controls' mute switch: pressed while the microphone is muted. */
  mute: { pressed: boolean; label: string };
}

export function voiceControls(w: VoiceWhere): VoiceControls {
  const muted = w.inVoice && w.muted;
  return {
    mic: { pressed: w.inVoice, label: w.typing ? "Type a command" : w.inVoice ? "Leave voice mode" : "Speak a command" },
    live: w.inVoice,
    mute: { pressed: muted, label: muted ? "Turn the microphone back on" : "Mute the microphone" },
  };
}
