// Choose the layout for a screen (Eric, 2026-11-21: "make sure that resizing to ipad would look good for everything").
// The app has two: a phone's (the one bar across the top, one sheet at the bottom, the map's buttons in a row over it)
// and a desk's (the bar at the top left, a window under it, the map beside them). Which one a screen gets is its width
// alone; whether its controls are sized for a finger is its pointer alone. So an iPad, wide and touched, has the desk's
// layout with a finger's controls, upright and turned; half an iPad's screen beside another app has the phone's; and a
// desktop window dragged narrow changes from one to the other at one width, with a mouse's controls on both sides.
//
//   width      under 700 px        700 px and over
//   layout     phone (the sheet)   desk (the window at the left)
//
//   pointer    fine (a mouse)                      coarse (a finger)
//   controls   the bar 393 px wide, 34 px squares   the bar 495 px wide and 44 px squares where the screen is 511 px wide
//                                                   or more (an iPad, whole or split); a phone keeps the bar it had
//
// 700 stands between the widest half of an iPad (694 px) and the narrowest whole one (744 px): under it the window would
// leave the map a strip under 290 px wide, and a sheet with the whole width over it serves better. The height does not
// change the choice: a short wide screen (a phone turned) keeps more map beside a window than over a sheet.
// Every step's test for "on a phone" is `PHONE`, read from here; the stylesheets cannot read a function, so their media
// queries carry the same numbers and this step's test holds them to it.

export type Layout = "phone" | "desk";
export type Pointer = "coarse" | "fine";
export interface Choice { layout: Layout; controls: "touch" | "mouse" }

/** The narrowest window that gets the desk's layout, in CSS px. One number to move the breakpoint (the stylesheets'
 *  `(max-width: 699px)` and `(min-width: 700px)` move with it: this step's test names every one). */
export const DESK_FROM = 700;
/** The widths under the breakpoint where the phone's layout tightens further (the stylesheets' narrower tiers). */
export const PHONE_TIERS = [480, 440, 375] as const;
/** The least a finger hits, in CSS px. */
export const TOUCH_TARGET = 44;
/** The one bar's width under a mouse: a phone-wide object, even on a wide desktop (Eric, 11/21). */
export const BAR_CAP = 393;   // (390 until 11/24 evening: the mark's tiles now span both rows, 6 px wider, and the squares stay 34)
/** And under a finger, where the screen has the room: the narrowest bar whose squares are 44 px (71's barSizesAt). Set
 *  it to BAR_CAP and an iPad has the bar and the window of a desktop, 34 px squares and all. */
export const BAR_CAP_TOUCH = 495;   // (470 until 11/24, 487 until that evening: the site's mark, then its tiles spanning the rows)
/** The narrowest screen with that room: the wider bar and 8 px each side. Under it (every phone) the bar is as it was. */
export const TOUCH_BAR_FROM = BAR_CAP_TOUCH + 16;

/** Which layout a screen of this width and height gets, and which controls its pointer gets. */
export function layoutFor(width: number, _height: number, pointer: Pointer): Choice {
  return { layout: width >= DESK_FROM ? "desk" : "phone", controls: pointer === "coarse" ? "touch" : "mouse" };
}
/** How wide the bar may grow on a screen of this width under this pointer (71's barSizesAt takes it as its cap): one of
 *  two widths, never one between, so the squares are 34 px or 44. */
export const barCapFor = (pointer: Pointer, width: number): number => (pointer === "coarse" && width >= TOUCH_BAR_FROM ? BAR_CAP_TOUCH : BAR_CAP);
/** How wide the desk's window is: the bar's width, so the two are one column (a desk is always wide enough for the finger's bar). */
export const deskWindowPx = (pointer: Pointer): number => barCapFor(pointer, DESK_FROM);

/** The script's media queries: a phone's width, a finger's pointer. */
export const PHONE = `(max-width: ${DESK_FROM - 1}px)`;
export const COARSE = "(pointer: coarse)";
const ROOMY = `(min-width: ${TOUCH_BAR_FROM}px)`;

