// How to move the view, said on every load: a plate low over the middle of the map names the
// camera's gestures (and, with a drawing selected, how to turn it) and stays until it is closed,
// for people who are new to maps on a computer. Its × closes it for this page view; ticking
// "Don't show this again" keeps it closed on every later load in this browser (localStorage,
// wrapped for private windows). The More window's "How to move the view" opens or closes it at any time, ticked or
// not, and unticking the box there clears the choice. A touch screen gets the finger gestures instead of the mouse's;
// on a phone it never opens by itself (pinch and drag are what phones already do; mobile-minimal, 2026-11-10).
import type { App } from "./05-keep-the-app-state";
import { PHONE, escapeHtml } from "./70-lay-out-the-chrome";
import { PANE_ICONS, dressRow, sectionHtml, switchInputRow, valueRow } from "./78-build-a-pane";

/** Where "Don't show this again" is kept. */
export const TIP_KEY = "exit12n.camera-tip.dismissed";

/** The tip's lines: the camera's gestures for a mouse or for fingers, and the selection's turn when there is one. */
export function cameraTipLines(touch: boolean, selected: boolean, shiftTurns = false): { gestures: string; selection: string | null } {
  // `shiftTurns`: a Shift-drag turns the view here (an area without the selection of several, where nothing else takes it)
  const gestures = touch
    ? ["Drag to pan", "Two fingers twist to rotate", "Pinch to zoom"]
    : ["Drag to pan", shiftTurns ? "Right-drag or Shift-drag to rotate" : "Right-drag to rotate", "Scroll to zoom", "Double-click and hold to rotate"];
  return { gestures: gestures.join(" · "), selection: selected ? (touch ? "The knob turns the selection" : "The box's knob turns it") : null };
}

/** How to move the view as a view of the window, in the panes' one system (78): no title and no close of its own. Each
 *  gesture a value row (what it does, then how: "Drag to pan" reads Pan, Drag), the selection's turn as one quiet line
 *  when there is a selection, then the switch that keeps the tip from opening by itself. */
export function cameraTipViewHtml(lines: { gestures: string; selection: string | null }, dismissed: boolean): string {
  const rows = lines.gestures.split(" · ").map((g) => {
    const m = /^(.*) to (\w+)$/.exec(g);
    return m ? valueRow({ key: m[2]!.charAt(0).toUpperCase() + m[2]!.slice(1), valueHtml: escapeHtml(m[1]!) }) : valueRow({ key: "", valueHtml: escapeHtml(g) });
  });
  return sectionHtml({ id: "camera-tip-gestures", rows, hint: lines.selection, hintId: "camera-tip-selection" })
    + sectionHtml({ id: "camera-tip-keep", rows: [switchInputRow({ label: "Don't show this again", checked: dismissed, inputAttrs: `id="camera-tip-forever"` })] });
}

/** The storage the choice lives in, or null where reaching it throws (a private window, blocked site data). */
export function tipStorage(get: () => Storage = () => window.localStorage): Storage | null {
  try { return get(); } catch { return null; }
}
/** Whether "Don't show this again" was ticked in this browser (no storage, or a read that throws: not ticked). */
export function tipDismissed(storage: Storage | null): boolean {
  try { return storage?.getItem(TIP_KEY) === "1"; } catch { return false; }
}
/** Keep the box's state (ticked: kept; unticked: cleared); a write that throws is dropped, the tip still closes. */
export function keepTipDismissed(storage: Storage | null, on: boolean): void {
  try { if (on) storage?.setItem(TIP_KEY, "1"); else storage?.removeItem(TIP_KEY); } catch { /* a private window */ }
}
/** Whether the tip opens by itself once the ground shows: on a desk, unless the checks keep it away or it was dismissed
 *  for good; on a phone, never. */
export function tipOnLoad(suppressed: boolean, dismissed: boolean, phone = false): boolean {
  return !suppressed && !dismissed && !phone;
}

export interface CameraTip {
  /** Show the tip (again); it stays until closed. */
  open(): void;
  close(): void;
  readonly element: HTMLElement;
}

