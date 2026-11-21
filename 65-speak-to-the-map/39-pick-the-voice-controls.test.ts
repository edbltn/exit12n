import { describe, expect, it } from "vitest";
import { voiceControls } from "./39-pick-the-voice-controls";

describe("what the microphone and the live controls show (Eric, 2026-11-21: the microphone stays where it is)", () => {
  it("at rest: the microphone is up for the tap, and the live controls are not there", () => {
    expect(voiceControls({ inVoice: false, muted: false, typing: false })).toEqual({
      mic: { pressed: false, label: "Speak a command" }, live: false, mute: { pressed: false, label: "Mute the microphone" } });
  });
  it("in voice mode: the same microphone is pressed, and the live controls are there", () => {
    const c = voiceControls({ inVoice: true, muted: false, typing: false });
    expect(c.mic).toEqual({ pressed: true, label: "Leave voice mode" });
    expect(c.live).toBe(true);
    expect(c.mute).toEqual({ pressed: false, label: "Mute the microphone" });
  });
  it("muted: the microphone stays pressed (voice mode is on) and the mute switch is pressed", () => {
    const c = voiceControls({ inVoice: true, muted: true, typing: false });
    expect(c.mic.pressed).toBe(true);
    expect(c.mute).toEqual({ pressed: true, label: "Turn the microphone back on" });
  });
  it("a mute that was left behind does not show once the mode has ended", () => {
    const c = voiceControls({ inVoice: false, muted: true, typing: false });
    expect(c.mute.pressed).toBe(false);
    expect(c.live).toBe(false);
  });
  it("where there is no speech the button opens a line to type in, and says so", () => {
    expect(voiceControls({ inVoice: false, muted: false, typing: true }).mic).toEqual({ pressed: false, label: "Type a command" });
  });
});
