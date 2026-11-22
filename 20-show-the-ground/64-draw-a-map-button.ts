// The one button (Eric, 2026-11-21: "do a pass to make all buttons have similar branding / style"). Every icon button a
// visitor meets outside the panel window is drawn from this: the bar's and the cluster's (71-keep-one-bar.ts) and
// voice mode's (65-speak-to-the-map/40-show-the-microphone.ts). It is a plain button with a class; the look is the
// stylesheet's ("the one button" in 90-style-the-page.css): 44 px high, 18 px icons, square corners, the plate's background
// and hairline, one pressed state, one focus ring, and at most one primary (the accent) on a surface (`primary`).

const escapeAttribute = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);

/** The icons' size across, px: the one size. */
export const ICON_PX = 18;

/** An icon: its drawing (paths using currentColor) on a square grid of `units`, shown at the one size. */
export function iconSvg(body: string, units = ICON_PX): string {
  return `<svg width="${ICON_PX}" height="${ICON_PX}" viewBox="0 0 ${units} ${units}" aria-hidden="true">${body}</svg>`;
}

export interface MapButton {
  id: string;
  /** What it does, in words: its accessible name and its tooltip (an icon alone has no other). */
  label: string;
  /** Its icon (`iconSvg`). */
  icon: string;
  /** A switch says whether it is on; a plain button leaves this out. */
  pressed?: boolean;
  /** The surface's one primary action: the accent. */
  primary?: boolean;
  hidden?: boolean;
  /** A tooltip other than the label. */
  title?: string;
  /** Another class for the one who owns the button (a check's and a step's handle); the look stays the family's. */
  className?: string;
  /** data- attributes (the cluster's zoom buttons name their move). */
  data?: Record<string, string>;
}

/** The button's HTML. */
export function mapButtonHtml(b: MapButton): string {
  if (!b.label.trim()) throw new Error(`The button ${b.id} needs a name: an icon is not one`);
  const label = escapeAttribute(b.label);
  return `<button type="button" class="map-button${b.className ? ` ${escapeAttribute(b.className)}` : ""}" id="${escapeAttribute(b.id)}" aria-label="${label}" title="${b.title === undefined ? label : escapeAttribute(b.title)}"`
    + (b.pressed === undefined ? "" : ` aria-pressed="${b.pressed}"`) + (b.primary ? ` data-primary="true"` : "") + (b.hidden ? " hidden" : "")
    + Object.entries(b.data ?? {}).map(([k, v]) => ` data-${escapeAttribute(k)}="${escapeAttribute(v)}"`).join("") + `>${b.icon}</button>`;
}
