// The scale in the lower-left corner of the view: a thin black line with end ticks over a round length ("10 m",
// "50 m", "200 m", the one nearest a quarter of the view's width at the camera's focus), and beside it, at the same
// scale, the outline of a standing person 1.75 m tall (hidden when it would be under 6 px), so people feel the size
// up close. Black on nothing, no plate, with a 1 px white halo (the CSS) to read over dark canopy; recomputed on the first frame the camera rests in (and when the view resizes).
// An area shows either part or both (`ScaleParts`): Exit 12N shows the bar alone from 2026-11-20 (Eric: "Remove the
// little person icon in the bottom-left corner"; its person stands on the map instead, 73).
import type { Ground } from "./00-show-the-ground";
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
  const off = ground.onFrame(update);
  ground.requestRender();
  return () => { off(); box.remove(); };
}
