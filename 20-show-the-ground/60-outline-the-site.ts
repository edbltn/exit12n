// The site's names and its digitisation: the named parks, water, campuses and Grant's Tomb
// get a label in the scene (at most 24), and a GeoJSON digitisation of the site, when one
// sits next to the fetched data (e.g. from QGIS), is drawn on the ground overlay as a thin
// solid line. OpenStreetMap's park, wood, water and rail outlines are no longer drawn: the
// streets' surfaces show the ground itself, and no dotted or dashed line is left on it
// (2026-10-24; nor the pierhead and bulkhead lines step 15 reads).
import type { Group } from "three";
import { CSS2DObject } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import type { LocalMetres } from "./10-measure-in-metres";
import { GROUND_DATA_URL, fetchOptionalJson, siteFeaturesSchema, type Landmark, type SiteFeature } from "./15-read-the-data-files";
import type { OverlayLayer } from "./45-paint-the-overlay";
import { world, type XY } from "./54-shape-the-slabs";

/** The digitisation's line: thin, solid, light. */
const DIGITISED_STROKE = "rgba(255,255,255,0.75)";
const LABEL_KINDS = ["park", "wood", "forest", "meadow", "grassland", "water", "nature_reserve", "digitised"];
const MAX_LABELS = 24;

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

/** Label the named features and landmarks in `labels` (a scene group) and stroke the digitised ones (`digitised`
 *  true, from digitisedFeatures) into the overlay layer. */
export function outlineTheSite(feat: OverlayLayer, labels: Group, features: SiteFeature[], landmarks: Landmark[], groundAt: (x: number, y: number) => number,
  digitised: ReadonlySet<SiteFeature> = new Set()): void {
  feat.clear();
  const ctx = feat.ctx;
  const named = new Set<string>();
  const label = (name: string, x: number, y: number) => {
    if (named.has(name) || named.size >= MAX_LABELS) return;
    named.add(name);
    const el = document.createElement("div");
    el.className = "map-label";
    el.textContent = (name.length > 28 ? name.slice(0, 27) + "…" : name).toUpperCase();
    const obj = new CSS2DObject(el);
    obj.position.copy(world(x, y, groundAt(x, y) + 2));
    labels.add(obj);
  };
  // the named campuses and the memorial first, so the parks cannot crowd them out
  for (const l of landmarks) label(l.name, l.x, l.y);
  for (const f of features) {
    const pts = f.ring ?? f.pts;
    if (!pts || pts.length < 2) continue;
    if (digitised.has(f)) {
      feat.trace(pts);
      if (f.ring) ctx.closePath();
      ctx.setLineDash([]); ctx.lineWidth = Math.max(1.2, 0.6 * feat.pxPerM); ctx.strokeStyle = DIGITISED_STROKE;
      ctx.stroke();
    }
    if (f.name && LABEL_KINDS.includes(f.kind) && (f.ring ? pts.length > 8 : true)) {
      const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length, cy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
      label(f.name, cx, cy);
    }
  }
  feat.commit();
}
