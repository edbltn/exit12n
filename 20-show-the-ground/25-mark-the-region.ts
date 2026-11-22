// The three study areas, from region.json (built by 10-fetch-the-ground):
//   tier 0  the easement: the part of Exit 12N that would be returned to the public (the ramp's
//           own footprint, its outline in region.json). Full colour; drawing and voting.
//   tier 1  the neighbourhood: Riverside Park north of W 96th St, Morningside Heights,
//           Manhattanville-West Harlem and the Hudson to the state line. The game board: greyed
//           a little; drawing and voting.
//   tier 2  everything else: off the board, drawn as nothing; drawing is refused.
// Two signed distance fields drive the shading (metres to the easement's outline and to the
// neighbourhood's, negative inside), coarse in a texture; near an edge the shaders measure the
// exact distance from the outlines' own segments, handed to them in a second texture.
import { DataTexture, FloatType, HalfFloatType, LinearFilter, NearestFilter, RGBAFormat, RGFormat } from "three";
import { nearbyEdgeField } from "./26-measure-nearby-edges";
import type { GroundGrid } from "./20-load-the-ground";
import { COMPACT_STARTUP, GROUND_DATA_URL, fetchJson, regionFileSchema, type Bounds, type Landmark, type RegionFile, type XY } from "./15-read-the-data-files";

export type { Bounds, RegionFile, XY };
export type Tier = 0 | 1 | 2;

/** Plan distance (m) from a local point to a polyline (x, y first; z ignored); to the point itself for a single vertex. */
export function distanceToPolyline(x: number, y: number, pts: readonly (readonly number[])[]): number {
  if (pts.length === 1) return Math.hypot(x - pts[0]![0]!, y - pts[0]![1]!);
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const ax = pts[i]![0]!, ay = pts[i]![1]!, bx = pts[i + 1]![0]!, by = pts[i + 1]![1]!;
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
    best = Math.min(best, Math.hypot(x - (ax + t * dx), y - (ay + t * dy)));
  }
  return best;
}

/** Even-odd test of a point against closed rings (no repeated end point needed). */
export function insideRings(x: number, y: number, rings: readonly XY[][]): boolean {
  let inside = false;
  for (const ring of rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i]!, [xj, yj] = ring[j]!;
      if ((yi > y) !== (yj > y) && x < xi + ((y - yi) * (xj - xi)) / (yj - yi)) inside = !inside;
    }
  }
  return inside;
}

/** Signed metres from a point to closed rings' edges (negative inside, even-odd). */
export function signedDistanceToRings(x: number, y: number, rings: readonly XY[][]): number {
  let d = Infinity;
  for (const ring of rings) d = Math.min(d, distanceToPolyline(x, y, [...ring, ring[0]!]));
  return insideRings(x, y, rings) ? -d : d;
}

function boundsOf(rings: readonly XY[][]): Bounds {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  for (const ring of rings) for (const [x, y] of ring) { w = Math.min(w, x); s = Math.min(s, y); e = Math.max(e, x); n = Math.max(n, y); }
  return [w, s, e, n];
}

export class Region {
  constructor(
    /** The ramp centrelines (local metres; the off-ramp and the on-ramp, which is context only). */
    readonly ramp: XY[][],
    /** The easement's outline(s), local metres. */
    readonly easement: XY[][],
    /** The neighbourhood's outline(s), local metres: the board's edge. */
    readonly outlines: XY[][],
    readonly landmarks: Landmark[] = [],
  ) {}

  static fromFile(f: RegionFile): Region {
    return new Region(f.easement.ramp, f.easement.outlines, f.neighbourhood.outlines, f.landmarks ?? []);
  }

  /** region.json next to the grids; data from before the three areas names none, and then the whole
   *  inner grid is the easement. A region file the metadata names must be there. */
  static async load(grid: GroundGrid): Promise<Region> {
    const file = grid.meta.regionFile;
    if (file) return Region.fromFile(await fetchJson(GROUND_DATA_URL + file, regionFileSchema));
    console.warn("heights.json names no region file; the whole inner grid is editable (re-run 10-fetch-the-ground)");
    const [w, s, e, n] = grid.localBounds();
    const box: XY[] = [[w, s], [e, s], [e, n], [w, n]];
    return new Region([[[w, (s + n) / 2], [e, (s + n) / 2]]], [box], [box]);
  }

  /** Signed metres to the easement's outline (negative inside). */
  easementDistance(x: number, y: number): number { return signedDistanceToRings(x, y, this.easement); }
  /** 0 = the easement, 1 = the neighbourhood, 2 = outside. */
  tierAt(x: number, y: number): Tier {
    if (insideRings(x, y, this.easement)) return 0;
    return insideRings(x, y, this.outlines) ? 1 : 2;
  }
  /** Drawing and voting are allowed in the easement and the neighbourhood. */
  contains(x: number, y: number): boolean { return this.tierAt(x, y) < 2; }

