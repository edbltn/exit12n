// Names laid on the ground, as Google Earth letters its map: the streets' names along each
// street (one per ~300 m of it, fewer as the camera draws back), the parks', campuses' and
// memorials' at their middles but only within 500 m of where the camera looks, and whatever
// later steps letter through `set` (the hotspots' labels). Each is flat text (troika's SDF
// text, Red Hat Mono) draped at the ground's height under it and tilted with the street's
// grade and the ground's fall across it, lifted just clear of the highest ground under its
// footprint so no street, curb or hillside covers it, drawn after the streets with a polygon
// offset and no depth of its own, turned so it never reads upside
// down, sized in metres by zoom band (hidden nearer than 60 m and beyond 1.2 km), fading in
// and out over 300 ms, and kept apart by a collision pass on a screen-space grid. A change
// asks for frames until its fades settle; at rest it asks for none.
import { DoubleSide, type Camera, Group, Matrix4, MeshBasicMaterial, type Mesh, type Material, Quaternion, Vector3 } from "three";
// @ts-expect-error troika-three-text ships no types; TroikaText below is what this file uses of it
import { Text as TroikaTextClass } from "troika-three-text";
import { z } from "zod";
import { SCAN_DATA_URL, fetchOptionalJson } from "./15-read-the-data-files";
import fontUrl from "./fonts/RedHatMono.ttf?url";

/** What this file uses of troika's Text (a Mesh whose glyphs lay out in a worker on `sync`). */
interface TroikaText extends Mesh {
  text: string;
  font: string;
  fontSize: number;
  letterSpacing: number;
  anchorX: "center";
  anchorY: "middle";
  color: string;
  fillOpacity: number;
  outlineWidth: string;
  outlineColor: string;
  outlineOpacity: number;
  sdfGlyphSize: number;
  material: Material;
  sync(done?: () => void): void;
}
const newText = (): TroikaText => new (TroikaTextClass as new () => TroikaText)();

/** One label another step lays on the ground: local metres, its letters' height in metres, the colour (CSS), and
 *  its direction (radians anticlockwise from east, seen from above); without one it turns to face the camera. */
export interface GroundLabel { text: string; x: number; y: number; colour?: string; sizeM: number; angle?: number }
/** A named place (a park, a campus, a memorial) at its middle, local metres. */
export interface NamedPlace { name: string; x: number; y: number }

export interface GroundText {
  group: Group;
  /** Lay (or move, or reword) a label of another step's; it shows at every zoom, before the names. */
  set(id: string, label: GroundLabel): void;
  remove(id: string): void;
  /** The places to name within LANDMARK_RADIUS_M of the focus. */
  setPlaces(places: readonly NamedPlace[]): void;
  /** Load the streets' names (step 15's street-names.json; none when it is missing). */
  loadStreets(): Promise<number>;
  /** How many names are still having their glyphs made (the map is not finished while any is). */
  pending(): number;
  /** Fit the labels to the view; true while a fade is still on its way (the scene should draw again). */
  update(camera: Camera, focus: { x: number; y: number }, distanceM: number, viewport: { width: number; height: number }): boolean;
  /** How many labels show now, by kind (for the checks). */
  shown(): { streets: number; places: number; others: number };
}

/** The zoom bands: up to `maxM` away the names are `sizeM` tall and a street gets one every `spacingM`. */
export const BANDS = [
  { maxM: 250, sizeM: 4, spacingM: 300 },
  { maxM: 550, sizeM: 8, spacingM: 600 },
  { maxM: 1200, sizeM: 16, spacingM: 1200 },
] as const;
/** No names nearer than this (m): the objects and the street itself tell enough there. */
export const NAMES_FROM_M = 60;
/** The places are named only this near the focus (m), fading out over the last FADE_EDGE_M. */
export const LANDMARK_RADIUS_M = 500, FADE_EDGE_M = 100;
const FADE_S = 0.3;
/** The letters' advance in em (a monospace face) and the places' extra letter spacing. */
const ADVANCE_EM = 0.6, PLACE_SPACING_EM = 0.08;
/** Names stand this far over the highest ground under them (m), under their polygon offset (the streets' tops stand
 *  3 to 18 cm up). */
export const LIFT_M = 0.3;
/** The draw order: the street names after the streets' surfaces and markings (44-lay-the-streets' STREETS_ORDER),
 *  the places' and the others' after those. */
