// Bridges and stations: the planimetric decks extruded between their per-vertex surface
// heights and their thickness (the palette's light concrete road decks, warm grey-brown rail,
// near-white footbridges, elevated stations a warm grey with a roof slab 4 m up), with columns every 25 m along their
// edges where they stand clear; OpenStreetMap bridge ways get a heuristic deck only where
// no scanned deck or pier lies under them.
import { type BufferGeometry, Color, CylinderGeometry, DoubleSide, Float32BufferAttribute, BufferGeometry as Geometry, Mesh, MeshLambertMaterial, Vector3 } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { COMPACT_STARTUP, type Deck, type Pier, type Site } from "./15-read-the-data-files";
import { palette } from "./38-choose-the-palette";
import { insideRing, openRing, paint, slabGeometry, world, type XY } from "./54-shape-the-slabs";

/** True for a deck polygon which overlaps, crosses, contains, or touches the board. */
export function deckTouchesBoard(deck: readonly XY[], board: readonly XY[][]): boolean {
  if (deck.length < 3 || !board.length) return false;
  const onBoard = (x: number, y: number) => board.reduce((inside, ring) => inside !== insideRing(x, y, ring), false);
  if (deck.some(([x, y]) => onBoard(x, y))) return true;
  if (board.some((ring) => ring.some(([x, y]) => insideRing(x, y, deck)))) return true;
  const cross = (a: XY, b: XY, c: XY) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const between = (a: number, b: number, c: number) => c >= Math.min(a, b) - 1e-8 && c <= Math.max(a, b) + 1e-8;
  const intersects = (a: XY, b: XY, c: XY, d: XY) => {
    const p = cross(a, b, c), q = cross(a, b, d), r = cross(c, d, a), t = cross(c, d, b);
    if (((p > 0 && q < 0) || (p < 0 && q > 0)) && ((r > 0 && t < 0) || (r < 0 && t > 0))) return true;
    const on = (u: XY, v: XY, w: XY, z: number) => Math.abs(z) < 1e-8 && between(u[0], v[0], w[0]) && between(u[1], v[1], w[1]);
    return on(a, b, c, p) || on(a, b, d, q) || on(c, d, a, r) || on(c, d, b, t);
  };
  return board.some((ring) => ring.some((a, i) => deck.some((c, j) => intersects(a, ring[(i + 1) % ring.length]!, c, deck[(j + 1) % deck.length]!))));
}

/** A bridge way's full width can intersect even if its centre line stays outside. */
export function bridgeWayTouchesBoard(pts: readonly XY[], width: number, board: readonly XY[][]): boolean {
  const r = width / 2;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!, b = pts[i]!, dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy);
    if (!len) continue;
    const nx = -dy * r / len, ny = dx * r / len;
    if (deckTouchesBoard([[a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny]], board)) return true;
  }
  return false;
}

/** Whether an OpenStreetMap bridge way runs over a scanned deck or pier: 10 m of it, or 15 % of it, inside one of the rings. */
export function coveredByDecks(pts: XY[], rings: XY[][], stepM = 1): boolean {
  if (COMPACT_STARTUP) return coveredByNearbyDecks(pts, rings, stepM);
  let total = 0, over = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1]!, [bx, by] = pts[i]!, len = Math.hypot(bx - ax, by - ay);
    for (let s = stepM / 2; s < len; s += stepM) {
      const x = ax + ((bx - ax) * s) / len, y = ay + ((by - ay) * s) / len;
      if (rings.some((r) => insideRing(x, y, r))) over += stepM;
    }
    total += len;
  }
  return over >= 10 || (total > 0 && over >= 0.15 * total);
}

