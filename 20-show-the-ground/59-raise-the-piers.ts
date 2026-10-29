// Piers and seawalls: pier slabs at their deck height, seawalls from the ground up.
// (The pierhead and bulkhead lines go on the overlay, with the site's outlines.)
import { type BufferGeometry, Color, DoubleSide, Mesh, MeshLambertMaterial } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Pier } from "./15-read-the-data-files";
import { palette } from "./38-choose-the-palette";
import { openRing, paint, slabGeometry } from "./54-shape-the-slabs";

const PIER = new Color(palette.piers.pier), SEAWALL = new Color(palette.piers.seawall);

export interface RaisedPiers { mesh: Mesh | null; piers: number; seawalls: number }

export function pierMesh(piers: Pier[], groundAt: (x: number, y: number) => number): RaisedPiers {
  const geos: BufferGeometry[] = [];
  for (const p of piers) {
    const { ring } = openRing(p.ring);
    if (ring.length < 3) continue;
    const top = ring.map(() => p.z);
    const bottom = p.kind === "pier" ? top.map((t) => t - 0.6) : ring.map(([x, y]) => Math.min(groundAt(x, y), p.z - 1));
    geos.push(paint(slabGeometry(ring, top, bottom), p.kind === "pier" ? PIER : SEAWALL));
  }
  const merged = geos.length ? mergeGeometries(geos, false) : null;
  return {
    mesh: merged ? new Mesh(merged, new MeshLambertMaterial({ vertexColors: true, flatShading: true, side: DoubleSide })) : null,
    piers: piers.filter((p) => p.kind === "pier").length,
    seawalls: piers.filter((p) => p.kind === "seawall").length,
  };
}