export const TEXT_ORDER = { street: 3, place: 5, other: 6 } as const;
/** The street names' material: depth-tested (what stands in front hides them), writing no depth, pulled toward the
 *  eye by a polygon offset to settle what the lift cannot far off. */
export const ON_GROUND = { transparent: true, depthTest: true, depthWrite: false, side: DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -16, toneMapped: false } as const;
/** A label's footprint across its axis (m per metre of letter height): its letters with their outline. */
const HALF_WIDTH_EM = 0.5;
const COLLISION_CELL_PX = 16;
const STREET_RANK: Record<string, number> = { motorway: 0, trunk: 1, primary: 2, secondary: 3, tertiary: 4, residential: 5, living_street: 6, unclassified: 6, pedestrian: 7 };

const streetNamesSchema = z.object({
  streets: z.array(z.object({ name: z.string(), kind: z.string(), pts: z.array(z.tuple([z.number(), z.number()])) })),
});

/** The band a zoom distance falls in (an index of BANDS), or -1 where no names show. A band is kept until the distance
 *  is a tenth past its edge, so the names do not flicker at the line. */
export function bandFor(distanceM: number, current = -1): number {
  if (current >= 0) {
    const lo = current ? BANDS[current - 1]!.maxM / 1.1 : NAMES_FROM_M / 1.1, hi = BANDS[current]!.maxM * 1.1;
    if (distanceM >= lo && distanceM <= hi && !(current === BANDS.length - 1 && distanceM > BANDS[current]!.maxM)) return current;
  }
  if (distanceM < NAMES_FROM_M) return -1;
  return BANDS.findIndex((b) => distanceM <= b.maxM);
}

/** Where a name of `halfLenM` sits along a polyline every `spacingM` (one in the middle when it is shorter than that):
 *  each a point, the chord's direction across the name (radians from east) and how far the street strays from that
 *  chord under it. A name the street is too short to carry is left out. */
export function placeAlong(pts: readonly (readonly [number, number])[], spacingM: number, halfLenM: number): { x: number; y: number; angle: number; stray: number }[] {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1]! + Math.hypot(pts[i]![0] - pts[i - 1]![0], pts[i]![1] - pts[i - 1]![1]));
  const total = cum[cum.length - 1]!;
  if (total < 2.2 * halfLenM) return [];
  const at = (s: number): [number, number] => {
    let i = 1;
    while (i < pts.length - 1 && cum[i]! < s) i++;
    const t = (s - cum[i - 1]!) / Math.max(cum[i]! - cum[i - 1]!, 1e-9);
    return [pts[i - 1]![0] + (pts[i]![0] - pts[i - 1]![0]) * t, pts[i - 1]![1] + (pts[i]![1] - pts[i - 1]![1]) * t];
  };
  const n = Math.max(1, Math.floor(total / spacingM));
  const out = [];
  for (let k = 0; k < n; k++) {
    const s = ((k + 0.5) * total) / n;
    const s0 = Math.max(0, s - halfLenM), s1 = Math.min(total, s + halfLenM);
    const a = at(s0), b = at(s1), m = at(s);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    // how far the street under the name strays from its chord: its middle and quarter points
    let stray = 0;
    for (const f of [0.25, 0.5, 0.75]) {
      const p = at(s0 + (s1 - s0) * f);
      stray = Math.max(stray, Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / Math.max(len, 1e-9));
    }
    out.push({ x: m[0], y: m[1], angle: Math.atan2(b[1] - a[1], b[0] - a[0]), stray });
  }
  return out;
}

/** The plane a label of `halfLenM` × `halfWidthM` lies in, centred at (x, y) along `angle`: the ground under it
 *  sampled along and across, a plane fitted through the samples (`grade` rises per metre along the label, `roll` per
 *  metre to its left), then lifted so it stands LIFT_M over the highest of them. `z` is its height at the middle. */