type Media = (query: string) => { matches: boolean; addEventListener?(type: "change", listener: () => void): void };
const mediaOf = (): Media | undefined => (typeof window === "undefined" ? undefined : window.matchMedia?.bind(window));
const matches = (query: string, media: Media | undefined = mediaOf()): boolean => { try { return !!media?.(query).matches; } catch { return false; } };

/** The pointer of this screen. */
export const pointerNow = (media?: Media): Pointer => (matches(COARSE, media ?? mediaOf()) ? "coarse" : "fine");
/** Whether this screen has the phone's layout now. */
export const onAPhone = (media?: Media): boolean => matches(PHONE, media ?? mediaOf());
/** The choice for this screen now. */
export function layoutNow(media?: Media): Choice {
  return { layout: onAPhone(media) ? "phone" : "desk", controls: pointerNow(media) === "coarse" ? "touch" : "mouse" };
}

/** Where a list that hangs under a button starts (its left, px), so that all of it is on the screen: under the button
 *  where there is room, else moved left as far as it must, never past the left margin (Add's list on an iPad ran off
 *  the right edge: its button is at the bar's end). */
export function keepOnScreen(anchorLeft: number, width: number, viewWidth: number, gutter: number): number {
  return Math.round(Math.max(gutter, Math.min(anchorLeft, viewWidth - width - gutter)));
}

/** Whether the layout the page was told (`published`, the root's data-layout) is the one the stylesheet now applies. The
 *  stylesheet switches with the resize itself and the browser clamps a scroll the new layout cannot hold before the
 *  script hears of the change: a scroll seen while the two differ is that clamp, not the visitor's. */
export function layoutSettled(published: string | undefined, phoneNow: boolean): boolean {
  return published === (phoneNow ? "phone" : "desk");
}

interface Root { style: { setProperty(name: string, value: string): void }; dataset: Record<string, string | undefined> }
/** Write the choice on the page's root: `data-layout`, `data-controls`, the breakpoint and the bar's width on a screen
 *  `width` px wide, for the stylesheets (the bar, the strip and the desk's window are `--bar-cap` wide) and for the checks. */
export function publishTheLayout(root: Root, choice: Choice, width: number): void {
  root.dataset.layout = choice.layout;
  root.dataset.controls = choice.controls;
  root.style.setProperty("--desk-from", String(DESK_FROM));
  root.style.setProperty("--bar-cap", `${barCapFor(choice.controls === "touch" ? "coarse" : "fine", width)}px`);
}
/** The bar's cap on this screen now. */
export const barCapNow = (media?: Media): number => barCapFor(pointerNow(media), matches(ROOMY, media ?? mediaOf()) ? TOUCH_BAR_FROM : 0);

const listeners = new Set<(choice: Choice, was: Choice) => void>();
let watching = false;
/** Keep the page's root told, and tell `listener` whenever the layout, the pointer or the bar's width changes (a window
 *  dragged across the breakpoint, an iPad turned or split, a mouse plugged in), with the choice as it was before: a
 *  listener that cares for the layout alone compares the two. Returns the way to stop listening. */
export function watchTheLayout(listener?: (choice: Choice, was: Choice) => void): () => void {
  if (listener) listeners.add(listener);
  const media = mediaOf();
  if (!watching && media && typeof document !== "undefined") {
    watching = true;
    const publish = () => { const now = layoutNow(media); publishTheLayout(document.documentElement, now, matches(ROOMY, media) ? TOUCH_BAR_FROM : 0); return now; };
    let was = publish();
    const tell = () => { const before = was, now = publish(); was = now; for (const l of [...listeners]) l(now, before); };
    for (const q of [PHONE, COARSE, ROOMY]) { try { media(q).addEventListener?.("change", tell); } catch { /* an old browser: the first reading stands */ } }
  }
  return () => { if (listener) listeners.delete(listener); };
}
