// The scale in the lower-left corner of the view: a thin black line with end ticks over a round length ("10 m",
// "50 m", "200 m", the one nearest a quarter of the view's width at the camera's focus), and beside it, at the same
// scale, the outline of a standing person 1.75 m tall (hidden when it would be under 6 px), so people feel the size
// up close. Black on nothing, no plate, with a 1 px white halo (the CSS) to read over dark canopy; recomputed on the first frame the camera rests in (and when the view resizes).
// An area shows either part or both (`ScaleParts`): Exit 12N shows the bar alone from 2026-11-20 (Eric: "Remove the
// little person icon in the bottom-left corner"; its person stands on the map instead, 73).
import type { Ground } from "./00-show-the-ground";
import { onAPhone } from "./63-choose-the-layout";
import { metresPerPixel } from "@draw-proposals/50-paint-the-drawings";

/** How tall the figure stands (m), and the least it is drawn at (px). */
export const FIGURE_M = 1.75;
export const FIGURE_MIN_PX = 6;
/** The share of the view's width the bar aims for. */
export const BAR_SHARE = 0.25;

/** The round length (1, 2 or 5 times a power of ten, at least 1 m) nearest `targetM` on a log scale. */
export function roundLength(targetM: number): number {
  if (!(targetM > 1)) return 1;
  const k = Math.floor(Math.log10(targetM));
  const candidates = [1, 2, 5, 10].map((m) => m * 10 ** k);
  let best = candidates[0]!;
  for (const c of candidates) if (Math.abs(Math.log(c / targetM)) < Math.abs(Math.log(best / targetM))) best = c;
  return best;
}

export interface Scale { metres: number; label: string; barPx: number; figurePx: number; figureShown: boolean }

/** The bar and the figure for a view `viewWidthPx` wide at `mpp` metres per pixel. */
export function scaleFor(mpp: number, viewWidthPx: number): Scale {
  const metres = roundLength(BAR_SHARE * viewWidthPx * mpp);
  const figurePx = FIGURE_M / mpp;
  return { metres, label: `${metres} m`, barPx: metres / mpp, figurePx, figureShown: figurePx >= FIGURE_MIN_PX };
}

/** What of the scale is shown: the bar with its length, and the person beside it. */
export interface ScaleParts { bar: boolean; figure: boolean }
/** Both, unless one is turned off. */
export function scaleParts(show: Partial<ScaleParts> = {}): ScaleParts {
  return { bar: show.bar !== false, figure: show.figure !== false };
}

/** The scale in words (for a screen reader): each part that is drawn. */
export function scaleWords(s: Scale, parts: ScaleParts): string {
  const said = [parts.bar ? `the line is ${s.label}` : "", parts.figure && s.figureShown ? "the figure is a person 1.75 m tall" : ""].filter(Boolean);
  return `Scale: ${said.join("; ")}`;
}

/** A standing person 1.75 m tall in one 12-point polyline, in metres (x right, y up, the feet on 0): the left hand
 *  up the arm over the head and down the right arm, then the right leg, the crotch and the left leg. */
export const FIGURE_POINTS: readonly (readonly [number, number])[] = [
  [-0.24, 0.85], [-0.2, 1.45], [-0.07, 1.5], [-0.1, 1.64], [0, 1.75], [0.1, 1.64],
  [0.07, 1.5], [0.2, 1.45], [0.24, 0.85], [0.14, 0], [0, 0.85], [-0.14, 0],
];
/** Its width (m), for the SVG box. */
export const FIGURE_WIDTH_M = 0.48;

/** The polyline's `points` in SVG units (metres, y down from the top of the head). */
export function figurePolyline(): string {
  return FIGURE_POINTS.map(([x, y]) => `${(x + FIGURE_WIDTH_M / 2).toFixed(2)},${(FIGURE_M - y).toFixed(2)}`).join(" ");
}