/** The same sampled coverage, skipping rings outside their bounds and stopping once 10 m is covered. */
export function coveredByNearbyDecks(pts: XY[], rings: XY[][], stepM = 1): boolean {
  const boxes = rings.map(ring => {
    let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
    for (const [x, y] of ring) { west = Math.min(west, x); east = Math.max(east, x); south = Math.min(south, y); north = Math.max(north, y); }
    return { ring, west: west - 1e-9, east: east + 1e-9, south: south - 1e-9, north: north + 1e-9 };
  });
  let total = 0, over = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1]!, [bx, by] = pts[i]!, len = Math.hypot(bx - ax, by - ay);
    const near = boxes.filter(b => b.west <= Math.max(ax, bx) && b.east >= Math.min(ax, bx) && b.south <= Math.max(ay, by) && b.north >= Math.min(ay, by));
    for (let s = stepM / 2; near.length && s < len; s += stepM) {
      const x = ax + ((bx - ax) * s) / len, y = ay + ((by - ay) * s) / len;
      if (near.some(b => x >= b.west && x <= b.east && y >= b.south && y <= b.north && insideRing(x, y, b.ring))) over += stepM;
      if (over >= 10) return true;
    }
    total += len;
  }
  return over >= 10 || (total > 0 && over >= 0.15 * total);
}

const CLEARANCE_M: Record<string, number> = { rail: 5.5, subway: 5.5, light_rail: 5.5, platform: 5.5, footway: 3, path: 3, steps: 3, cycleway: 3, pedestrian: 4 };

/** Deck heights along a bridge way: level between its end grades, lifted wherever the ground below
 *  would come within the clearance, smoothed, with the ends pinned to the ground (the abutments). */
export function deckProfile(ground: number[], stepM: number[], kind: string): number[] {
  const n = ground.length;
  const g0 = ground[0], gn = ground[n - 1];
  if (n < 2 || g0 === undefined || gn === undefined) return ground.slice();
  const total = stepM.reduce((a, b) => a + b, 0) || 1;
  const clearance = CLEARANCE_M[kind] ?? 5;
  let s = 0;
  const deck = ground.map((g, i) => {
    if (i > 0) s += stepM[i - 1] ?? 0;
    const interp = g0 + (gn - g0) * (s / total);
    return i === 0 || i === n - 1 ? g : Math.max(interp, g + clearance);
  });
  for (let pass = 0; pass < 2; pass++) for (let i = 1; i < n - 1; i++) deck[i] = Math.max(deck[i]!, (deck[i - 1]! + deck[i]! + deck[i + 1]!) / 3);
  return deck;
}