  /** The nearest point on the board to a point: itself when it is on it, else the closest point of the board's edge
   *  moved a little inside (so that a placement there is not refused), with how far outside the point was. Null when the
   *  board has no outline. */
  nearestInside(x: number, y: number): { x: number; y: number; outsideM: number } | null {
    if (this.contains(x, y)) return { x, y, outsideM: 0 };
    let best: { qx: number; qy: number; d: number } | null = null;
    for (const ring of this.outlines) {
      for (let i = 0; i < ring.length; i++) {
        const [ax, ay] = ring[i]!, [bx, by] = ring[(i + 1) % ring.length]!;
        const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
        const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / l2));
        const qx = ax + t * dx, qy = ay + t * dy, d = Math.hypot(x - qx, y - qy);
        if (!best || d < best.d) best = { qx, qy, d };
      }
    }
    if (!best) return null;
    // on from the point through the edge: that is the way in; a metre, two, then four, until the board holds it
    const ux = best.d > 0 ? (best.qx - x) / best.d : 0, uy = best.d > 0 ? (best.qy - y) / best.d : 0;
    for (const inset of [1.5, 3, 6, 12, 0]) {
      const px = best.qx + ux * inset, py = best.qy + uy * inset;
      if (this.contains(px, py)) return { x: px, y: py, outsideM: best.d };
    }
    return null;
  }

  /** Bounding box of the easement (of the ramps' lines when it has no outline), local metres. */
  easementBounds(): Bounds { return boundsOf(this.easement.length ? this.easement : this.ramp); }
  /** Bounding box of everything drawable (the neighbourhood, which holds the easement), local metres. */
  bounds(): Bounds { return boundsOf([...this.easement, ...this.outlines, ...(this.easement.length || this.outlines.length ? [] : this.ramp)]); }
  /** The easement's centre, for the default camera. */
  centre(): XY {
    const [w, s, e, n] = this.easementBounds();
    return [(w + e) / 2, (s + n) / 2];
  }

  /** Signed metres to rings' edges (negative inside) on a size² grid over `bounds`, clamped to ±clampM.
   *  Segments are bucketed so each texel only looks at nearby edges. */
  signedField(rings: readonly XY[][], bounds: Bounds, size: number, clampM = 400): Float32Array {
    const [w, s, e, n] = bounds;
    const dx = (e - w) / size, dy = (n - s) / size;
    const segs: number[][] = [];
    for (const ring of rings) for (let i = 0; i < ring.length; i++) { const a = ring[i]!, b = ring[(i + 1) % ring.length]; segs.push([a[0], a[1], b![0], b![1]]); }
    const B = 32, bw = (e - w) / B, bh = (n - s) / B;
    const buckets: number[][] = Array.from({ length: B * B }, () => []);
    segs.forEach(([ax, ay, bx, by], k) => {
      const i0 = Math.max(0, Math.floor((Math.min(ax!, bx!) - clampM - w) / bw)), i1 = Math.min(B - 1, Math.floor((Math.max(ax!, bx!) + clampM - w) / bw));
      const j0 = Math.max(0, Math.floor((Math.min(ay!, by!) - clampM - s) / bh)), j1 = Math.min(B - 1, Math.floor((Math.max(ay!, by!) + clampM - s) / bh));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) buckets[j * B + i]!.push(k);
    });
    // the segments flat, with their vectors and squared lengths, so the texel loop allocates nothing and takes one square root a texel
    const nSeg = segs.length, sax = new Float64Array(nSeg), say = new Float64Array(nSeg), sex = new Float64Array(nSeg), sey = new Float64Array(nSeg), sl2 = new Float64Array(nSeg);
    segs.forEach(([ax, ay, bx, by], k) => { sax[k] = ax!; say[k] = ay!; sex[k] = bx! - ax!; sey[k] = by! - ay!; sl2[k] = sex[k]! * sex[k]! + sey[k]! * sey[k]!; });
    const clamp2 = clampM * clampM;
    const out = new Float32Array(size * size);
    for (let j = 0; j < size; j++) {
      const y = s + (j + 0.5) * dy;
      // inside/outside along the row: the x where each edge crosses it, then even-odd
      const xs: number[] = [];
      for (const [ax, ay, bx, by] of segs) if ((ay! > y) !== (by! > y)) xs.push(ax! + ((y - ay!) * (bx! - ax!)) / (by! - ay!));
      xs.sort((a, b) => a - b);
      let c = 0;
      const row = Math.min(B - 1, Math.floor((y - s) / bh)) * B;
      for (let i = 0; i < size; i++) {
        const x = w + (i + 0.5) * dx;
        while (c < xs.length && xs[c]! < x) c++;
        let d2 = clamp2;
        for (const k of buckets[row + Math.min(B - 1, Math.floor((x - w) / bw))]!) {
          const ex = sex[k]!, ey = sey[k]!, l2 = sl2[k]!, ax = sax[k]!, ay = say[k]!;
          const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / l2));
          const px = x - (ax + t * ex), py = y - (ay + t * ey), q = px * px + py * py;
          if (q < d2) d2 = q;
        }
        const d = Math.sqrt(d2);
        out[j * size + i] = c % 2 === 1 ? -d : d;
      }
    }
    return out;
  }

  /** The shaders' coarse distance texture over `bounds`: red = signed metres to the easement's outline, green =
   *  signed metres to the neighbourhood's (negative inside). 1024² over the neighbourhood is ~4 m a texel; near an
   *  edge the shaders measure exactly from `edgeSegments`. */
  distanceTexture(bounds: Bounds, size = 1024, field = this.distanceField(bounds, size)): DataTexture {
    // Half floats: half the bytes of floats (4 MB at 1024², not 8), and a format every WebGL2 phone filters without an
    // extension. They hold a distance to under a centimetre inside 16 m and to 0.05 % beyond; the shaders measure
    // exactly from the outlines' own segments inside 14 m, so the coarse field only has to say which side and how far.
    const tex = new DataTexture(halfFloats(field.data), field.size, field.size, RGFormat, HalfFloatType);
    tex.magFilter = tex.minFilter = LinearFilter;
    tex.needsUpdate = true;
    return tex;
  }
  /** The same two fields as floats, interleaved (red, green): the ground's own sampler reads them while it is built
   *  (which cells lie off the board); nothing needs them afterwards. */
  distanceField(bounds: Bounds, size = 1024): { data: Float32Array; size: number } {
    // The build removes the new path entirely for Riverside, preserving its shipped bytes.
    const ease = !COMPACT_STARTUP ? this.signedField(this.easement, bounds, size) : nearbyEdgeField(this.easement, bounds, size);
    const hood = !COMPACT_STARTUP ? this.signedField(this.outlines, bounds, size) : nearbyEdgeField(this.outlines, bounds, size);
    const data = new Float32Array(size * size * 2);
    for (let k = 0; k < size * size; k++) { data[2 * k] = ease[k]!; data[2 * k + 1] = hood[k]!; }
    return { data, size };
  }
}