export function fitLabelPlane(heightAt: (x: number, y: number) => number, x: number, y: number, angle: number, halfLenM: number, halfWidthM: number, liftM = LIFT_M): { z: number; grade: number; roll: number } {
  const c = Math.cos(angle), s = Math.sin(angle);
  // every ~1.5 m along (8 to 32 steps) and five rows across: the samples sit symmetric about the middle, so the
  // least-squares plane is the mean and the two moments
  const nu = Math.min(32, Math.max(8, Math.ceil((2 * halfLenM) / 1.5))), nv = 4;
  const hs = new Float64Array((nu + 1) * (nv + 1)), us = new Float64Array(hs.length), vs = new Float64Array(hs.length);
  let sum = 0, su = 0, sv = 0, uu = 0, vv = 0, k = 0;
  for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++, k++) {
    const u = -halfLenM + (2 * halfLenM * i) / nu, v = -halfWidthM + (2 * halfWidthM * j) / nv;
    const h = heightAt(x + u * c - v * s, y + u * s + v * c);
    hs[k] = h; us[k] = u; vs[k] = v;
    sum += h; su += h * u; sv += h * v; uu += u * u; vv += v * v;
  }
  const grade = uu > 0 ? su / uu : 0, roll = vv > 0 ? sv / vv : 0;
  let z = sum / hs.length, over = -Infinity;
  for (let i = 0; i < hs.length; i++) over = Math.max(over, hs[i]! - (z + grade * us[i]! + roll * vs[i]!));
  z += over + liftM;
  return { z, grade, roll };
}

/** A direction turned (or not) so that text along it reads left to right on screen: `rightX, rightY` is the screen's
 *  right in local metres. Near the perpendicular it keeps the way it was (`flipped`), so it does not flutter. */
export function readable(angle: number, rightX: number, rightY: number, flipped: boolean): boolean {
  const dot = Math.cos(angle) * rightX + Math.sin(angle) * rightY;
  return flipped ? dot < 0.1 : dot < -0.1;
}

/** A coarse screen grid of claimed cells: a label is a run of squares along its axis, placed only where all are free. */
export class CollisionGrid {
  private cells = new Uint32Array(0);
  private cols = 0;
  private rows = 0;
  private stamp = 0;
  constructor(private readonly cellPx = COLLISION_CELL_PX) {}
  /** Start a pass over a viewport (the grid is reallocated only when the viewport grows). */
  reset(width: number, height: number): void {
    const cols = Math.ceil(width / this.cellPx), rows = Math.ceil(height / this.cellPx);
    if (cols * rows > this.cells.length) this.cells = new Uint32Array(cols * rows);
    this.cols = cols; this.rows = rows;
    this.stamp++;
    if (this.stamp === 0xffffffff) { this.cells.fill(0); this.stamp = 1; }
  }
  /** Claim the squares `halfPx` about each step from (ax, ay) to (bx, by), unless any is taken; true when claimed. */
  place(ax: number, ay: number, bx: number, by: number, halfPx: number): boolean {
    return this.walk(ax, ay, bx, by, halfPx, false) && this.walk(ax, ay, bx, by, halfPx, true);
  }
  private walk(ax: number, ay: number, bx: number, by: number, halfPx: number, mark: boolean): boolean {
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / Math.max(halfPx, 1)));
    for (let k = 0; k <= steps; k++) {
      const x = ax + ((bx - ax) * k) / steps, y = ay + ((by - ay) * k) / steps;
      const c0 = Math.max(0, Math.floor((x - halfPx) / this.cellPx)), c1 = Math.min(this.cols - 1, Math.floor((x + halfPx) / this.cellPx));
      const r0 = Math.max(0, Math.floor((y - halfPx) / this.cellPx)), r1 = Math.min(this.rows - 1, Math.floor((y + halfPx) / this.cellPx));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
        const i = r * this.cols + c;
        if (mark) this.cells[i] = this.stamp;
        else if (this.cells[i] === this.stamp) return false;
      }
    }
    return true;
  }
}

/** One label, laid or still to lay: where it is, how it turns, its fade. */
interface Label {
  kind: "street" | "place" | "other";
  text: string;
  x: number; y: number;
  /** Fixed direction (streets, others with an angle), or null to face the camera. */
  angle: number | null;
  sizeM: number;
  colour: string;
  halfLenM: number;
  /** Height of its middle and the grade along it (streets; the others lie level at the highest ground under them);
   *  `roll` is the plane's rise per metre to the label's left (streets). */
  z: number; grade: number; roll: number;
  rank: number;
  /** The street's name as a number (one per name), so two carriageways of one street carry one name between them. */
  nameId: number;
  band: number;
  alpha: number; target: number;
  flipped: boolean;
  mesh: TroikaText | null;
  /** The direction it was last turned to, so it is only re-turned when that changes. */
  laidAngle: number;
}

export interface LetterOptions {
  heightAt(x: number, y: number): number;
  onBoard(x: number, y: number): boolean;
  requestRender(): void;
}

/** The viewer's lettering, once 00-show-the-ground has made it, and what other steps asked of it before then. */
let live: GroundText | null = null;
const pending = new Map<string, GroundLabel | null>();

