// The site's names and its digitisation: the named parks, water, campuses and Grant's Tomb
// are handed to the ground text (62-letter-the-ground.ts names those near the camera on the
// ground; the floating labels are gone, 2026-10-24), and a GeoJSON digitisation of the site,
// when one sits next to the fetched data (e.g. from QGIS), is drawn on the ground overlay as
// a thin solid line. OpenStreetMap's park, wood, water and rail outlines are no longer drawn: the
// streets' surfaces show the ground itself, and no dotted or dashed line is left on it
// (2026-10-24; nor the pierhead and bulkhead lines step 15 reads).
import type { Group } from "three";
import type { LocalMetres } from "./10-measure-in-metres";
import { GROUND_DATA_URL, fetchOptionalJson, siteFeaturesSchema, type Landmark, type SiteFeature } from "./15-read-the-data-files";
import type { OverlayLayer } from "./45-paint-the-overlay";
import type { NamedPlace } from "./62-letter-the-ground";
import type { XY } from "./54-shape-the-slabs";

/** The digitisation's line: thin, solid, light. */
const DIGITISED_STROKE = "rgba(255,255,255,0.75)";
const LABEL_KINDS = ["park", "wood", "forest", "meadow", "grassland", "water", "nature_reserve", "digitised"];

/** The optional digitisation (data/site-features.geojson) as site features in local metres. */
export async function digitisedFeatures(local: LocalMetres): Promise<SiteFeature[]> {
  const extra = await fetchOptionalJson(GROUND_DATA_URL + "site-features.geojson", siteFeaturesSchema);
  const out: SiteFeature[] = [];
  const toXY = (c: unknown): XY => {
    const [lon, lat] = c as number[];
    const [x, y] = local.toLocal(Number(lat), Number(lon));
    return [x, y];
  };
  for (const f of extra?.features ?? []) {
    const g = f.geometry, props = f.properties ?? {};
    if (!g) continue;
    const kind = String(props.kind ?? props.type ?? props.landuse ?? props.natural ?? props.leisure ?? "digitised");
    const name = typeof props.name === "string" ? props.name : null;
    if (g.type === "Polygon") out.push({ kind, name, ring: ((g.coordinates as unknown[][])[0] ?? []).map(toXY) });
    else if (g.type === "MultiPolygon") for (const poly of g.coordinates as unknown[][][]) out.push({ kind, name, ring: (poly[0] ?? []).map(toXY) });
    else if (g.type === "LineString") out.push({ kind, name, pts: (g.coordinates as unknown[]).map(toXY) });
  }
  return out;
}

/** The places to name: the landmarks (the campuses, the memorial) first, then the named parks, woods and water (a
 *  polygon of more than eight points, or a line) at their vertices' mean; each name once. */
export function namedPlaces(features: readonly SiteFeature[], landmarks: readonly Landmark[]): NamedPlace[] {
  const out = new Map<string, NamedPlace>();
  for (const l of landmarks) if (!out.has(l.name)) out.set(l.name, { name: l.name, x: l.x, y: l.y });
  for (const f of features) {
    const pts = f.ring ?? f.pts;
    if (!pts || pts.length < 2 || !f.name || !LABEL_KINDS.includes(f.kind) || (f.ring && pts.length <= 8) || out.has(f.name)) continue;
    out.set(f.name, { name: f.name, x: pts.reduce((a, p) => a + p[0], 0) / pts.length, y: pts.reduce((a, p) => a + p[1], 0) / pts.length });
  }
  return [...out.values()];
}

/** Stroke the digitised features (`digitised`, from digitisedFeatures) into the overlay layer. The names are the
 *  ground text's now (namedPlaces); `_labels` is no longer filled. */
export function outlineTheSite(feat: OverlayLayer, _labels: Group, features: SiteFeature[], _landmarks: Landmark[], _groundAt: (x: number, y: number) => number,
  digitised: ReadonlySet<SiteFeature> = new Set()): void {
  feat.clear();
  const ctx = feat.ctx;
  for (const f of features) {
    const pts = f.ring ?? f.pts;
    if (!pts || pts.length < 2 || !digitised.has(f)) continue;
    feat.trace(pts);
    if (f.ring) ctx.closePath();
    ctx.setLineDash([]); ctx.lineWidth = Math.max(1.2, 0.6 * feat.pxPerM); ctx.strokeStyle = DIGITISED_STROKE;
    ctx.stroke();
  }
  feat.commit();
}

/** Exit 12N labels must name a real on-board place in full; long names are omitted. */
export function boardPlaceNames(places: readonly NamedPlace[], onBoard: (x: number, y: number) => boolean): NamedPlace[] {
  return places.filter((p) => onBoard(p.x, p.y) && p.name.length <= 28 && !p.name.includes("…") && !p.name.endsWith("..."));
}
