// The three study areas, from region.json (built by 10-fetch-the-ground):
//   tier 0  the easement: within bufferM of the Exit 12N ramps. Full colour; drawing and voting.
//   tier 1  the neighbourhood: Riverside Park north of W 96th St, Morningside Heights,
//           Manhattanville-West Harlem and the Hudson to the state line. Slightly greyed;
//           drawing and voting.
//   tier 2  everything else: the fog of war; drawing is refused.
// Two distance fields drive the shading: metres to the ramps, and signed metres to the
// neighbourhood's outline (negative inside).
import { DataTexture, FloatType, LinearFilter, RGFormat } from "three";
import type { GroundGrid } from "./20-load-the-ground";
import { GROUND_DATA_URL, fetchJson, regionFileSchema, type Bounds, type Landmark, type RegionFile, type XY } from "./15-read-the-data-files";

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

export class Region {
  constructor(
    /** The ramp centrelines (local metres). */
    readonly ramp: XY[][],
    /** The easement: this far from the ramps. */
    readonly bufferM: number,
    /** The neighbourhood's outline(s), local metres. */
    readonly outlines: XY[][],
    readonly landmarks: Landmark[] = [],
  ) {}

  static fromFile(f: RegionFile): Region {
    return new Region(f.easement.ramp, f.easement.bufferM, f.neighbourhood.outlines, f.landmarks ?? []);
  }

  /** region.json next to the grids; data from before the three areas names none, and then the whole
   *  inner grid is the easement. A region file the metadata names must be there. */
  static async load(grid: GroundGrid): Promise<Region> {
    const file = grid.meta.regionFile;
    if (file) return Region.fromFile(await fetchJson(GROUND_DATA_URL + file, regionFileSchema));
    console.warn("heights.json names no region file; the whole inner grid is editable (re-run 10-fetch-the-ground)");
    const [w, s, e, n] = grid.localBounds();
    return new Region([[[w, (s + n) / 2], [e, (s + n) / 2]]], Math.max(e - w, n - s), [[[w, s], [e, s], [e, n], [w, n]]]);
  }

  /** Plan distance (m) from a local point to the nearest ramp segment. */
  distance(x: number, y: number): number {
    let best = Infinity;
    for (const line of this.ramp) best = Math.min(best, distanceToPolyline(x, y, line));
    return best;
  }
  /** 0 = the easement, 1 = the neighbourhood, 2 = outside. */
  tierAt(x: number, y: number): Tier {
    if (this.distance(x, y) <= this.bufferM) return 0;
    return insideRings(x, y, this.outlines) ? 1 : 2;
  }
  /** Drawing and voting are allowed in the easement and the neighbourhood. */
  contains(x: number, y: number): boolean { return this.tierAt(x, y) < 2; }

  /** Bounding box of the easement (the ramps plus the buffer), local metres. */
  easementBounds(): Bounds {
    let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
    for (const line of this.ramp) for (const [x, y] of line) { w = Math.min(w, x); s = Math.min(s, y); e = Math.max(e, x); n = Math.max(n, y); }
    return [w - this.bufferM, s - this.bufferM, e + this.bufferM, n + this.bufferM];
  }
  /** Bounding box of everything drawable (the neighbourhood, which holds the easement), local metres. */
  bounds(): Bounds {
    let [w, s, e, n] = this.easementBounds();
    for (const ring of this.outlines) for (const [x, y] of ring) { w = Math.min(w, x); s = Math.min(s, y); e = Math.max(e, x); n = Math.max(n, y); }
    return [w, s, e, n];
  }
  /** The easement's centre, for the default camera. */
  centre(): XY {
    const [w, s, e, n] = this.easementBounds();
    return [(w + e) / 2, (s + n) / 2];
  }

  /** Signed metres to the neighbourhood's outline (negative inside) on a size² grid over `bounds`,
   *  clamped to ±clampM. Segments are bucketed so each texel only looks at nearby edges. */
  neighbourhoodField(bounds: Bounds, size: number, clampM = 400): Float32Array {
    const [w, s, e, n] = bounds;
    const dx = (e - w) / size, dy = (n - s) / size;
    const segs: number[][] = [];
    for (const ring of this.outlines) for (let i = 0; i < ring.length; i++) { const a = ring[i]!, b = ring[(i + 1) % ring.length]; segs.push([a[0], a[1], b![0], b![1]]); }
    const B = 32, bw = (e - w) / B, bh = (n - s) / B;
    const buckets: number[][] = Array.from({ length: B * B }, () => []);
    segs.forEach(([ax, ay, bx, by], k) => {
      const i0 = Math.max(0, Math.floor((Math.min(ax!, bx!) - clampM - w) / bw)), i1 = Math.min(B - 1, Math.floor((Math.max(ax!, bx!) + clampM - w) / bw));
      const j0 = Math.max(0, Math.floor((Math.min(ay!, by!) - clampM - s) / bh)), j1 = Math.min(B - 1, Math.floor((Math.max(ay!, by!) + clampM - s) / bh));
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) buckets[j * B + i]!.push(k);
    });
    const out = new Float32Array(size * size);
    for (let j = 0; j < size; j++) {
      const y = s + (j + 0.5) * dy;
      // inside/outside along the row: the x where each edge crosses it, then even-odd
      const xs: number[] = [];
      for (const [ax, ay, bx, by] of segs) if ((ay! > y) !== (by! > y)) xs.push(ax! + ((y - ay!) * (bx! - ax!)) / (by! - ay!));
      xs.sort((a, b) => a - b);
      let c = 0;
      for (let i = 0; i < size; i++) {
        const x = w + (i + 0.5) * dx;
        while (c < xs.length && xs[c]! < x) c++;
        let d = clampM;
        for (const k of buckets[Math.min(B - 1, Math.floor((y - s) / bh)) * B + Math.min(B - 1, Math.floor((x - w) / bw))]!) {
          const [ax, ay, bx, by] = segs[k]! as [number, number, number, number];
          const ex = bx - ax, ey = by - ay, l2 = ex * ex + ey * ey;
          const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * ex + (y - ay) * ey) / l2));
          d = Math.min(d, Math.hypot(x - (ax + t * ex), y - (ay + t * ey)));
        }
        out[j * size + i] = c % 2 === 1 ? -d : d;
      }
    }
    return out;
  }

  /** The shaders' distance texture over `bounds`: red = metres to the ramps, green = signed metres to
   *  the neighbourhood's outline (negative inside). 512² over the neighbourhood is ~7 m a texel; the
   *  shading ramps over 30 m and more, and both fields interpolate linearly. */
  distanceTexture(bounds: Bounds, size = 512): DataTexture {
    const [w, s, e, n] = bounds;
    const hood = this.neighbourhoodField(bounds, size);
    const data = new Float32Array(size * size * 2);
    for (let j = 0; j < size; j++) {
      const y = s + ((j + 0.5) / size) * (n - s);
      for (let i = 0; i < size; i++) {
        const x = w + ((i + 0.5) / size) * (e - w);
        data[(j * size + i) * 2] = this.distance(x, y);
        data[(j * size + i) * 2 + 1] = hood[j * size + i]!;
      }
    }
    const tex = new DataTexture(data, size, size, RGFormat, FloatType);
    tex.magFilter = tex.minFilter = LinearFilter;
    tex.needsUpdate = true;
    return tex;
  }
}