/** The ground's text for other steps (the hotspots' cluster labels): `set` and `remove` reach the viewer's lettering,
 *  or wait for it when it is not made yet. */
export const groundText: Pick<GroundText, "set" | "remove"> = {
  set(id, l) { if (live) live.set(id, l); else pending.set(id, l); },
  remove(id) { if (live) live.remove(id); else pending.set(id, null); },
};

export function letterTheGround(opts: LetterOptions): GroundText {
  live = makeLettering(opts);
  for (const [id, l] of pending) if (l) live.set(id, l); else live.remove(id);
  pending.clear();
  return live;
}

function makeLettering({ heightAt, onBoard, requestRender }: LetterOptions): GroundText {
  const group = new Group();
  group.name = "ground-text";
  // the streets' names are hidden by what stands in front of them; the places' and the others' draw over everything
  // (they lie level, so where the ground rises under them they would be cut)
  const onGround = new MeshBasicMaterial(ON_GROUND);
  const overAll = new MeshBasicMaterial({ transparent: true, depthWrite: false, depthTest: false, side: DoubleSide, toneMapped: false });
  const streets: Label[] = [];
  let places: Label[] = [];
  const others = new Map<string, Label>();
  // the same labels as a list, so the pass walks them without an iterator
  let otherList: Label[] = [];
  const listOthers = () => { otherList = [...others.values()]; };
  const grid = new CollisionGrid();
  let band = -1, last = 0;
  // scratch, so the pass allocates nothing per frame
  const right = new Vector3(), v = new Vector3(), w = new Vector3();
  const qYaw = new Quaternion(), qTilt = new Quaternion(), qRoll = new Quaternion(), qFlat = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);
  const UP = new Vector3(0, 1, 0), ACROSS = new Vector3(0, 1, 0), ALONG = new Vector3(1, 0, 0);
  const viewProj = new Matrix4();
  const screen = { ax: 0, ay: 0, bx: 0, by: 0, halfPx: 0 };
  // the street names laid this pass (name, x, y), so a name is not laid again within half its band's spacing
  const MAX_NAMED = 1024;
  const namedId = new Int32Array(MAX_NAMED), namedXY = new Float64Array(2 * MAX_NAMED);
  let named = 0;
  function nameNear(l: Label): boolean {
    const r = BANDS[l.band]!.spacingM / 2;
    for (let i = 0; i < named; i++) if (namedId[i] === l.nameId && Math.hypot(namedXY[2 * i]! - l.x, namedXY[2 * i + 1]! - l.y) < r) return true;
    return false;
  }

  function label(kind: Label["kind"], text: string, x: number, y: number, sizeM: number, angle: number | null, colour: string, rank: number, b: number): Label {
    const spacing = kind === "place" ? PLACE_SPACING_EM : 0;
    const halfLenM = (text.length * (ADVANCE_EM + spacing) * sizeM) / 2;
    let z = heightAt(x, y), grade = 0, roll = 0;
    if (angle !== null && kind === "street") {
      // tilted with the street's grade and the fall across it, and lifted clear of the ground under its footprint
      ({ z, grade, roll } = fitLabelPlane(heightAt, x, y, angle, halfLenM, HALF_WIDTH_EM * sizeM));
    } else {
      for (const [ox, oy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) z = Math.max(z, heightAt(x + ox * halfLenM, y + oy * halfLenM));
      z += LIFT_M;
    }
    return { kind, text, x, y, angle, sizeM, colour, halfLenM, z, grade, roll, rank, nameId: -1, band: b, alpha: 0, target: 0, flipped: false, mesh: null, laidAngle: NaN };
  }

  let pendingSyncs = 0;
  function meshOf(l: Label): TroikaText {
    if (l.mesh) return l.mesh;
    const t = newText();
    t.text = l.text; t.font = fontUrl; t.fontSize = l.sizeM; t.anchorX = "center"; t.anchorY = "middle";
    t.letterSpacing = l.kind === "place" ? PLACE_SPACING_EM : 0;
    t.color = l.colour; t.outlineWidth = "9%"; t.outlineColor = "#16181b"; t.sdfGlyphSize = 64;
    t.material = l.kind === "street" ? onGround : overAll;
    t.renderOrder = TEXT_ORDER[l.kind];
    t.matrixAutoUpdate = false;
    t.frustumCulled = true;
    t.visible = false;
    pendingSyncs++;
    t.sync(() => { pendingSyncs--; requestRender(); });
    group.add(t);
    return (l.mesh = t);
  }

  /** Turn and place a label's mesh: flat on the ground, along `angle`, tilted with its grade and roll (their signs
   *  follow its turn). */
  function lay(l: Label, angle: number): void {
    const t = meshOf(l);
    if (angle === l.laidAngle) return;
    l.laidAngle = angle;
    const grade = l.flipped ? -l.grade : l.grade, roll = l.flipped ? -l.roll : l.roll;
    qYaw.setFromAxisAngle(UP, angle);
    qTilt.setFromAxisAngle(ACROSS, -Math.atan(grade));
    qRoll.setFromAxisAngle(ALONG, Math.atan(roll));
    t.quaternion.copy(qYaw).multiply(qFlat).multiply(qTilt).multiply(qRoll);
    t.position.set(l.x, l.z, -l.y);
    t.updateMatrix();
    t.updateMatrixWorld();
  }

  /** The label's axis on screen (client pixels) into `screen`; false when it is behind the camera or off screen. */
  function onScreen(l: Label, angle: number, width: number, height: number): boolean {
    const dx = Math.cos(angle) * l.halfLenM, dy = Math.sin(angle) * l.halfLenM;
    v.set(l.x - dx, l.z, -(l.y - dy)).applyMatrix4(viewProj);
    w.set(l.x + dx, l.z, -(l.y + dy)).applyMatrix4(viewProj);
    if (v.z > 1 || w.z > 1 || v.z < -1 || w.z < -1) return false;
    screen.ax = (v.x + 1) * 0.5 * width; screen.ay = (1 - v.y) * 0.5 * height;
    screen.bx = (w.x + 1) * 0.5 * width; screen.by = (1 - w.y) * 0.5 * height;
    if (Math.max(screen.ax, screen.bx) < 0 || Math.min(screen.ax, screen.bx) > width || Math.max(screen.ay, screen.by) < 0 || Math.min(screen.ay, screen.by) > height) return false;
    // the letters' height on screen, from the label's middle and a point a letter's height across it
    v.set(l.x, l.z, -l.y).applyMatrix4(viewProj);
    w.set(l.x - Math.sin(angle) * l.sizeM, l.z, -(l.y + Math.cos(angle) * l.sizeM)).applyMatrix4(viewProj);
    screen.halfPx = Math.max(4, 0.5 * Math.hypot((w.x - v.x) * 0.5 * width, (w.y - v.y) * 0.5 * height));
    return true;
  }

  function fit(l: Label, rightX: number, rightY: number, width: number, height: number, want: number): void {
    let angle: number;
    if (l.angle === null) angle = Math.atan2(rightY, rightX);
    else {
      l.flipped = readable(l.angle, rightX, rightY, l.flipped);
      angle = l.flipped ? l.angle + Math.PI : l.angle;
    }
    l.target = want > 0 && !(l.nameId >= 0 && nameNear(l)) && onScreen(l, angle, width, height) && grid.place(screen.ax, screen.ay, screen.bx, screen.by, screen.halfPx) ? want : 0;
    if (l.target > 0 && l.nameId >= 0 && named < MAX_NAMED) { namedId[named] = l.nameId; namedXY[2 * named] = l.x; namedXY[2 * named + 1] = l.y; named++; }
    if (l.target > 0 || l.alpha > 0) lay(l, angle);
  }

  /** Step a label's fade; true while it is still on its way. */
  function fade(l: Label, dt: number): boolean {
    if (l.alpha !== l.target) {
      const step = dt / FADE_S;
      l.alpha = l.alpha < l.target ? Math.min(l.target, l.alpha + step) : Math.max(l.target, l.alpha - step);
    }
    if (l.mesh) {
      l.mesh.visible = l.alpha > 0.01;
      l.mesh.fillOpacity = l.alpha;
      l.mesh.outlineOpacity = 0.55 * l.alpha;
    }
    return l.alpha !== l.target;
  }

  const focusAt = { x: 0, y: 0 };
  const byFocus = (a: Label, b: Label) => Math.hypot(a.x - focusAt.x, a.y - focusAt.y) - Math.hypot(b.x - focusAt.x, b.y - focusAt.y);

  return {
    group,
    set(id, l) {
      const old = others.get(id);
      if (old?.mesh && old.text === l.text && old.sizeM === l.sizeM) {
        Object.assign(old, label("other", l.text, l.x, l.y, l.sizeM, l.angle ?? null, l.colour ?? "#ffffff", -1, -1), { mesh: old.mesh, alpha: old.alpha, laidAngle: NaN });
        old.mesh.color = l.colour ?? "#ffffff";
      } else {
        if (old?.mesh) { group.remove(old.mesh); old.mesh.geometry.dispose(); }
        others.set(id, label("other", l.text, l.x, l.y, l.sizeM, l.angle ?? null, l.colour ?? "#ffffff", -1, -1));
      }
      listOthers();
      requestRender();
    },
    remove(id) {
      const old = others.get(id);
      if (!old) return;
      others.delete(id);
      listOthers();
      if (old.mesh) { group.remove(old.mesh); old.mesh.geometry.dispose(); }
      requestRender();
    },
    setPlaces(list) {
      for (const p of places) if (p.mesh) { group.remove(p.mesh); p.mesh.geometry.dispose(); }
      places = [];
      for (const p of list) {
        const name = (p.name.length > 28 ? p.name.slice(0, 27) + "…" : p.name).toUpperCase();
        // one label per place and band, a tenth larger than the streets' (spaced capitals read larger still)
        BANDS.forEach((b, i) => places.push(label("place", name, p.x, p.y, 1.1 * b.sizeM, null, "#ffffff", 0, i)));
      }
      requestRender();
    },
    pending: () => pendingSyncs,
    async loadStreets() {
      const file = await fetchOptionalJson(SCAN_DATA_URL + "street-names.json", streetNamesSchema);
      if (!file) return 0;
      const ids = new Map<string, number>();
      for (const s of file.streets) {
        if (!ids.has(s.name)) ids.set(s.name, ids.size);
        BANDS.forEach((b, i) => {
          const halfLenM = (s.name.length * ADVANCE_EM * b.sizeM) / 2;
          for (const p of placeAlong(s.pts, b.spacingM, halfLenM)) {
            // a name lies along a stretch of street that keeps within a third of a letter of its chord, on the board
            if (p.stray > 0.35 * b.sizeM) continue;
            const dx = Math.cos(p.angle) * halfLenM, dy = Math.sin(p.angle) * halfLenM;
            if (!onBoard(p.x, p.y) || !onBoard(p.x - dx, p.y - dy) || !onBoard(p.x + dx, p.y + dy)) continue;
            streets.push({ ...label("street", s.name, p.x, p.y, b.sizeM, p.angle, "#ffffff", STREET_RANK[s.kind] ?? 8, i), nameId: ids.get(s.name)! });
          }
        });
      }
      // the more important streets claim their room first
      streets.sort((a, b) => a.rank - b.rank);
      requestRender();
      return streets.length;
    },
    update(camera, focus, distanceM, viewport) {
      const now = performance.now();
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60;
      last = now;
      band = bandFor(distanceM, band);
      viewProj.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      // the screen's right, on the ground (local metres)
      right.setFromMatrixColumn(camera.matrixWorld, 0);
      const len = Math.hypot(right.x, right.z) || 1, rx = right.x / len, ry = -right.z / len;
      const { width, height } = viewport;
      grid.reset(width, height);
      named = 0;
      for (const l of otherList) fit(l, rx, ry, width, height, 1);
      focusAt.x = focus.x; focusAt.y = focus.y;
      places.sort(byFocus);
      for (const l of places) {
        const d = Math.hypot(l.x - focus.x, l.y - focus.y);
        fit(l, rx, ry, width, height, l.band === band ? Math.min(1, Math.max(0, (LANDMARK_RADIUS_M - d) / FADE_EDGE_M)) : 0);
      }
      // the names showing keep their room before new ones take it, so they do not swap as the camera moves
      for (const l of streets) if (l.band === band && l.target > 0) fit(l, rx, ry, width, height, 1);
      for (const l of streets) if (l.band !== band || l.target === 0) fit(l, rx, ry, width, height, l.band === band ? 1 : 0);
      let moving = false;
      for (const l of otherList) moving = fade(l, dt) || moving;
      for (const l of places) moving = fade(l, dt) || moving;
      for (const l of streets) moving = fade(l, dt) || moving;
      if (!moving) last = 0;
      return moving;
    },
    shown() {
      const n = (ls: Iterable<Label>) => { let k = 0; for (const l of ls) if (l.alpha > 0.5) k++; return k; };
      return { streets: n(streets), places: n(places), others: n(otherList) };
    },
  };
}
