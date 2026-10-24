// How to move the view, said once on every load: a plate low over the middle of the map
// names the camera's gestures (and, with a drawing selected, how to turn it), fades after
// about six seconds or at the first touch of the map, and the toolbar's ? brings it back.
// A touch screen gets the finger gestures instead of the mouse's.
import type { App } from "./05-keep-the-app-state";
import { escapeHtml } from "./70-lay-out-the-chrome";

/** How long the tip stays (ms) before it fades, and how long the fade takes (the stylesheet's transition). */
export const TIP = { showMs: 6000, fadeMs: 600 };

/** The tip's lines: the camera's gestures for a mouse or for fingers, and the selection's turn when there is one. */
export function cameraTipLines(touch: boolean, selected: boolean): { gestures: string; selection: string | null } {
  const gestures = touch
    ? ["Drag to pan", "Two fingers twist to rotate", "Pinch to zoom"]
    : ["Drag to pan", "Right-drag or Shift-drag to rotate", "Scroll to zoom", "Double-click and hold to rotate"];
  return { gestures: gestures.join(" · "), selection: selected ? (touch ? "The knob turns the selection" : "R or the knob rotates it") : null };
}

export interface CameraTip {
  /** Show the tip (again), for TIP.showMs or until the map is touched. */
  open(): void;
  readonly element: HTMLElement;
}

/** `suppressed` (the `?tip=0` flag, for the checks' shots) builds neither the tip nor its ? button. */
export function explainTheCamera(app: App, scene: HTMLElement, suppressed = false): CameraTip | null {
  if (suppressed) return null;
  const touch = window.matchMedia("(pointer: coarse)").matches;
  const tip = document.createElement("div");
  tip.className = "plate camera-tip";
  tip.id = "camera-tip";
  tip.setAttribute("role", "status");
  tip.hidden = true;
  document.body.appendChild(tip);

  const help = document.createElement("button");
  help.type = "button";
  help.className = "tool help";
  help.id = "help-button";
  help.textContent = "?";
  help.title = "How to move the view";
  help.setAttribute("aria-label", "How to move the view");
  help.setAttribute("aria-controls", "camera-tip");
  document.getElementById("toolbar")!.appendChild(help);

  let fadeTimer: ReturnType<typeof setTimeout> | null = null, hideTimer: ReturnType<typeof setTimeout> | null = null;
  const render = () => {
    const { gestures, selection } = cameraTipLines(touch, !!app.state.selectedSubmissionId);
    // a line breaks only between gestures, never inside one ("Double-click" stays whole)
    const phrases = gestures.split(" · ").map((g) => `<span class="nowrap">${escapeHtml(g)}</span>`).join(" · ");
    tip.innerHTML = `<div>${phrases}</div>${selection ? `<div class="sel">${escapeHtml(selection)}</div>` : ""}`;
  };
  const clear = () => { if (fadeTimer) clearTimeout(fadeTimer); if (hideTimer) clearTimeout(hideTimer); fadeTimer = hideTimer = null; };
  const fade = () => {
    if (tip.hidden || tip.classList.contains("fading")) return;
    clear();
    tip.classList.add("fading");
    hideTimer = setTimeout(() => { tip.hidden = true; tip.classList.remove("fading"); }, TIP.fadeMs);
  };
  const open = () => {
    clear();
    render();
    tip.classList.remove("fading");
    tip.hidden = false;
    fadeTimer = setTimeout(fade, TIP.showMs);
  };
  // the first touch of the map: a press, the wheel, a key that steers (not the ? that opened it)
  scene.addEventListener("pointerdown", fade, { capture: true });
  scene.addEventListener("wheel", fade, { capture: true, passive: true });
  window.addEventListener("keydown", (e) => { if (e.target !== help) fade(); });
  help.addEventListener("click", () => (tip.hidden || tip.classList.contains("fading") ? open() : fade()));
  app.on("submission-selected", () => { if (!tip.hidden) render(); });
  // once the ground shows, so it sits over the map rather than the loading screen
  const off = app.on("phase", (phase) => { if (phase === "ground") { off(); open(); } });
  return { open, element: tip };
}