export interface Rect { left: number; top: number; right: number; bottom: number }
const crosses = (a: Rect, b: Rect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/** Where the scale stands, as its left and its bottom offset in the map's box: the bottom left corner; where the panel's
 *  window covers that corner, just right of it on a desk and above the sheet on a phone; and above any control in
 *  `avoid` (the map's line, its cluster) it would otherwise stand under. With `flush` (the cluster's bottom edge) its line
 *  starts on that same floor, so it never drifts from the buttons' bottom. Never under a plate, never off the map. */
export function scaleSpot(o: { phone: boolean; viewWidth: number; viewHeight: number; gutter: number; gap: number; size: { width: number; height: number }; window: Rect | null; avoid: Rect[]; flush?: number }): { left: number; bottom: number } {
  const { size, gutter, gap } = o;
  const at = (left: number, floor: number): Rect => ({ left, right: left + size.width, bottom: floor, top: floor - size.height });
  let left = gutter, floor = o.flush ?? o.viewHeight - gutter; // `flush`: the map cluster's bottom edge, so the line and its buttons share one floor
  const w = o.window;
  if (w && crosses(at(left, floor), w)) {
    if (o.phone) { if (o.flush === undefined) floor = Math.min(floor, w.top - gutter); } // the cluster already stands clear of the sheet
    else left = w.right + gutter;
  }
  for (let pass = 0; pass < o.avoid.length; pass++) {
    const hit = o.avoid.find((r) => crosses(at(left, floor), r));
    if (!hit) break;
    floor = Math.min(floor, hit.top - gap);
  }
  return { left, bottom: Math.max(gutter, o.viewHeight - floor) };
}

/** What the code must write on the ruler to put it at `spot`, given the place its CSS already gave it (the buttons' floor,
 *  --map-stand): only the sides that differ by more than a pixel, so the ruler never drifts from the buttons' bottom. */
export function scaleOverrides(spot: { left: number; bottom: number }, css: { left: number; bottom: number }): { left?: number; bottom?: number } {
  const out: { left?: number; bottom?: number } = {};
  if (Math.abs(spot.left - css.left) > 1) out.left = spot.left;
  if (Math.abs(spot.bottom - css.bottom) > 1) out.bottom = spot.bottom;
  return out;
}

/** Draw the scale in the corner and keep it true: read once on every frame the camera is at rest and the view changed.
 *  `show` leaves a part out (the figure, the bar); with neither there is nothing to draw. */
export function showTheScale(ground: Ground, show: Partial<ScaleParts> = {}): () => void {
  const parts = scaleParts(show);
  if (!parts.bar && !parts.figure) return () => undefined;
  const box = document.createElement("div");
  box.className = "scale";
  box.id = "scale";
  box.setAttribute("role", "img");
  const ns = "http://www.w3.org/2000/svg";
  const figure = document.createElementNS(ns, "svg");
  figure.id = "scale-figure";
  figure.setAttribute("class", "scale-figure");
  figure.setAttribute("viewBox", `0 0 ${FIGURE_WIDTH_M} ${FIGURE_M}`);
  figure.setAttribute("preserveAspectRatio", "none");
  figure.setAttribute("aria-hidden", "true");
  const line = document.createElementNS(ns, "polyline");
  line.setAttribute("points", figurePolyline());
  line.setAttribute("vector-effect", "non-scaling-stroke");
  figure.appendChild(line);
  const measure = document.createElement("div");
  measure.className = "scale-measure";
  const label = document.createElement("span");
  label.id = "scale-label";
  label.className = "scale-label";
  const bar = document.createElement("div");
  bar.id = "scale-bar";
  bar.className = "scale-bar";
  measure.append(label, bar);
  if (parts.figure) box.append(figure);
  if (parts.bar) box.append(measure);
  (document.getElementById("zoom")?.parentElement ?? document.body).appendChild(box);

  let last = "";
  const update = () => {
    const { rig, canvas } = ground;
    if (rig.moving || !canvas.clientWidth || !canvas.clientHeight) return;
    const seen = `${rig.pose.x},${rig.pose.y},${rig.pose.distance},${rig.pose.headingDeg},${canvas.clientWidth}x${canvas.clientHeight}`;
    if (seen === last) return;
    last = seen;
    const s = scaleFor(metresPerPixel(ground, rig.pose.x, rig.pose.y), canvas.clientWidth);
    label.textContent = s.label;
    bar.style.width = `${s.barPx.toFixed(1)}px`;
    figure.style.display = s.figureShown ? "" : "none";
    figure.setAttribute("width", (FIGURE_WIDTH_M * s.figurePx / FIGURE_M).toFixed(1));
    figure.setAttribute("height", s.figurePx.toFixed(1));
    box.setAttribute("aria-label", scaleWords(s, parts));
  };
  // Stand clear of the panel's window and what stands in the map's line (not the empty line itself: a phone's runs the width of the foot), wherever they are now (they open, close and resize on their own).
  const rectOf = (el: Element | null, origin: DOMRect): Rect | null => {
    const r = el?.getBoundingClientRect();
    const shown = !!el && !!r && r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
    return shown ? { left: r.left - origin.left, top: r.top - origin.top, right: r.right - origin.left, bottom: r.bottom - origin.top } : null;
  };
  const place = () => {
    const parent = box.parentElement;
    if (!parent) return;
    box.style.left = ""; box.style.bottom = ""; // measure where the CSS puts it: on a phone the buttons' floor (--map-stand), on a desk the corner
    const origin = parent.getBoundingClientRect(), mine = box.getBoundingClientRect();
    if (!origin.width || !mine.width) return;
    const phone = onAPhone();
    const rail = document.getElementById("rail");
    const window_ = rail && !rail.hidden && !("closed" in rail.dataset) ? rectOf(rail, origin) : null;
    const avoid = ["#map-line .tool", "#map-cluster", "#zoom", ".first-hint"].map((q) => rectOf(document.querySelector(q), origin)).filter((r): r is Rect => !!r);
    const gutter = parseFloat(getComputedStyle(box).getPropertyValue("--float-gutter")) || 10;
    const css = { left: mine.left - origin.left, bottom: origin.bottom - mine.bottom };
    const spot = scaleSpot({ phone, viewWidth: origin.width, viewHeight: origin.height, gutter, gap: 8, size: { width: mine.width, height: mine.height }, window: window_, avoid, flush: mine.bottom - origin.top });
    const set = scaleOverrides(spot, css);
    if (set.left !== undefined) box.style.left = `${set.left}px`;
    if (set.bottom !== undefined) box.style.bottom = `${set.bottom}px`;
  };
  const off = ground.onFrame(() => { update(); place(); });
  const watch = new ResizeObserver(place);
  const changes = new MutationObserver(place);
  for (const id of ["rail", "map-line", "map-cluster", "zoom"]) { const el = document.getElementById(id); if (el) { watch.observe(el); if (id === "rail") changes.observe(el, { attributes: true }); } }
  const hint = document.querySelector(".first-hint");
  if (hint) changes.observe(hint, { attributes: true, childList: true });
  watch.observe(document.body);
  window.addEventListener("resize", place);
  ground.requestRender();
  return () => { off(); watch.disconnect(); changes.disconnect(); window.removeEventListener("resize", place); box.remove(); };
}
