// Words for the hand that is using the page: a phone is tapped and a desk is clicked, and no line on a phone names a
// mouse (Eric, 2026-11-15: "mobile-specific on mobile, or input-agnostic"). The camera tip (75) keeps its own lists;
// the drawing's hints and statuses take their verbs from here. A device whose main pointer is coarse is a touch
// screen; a laptop with a touch screen and a trackpad reads as the trackpad's, the way the CSS does.

/** The part of `window.matchMedia` this reads. */
type Media = ((query: string) => { matches: boolean }) | undefined;

/** Whether the main pointer is a finger. */
export function onATouchScreen(media: Media = typeof window === "undefined" ? undefined : window.matchMedia?.bind(window)): boolean {
  try { return !!media?.("(pointer: coarse)").matches; } catch { return false; }
}

/** "tap" on a touch screen, "click" otherwise (capitalised for the start of a line). */
export function clickOrTap(touch: boolean = onATouchScreen(), capital = false): string {
  const w = touch ? "tap" : "click";
  return capital ? w[0]!.toUpperCase() + w.slice(1) : w;
}

/** The line worded for the hand: `touch` for fingers, `mouse` for a pointer. */
export function forTheHand(line: { touch: string; mouse: string }, touch: boolean = onATouchScreen()): string {
  return touch ? line.touch : line.mouse;
}