/** `suppressed` (the `?tip=0` flag, for the checks' shots) builds neither the tip nor its ? button. */
export function explainTheCamera(app: App, _scene: HTMLElement, suppressed = false, storage: Storage | null = tipStorage(), shiftTurns = false): CameraTip | null {
  // the tip no longer listens to the map (_scene): it stays through pans, zooms and presses
  if (suppressed) return null;
  const touch = window.matchMedia("(pointer: coarse)").matches;
  const tip = document.createElement("div");
  tip.className = "plate camera-tip";
  tip.id = "camera-tip";
  tip.setAttribute("role", "region");
  tip.setAttribute("aria-labelledby", "camera-tip-title");
  tip.hidden = true;
  document.body.appendChild(tip);

  // a row of the More window (index.html's #more-actions)
  const help = document.createElement("button");
  help.type = "button";
  help.className = "more-row";
  help.id = "help-button";
  help.textContent = "How to move the view";
  help.setAttribute("aria-controls", "camera-tip");
  help.setAttribute("aria-expanded", "false");
  if (document.body.dataset.oneBar) dressRow(help, "go", { label: "How to move the view" }); // in the window's menu: one of the panes' rows
  (document.getElementById("more-actions") ?? document.getElementById("toolbar")!).appendChild(help);
  /** The window's own view of this (where there is a window: its place is #panel-help), drawn when it is asked for and
   *  kept in step with the selection; the switch in it is the tip's own "Don't show this again". */
  const drawView = (): boolean => {
    const host = document.getElementById("panel-help");
    if (!host) return false;
    host.innerHTML = cameraTipViewHtml(cameraTipLines(touch, !!app.state.selectedSubmissionId, shiftTurns), tipDismissed(storage));
    const keep = host.querySelector<HTMLInputElement>("#camera-tip-forever")!;
    keep.addEventListener("change", () => keepTipDismissed(storage, keep.checked));
    return true;
  };

  const render = () => {
    const { gestures, selection } = cameraTipLines(touch, !!app.state.selectedSubmissionId, shiftTurns);
    // a line breaks only between gestures, never inside one ("Double-click" stays whole)
    const phrases = gestures.split(" · ").map((g) => `<span class="nowrap">${escapeHtml(g)}</span>`).join(" · ");
    // the card's system: a title under a hairline with its ×, the gestures (and the selection's turn) as body, one row of controls
    tip.innerHTML = `<div class="plate-head"><h2 id="camera-tip-title">How to move the view</h2><button type="button" class="close" id="camera-tip-close" title="Close" aria-label="Close the tip">${PANE_ICONS.close}</button></div>
      <div class="lines">${phrases}${selection ? `<div class="sel">${escapeHtml(selection)}</div>` : ""}</div>
      ${document.getElementById("panel-help") ? "" : `<label class="forever"><input type="checkbox" id="camera-tip-forever" ${tipDismissed(storage) ? "checked" : ""}> Don't show this again</label>`}`;
    tip.querySelector("#camera-tip-close")!.addEventListener("click", close);
    // (where the window has the view, the switch that keeps the tip away is there, in Help: the plate is the gestures and its X)
    const box = tip.querySelector<HTMLInputElement>("#camera-tip-forever");
    box?.addEventListener("change", () => keepTipDismissed(storage, box.checked));
  };
  function open(): void {
    render();
    tip.hidden = false;
    help.setAttribute("aria-expanded", "true");
  }
  function close(): void {
    tip.hidden = true;
    help.setAttribute("aria-expanded", "false");
  }
  help.addEventListener("click", () => {
    app.setMenu(null);
    if (drawView()) { window.dispatchEvent(new Event("exit12n-open-help")); return; } // the window's view
    if (tip.hidden) open(); else close();
  });
  app.on("submission-selected", () => { if (!tip.hidden) render(); if (document.getElementById("panel-help")?.firstChild) drawView(); });
  // an address that names the view (?panel=help) finds it drawn: once the window is there
  if (!drawView()) { const seen = new MutationObserver(() => { if (drawView()) seen.disconnect(); }); seen.observe(document.body, { childList: true, subtree: true }); }
  // once the ground shows, so it sits over the map rather than the loading screen
  const phone = window.matchMedia(PHONE).matches;
  const off = app.on("phase", (phase) => { if (phase === "ground") { off(); if (tipOnLoad(false, tipDismissed(storage), phone)) open(); } });
  return { open, close, element: tip };
}