/** A flat ribbon of the given width and thickness along 3D points (world frame). */
function ribbonGeometry(pts: Vector3[], widthM: number, thickM: number): BufferGeometry {
  const n = pts.length;
  const left: Vector3[] = [], right: Vector3[] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)]!, b = pts[Math.min(n - 1, i + 1)]!, p = pts[i]!;
    const dir = new Vector3(b.x - a.x, 0, b.z - a.z).normalize();
    const side = new Vector3(-dir.z, 0, dir.x).multiplyScalar(widthM / 2);
    left.push(p.clone().add(side)); right.push(p.clone().sub(side));
  }
  const v: number[] = [], idx: number[] = [];
  const push = (p: Vector3) => { v.push(p.x, p.y, p.z); return v.length / 3 - 1; };
  const down = new Vector3(0, -thickM, 0);
  for (let i = 0; i < n; i++) {
    const tl = push(left[i]!), tr = push(right[i]!), bl = push(left[i]!.clone().add(down)), br = push(right[i]!.clone().add(down));
    if (i > 0) {
      const ptl = tl - 4, ptr = tr - 4, pbl = bl - 4, pbr = br - 4;
      idx.push(ptl, tl, ptr, tl, tr, ptr);        // top
      idx.push(pbl, pbr, bl, bl, pbr, br);        // bottom
      idx.push(ptl, pbl, tl, tl, pbl, bl);        // left side
      idx.push(ptr, tr, pbr, tr, br, pbr);        // right side
    }
  }
  const geo = new Geometry();
  geo.setAttribute("position", new Float32BufferAttribute(v, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/** A column from the ground up to a deck's underside, if the deck stands more than 2.5 m clear. */
function column(x: number, y: number, undersideZ: number, groundZ: number, out: BufferGeometry[]): void {
  const hgt = undersideZ - groundZ;
  if (hgt <= 2.5) return;
  const c = new CylinderGeometry(0.6, 0.8, hgt, 8);
  c.translate(x, groundZ + hgt / 2, -y);
  out.push(c);
}

const DECK_COLOURS: Record<string, string> = palette.decks;
const STATION_ROOF = new Color(palette.decks.stationRoof);

/** A scanned deck (and an elevated station's roof) with its columns. */
function scannedDeck(d: Deck, groundAt: (x: number, y: number) => number, decks: BufferGeometry[], columns: BufferGeometry[]): void {
  const { ring, values: z } = openRing(d.ring, d.z);
  if (ring.length < 3) return;
  decks.push(paint(slabGeometry(ring, z, z.map((t) => t - d.thicknessM)), new Color(DECK_COLOURS[d.kind] ?? DECK_COLOURS.bridge)));
  if (d.kind === "elevated-station") decks.push(paint(slabGeometry(ring, z.map((t) => t + 4.3), z.map((t) => t + 4)), STATION_ROOF));
  // columns every ~25 m along the deck's edges where it stands clear of the ground
  let acc = 25;
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length, [ax, ay] = ring[i]!, [bx, by] = ring[j]!, len = Math.hypot(bx - ax, by - ay);
    const zi = z[i]!, zj = z[j]!;
    for (let s = 25 - (acc % 25); s < len; s += 25) {
      const f = s / len, x = ax + (bx - ax) * f, y = ay + (by - ay) * f;
      column(x, y, zi + (zj - zi) * f - d.thicknessM, groundAt(x, y), columns);
    }
    acc += len;
  }
}

/** An OpenStreetMap bridge way's heuristic deck, with piers every ~25 m where it is well above the ground. */
function osmDeck(br: Site["bridges"][number], groundAt: (x: number, y: number) => number, decks: BufferGeometry[], columns: BufferGeometry[]): void {
  const g = br.pts.map(([x, y]) => groundAt(x, y));
  const steps = br.pts.slice(1).map(([x, y], i) => Math.hypot(x - br.pts[i]![0], y - br.pts[i]![1]));
  const deck = deckProfile(g, steps, br.kind);
  const pts = br.pts.map(([x, y], i) => world(x, y, deck[i]! + 0.2));
  const thick = br.kind === "footway" || br.kind === "path" ? 0.5 : 1.4;
  decks.push(paint(ribbonGeometry(pts, br.widthM, thick).toNonIndexed(), new Color(DECK_COLOURS.osm)));
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!, b = pts[i]!, len = a.distanceTo(b);
    for (let s = 25 - acc; s < len; s += 25) { const p = a.clone().lerp(b, s / len); column(p.x, -p.z, p.y - thick, groundAt(p.x, -p.z), columns); }
    acc = (acc + len) % 25;
  }
}

export interface RaisedDecks { meshes: Mesh[]; scanned: number; osm: number; osmDropped: number }

/** The decks layer: scanned decks, then OSM decks where neither a scanned deck nor a pier covers them
 *  (OSM maps the pier walkways as footway bridges too). */
export function deckMeshes(decks: Deck[], piers: Pier[], bridges: Site["bridges"], groundAt: (x: number, y: number) => number): RaisedDecks {
  const deckGeos: BufferGeometry[] = [], columnGeos: BufferGeometry[] = [];
  for (const d of decks) scannedDeck(d, groundAt, deckGeos, columnGeos);
  const deckRings = [...decks.map((d) => d.ring), ...piers.filter((p) => p.kind === "pier").map((p) => p.ring)];
  const osm = bridges.filter((br) => br.pts.length >= 2 && !coveredByDecks(br.pts, deckRings));
  for (const br of osm) osmDeck(br, groundAt, deckGeos, columnGeos);
  const meshes: Mesh[] = [];
  const decked = deckGeos.length ? mergeGeometries(deckGeos, false) : null;
  if (decked) meshes.push(new Mesh(decked, new MeshLambertMaterial({ vertexColors: true, flatShading: true, side: DoubleSide })));
  const columned = columnGeos.length ? mergeGeometries(columnGeos, false) : null;
  if (columned) meshes.push(new Mesh(columned, new MeshLambertMaterial({ color: palette.decks.columns })));
  return { meshes, scanned: decks.length, osm: osm.length, osmDropped: bridges.length - osm.length };
}
