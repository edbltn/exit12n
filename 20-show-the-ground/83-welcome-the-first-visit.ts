// A first visit to the map is told what to do, once (Eric, 2026-11-25, by voice, verb changed 2026-11-27: "Welcome! Tap anywhere on the map to
// add a proposal", with "Don't show this again", small and easy to dismiss). A small plate over the map: the words, an ×,
// and the box. The plate never takes the map's presses (only its × and its box are live), so a tap on the map goes
// straight through to what a tap does there (30-draw-proposals/47-tell-a-tap: it opens Add at that point) and also
// hides the plate. Ticked when the plate goes (by the ×, a press elsewhere or Escape), "Don't show this again" is kept
// for this device and this site (localStorage `exit12n.welcome.<site>`); unticked, the next visit shows it again.
// Only the sites that welcome have one: Exit 12N (no area file) and an area whose file says `welcome: true`.
import type { App } from "./05-keep-the-app-state";
import { PANE_ICONS } from "./78-build-a-pane";
import { afterThePress, theOffer } from "./81-keep-the-strip";

/** What the plate says (Eric's words). */
export const WELCOME_WORDS = "Welcome! Tap anywhere on the map to add a proposal.";

/** Whether a site welcomes a first visit: Exit 12N (no area) does; an area only when its file says so. */
export const welcomesThisSite = (area: { welcome?: boolean } | null): boolean => (area ? area.welcome === true : true);

/** Where "Don't show this again" is kept: one key per site, so one site's answer is not another's on the same domain. */
export const welcomeKey = (areaKey: string): string => `exit12n.welcome.${areaKey || "exit12n"}`;

/** The storage the choice lives in, or null where reaching it throws (a private window, blocked site data). */
export function welcomeStorage(get: () => Storage = () => window.localStorage): Storage | null {
  try { return get(); } catch { return null; }
}
/** Whether "Don't show this again" was ticked on this device for this site (no storage, or a read that throws: not ticked). */
export function welcomeDismissed(storage: Storage | null, areaKey: string): boolean {
  try { return storage?.getItem(welcomeKey(areaKey)) === "1"; } catch { return false; }
}
/** Keep the box's state when the plate goes (ticked: kept; unticked: cleared, so it comes back); a write that throws is dropped. */
export function keepWelcomeDismissed(storage: Storage | null, areaKey: string, on: boolean): void {
  try { if (on) storage?.setItem(welcomeKey(areaKey), "1"); else storage?.removeItem(welcomeKey(areaKey)); } catch { /* a private window */ }
}
/** Whether the plate opens by itself: where the site welcomes, unless it was dismissed for good, the checks keep plates away (`?tip=0`),
 *  or something is already offered (a placement's offer a reload brought back). */
export function welcomeOpensOnLoad(f: { welcomes: boolean; dismissed: boolean; suppressed: boolean; busy?: boolean }): boolean {
  return f.welcomes && !f.dismissed && !f.suppressed && !f.busy;
}

/** The plate's insides: the words and the ×, then the box. */
export function welcomeHtml(): string {
  return `<div class="welcome-line"><p id="welcome-words">${WELCOME_WORDS}</p><button type="button" class="close" id="welcome-close" title="Close" aria-label="Close the welcome">${PANE_ICONS.close}</button></div>
    <label class="forever"><input type="checkbox" id="welcome-forever"> Don't show this again</label>`;
}

export interface Welcome {
  /** Show the plate (again). */
  open(): void;
  /** Hide it, keeping the box's state. */
  close(): void;
  readonly element: HTMLElement;
}

export interface WelcomeOptions { key: string; storage: Storage | null; suppressed: boolean; welcomes: boolean }

/** Build the plate (hidden) and open it when the site welcomes this visit; null where the site does not welcome or the checks
 *  keep plates away. It opens once the ground shows, so it sits over the map and not over the loading screen. */
export function welcomeTheFirstVisit(app: App, o: WelcomeOptions): Welcome | null {
  if (!o.welcomes || o.suppressed) return null;
  const plate = document.createElement("div");
  plate.className = "plate welcome";
  plate.id = "welcome";
  plate.setAttribute("role", "region");
  plate.setAttribute("aria-labelledby", "welcome-words");
  plate.hidden = true;
  plate.innerHTML = welcomeHtml();
  document.body.appendChild(plate);
  const box = plate.querySelector<HTMLInputElement>("#welcome-forever")!;

  // a press anywhere but the plate's own controls (the map, the bar, a window) says the visitor has moved on; it is not
  // stopped, so a tap on the map still opens Add where it landed
  // (the suggestion that comes next waits for the press to end, so nothing moves under it)
  const away = (e: Event): void => {
    if (e.target instanceof Node && plate.contains(e.target)) return;
    hide(); afterThePress(() => { if (plate.hidden) theOffer.letGo("welcome"); });
  };
  const escape = (e: KeyboardEvent): void => { if (e.key === "Escape") close(); };
  function open(): void {
    box.checked = false;
    plate.hidden = false;
    theOffer.take("welcome", close);   // on a phone it stood on top of the suggestion (Eric, 12/26): one at a time
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", escape, true);
  }
  function close(): void { hide(); theOffer.letGo("welcome"); }
  function hide(): void {
    if (plate.hidden) return;
    keepWelcomeDismissed(o.storage, o.key, box.checked);
    plate.hidden = true;
    document.removeEventListener("pointerdown", away, true);
    document.removeEventListener("keydown", escape, true);
  }
  plate.querySelector("#welcome-close")!.addEventListener("click", close);

  const openOnLoad = (): void => { if (welcomeOpensOnLoad({ welcomes: o.welcomes, dismissed: welcomeDismissed(o.storage, o.key), suppressed: o.suppressed, busy: !theOffer.free })) open(); };
  const shown = (p: string): boolean => p === "ground" || p === "ready";
  if (shown(app.state.phase)) openOnLoad();
  else { const off = app.on("phase", (p) => { if (shown(p)) { off(); openOnLoad(); } }); }
  return { open, close, element: plate };
}