/** Floats as half floats (IEEE binary16, rounded to nearest), in one pass over their bits: three's DataUtils.toHalfFloat
 *  is a call per value, and the distance field's 2 M values took about a third of a second that way on a phone's CPU. */
export function halfFloats(data: Float32Array): Uint16Array<ArrayBuffer> {
  const bits = new Uint32Array(data.buffer, data.byteOffset, data.length), out = new Uint16Array(data.length);
  for (let i = 0; i < bits.length; i++) {
    const x = bits[i]!, sign = (x >>> 16) & 0x8000, e = (x >>> 23) & 0xff, m = x & 0x7fffff;
    let h: number;
    if (e === 0xff) h = 0x7c00 | (m ? 0x200 : 0); // infinity, not a number
    else if (e >= 143) h = 0x7c00; // beyond 65504: infinity
    else if (e >= 113) h = Math.min(0x7c00, (((e - 112) << 10) | (m >>> 13)) + ((m >>> 12) & 1)); // normal, rounded (a carry steps the exponent)
    else if (e >= 102) { const full = m | 0x800000, shift = 126 - e; h = (full >>> shift) + ((full >>> (shift - 1)) & 1); } // subnormal
    else h = 0;
    out[i] = sign | h;
  }
  return out;
}

/** The shaders walk at most this many edges each (40-drape-the-ortho's loop bound), laid EDGE_ROW to a texture row. */
export const MAX_EDGES = 8192, EDGE_ROW = 256;

/** Every edge of the neighbourhood's outline, then of the easement's, as [ax, ay, bx, by] texels of a float texture
 *  EDGE_ROW wide (the shaders walk them for the exact distance near an edge). Too many edges for the shaders' loop
 *  is an error here, not a wrong board there. */
export function edgeSegments(region: Region): { data: Float32Array; hoodCount: number; easementStart: number; easementCount: number; texture: DataTexture } {
  const segs: number[] = [];
  const add = (rings: readonly XY[][]) => {
    let k = 0;
    for (const ring of rings) for (let i = 0; i < ring.length; i++, k++) { const a = ring[i]!, b = ring[(i + 1) % ring.length]!; segs.push(a[0], a[1], b[0], b[1]); }
    return k;
  };
  const hoodCount = add(region.outlines), easementCount = add(region.easement);
  if (hoodCount > MAX_EDGES || easementCount > MAX_EDGES) throw new Error(`region.json: ${hoodCount} + ${easementCount} outline edges, over the shaders' ${MAX_EDGES} (simplify the outlines)`);
  const rows = Math.max(1, Math.ceil(segs.length / 4 / EDGE_ROW));
  const data = new Float32Array(rows * EDGE_ROW * 4);
  data.set(segs);
  const texture = new DataTexture(data, EDGE_ROW, rows, RGBAFormat, FloatType);
  texture.magFilter = texture.minFilter = NearestFilter;
  texture.needsUpdate = true;
  return { data, hoodCount, easementStart: hoodCount, easementCount, texture };
}
