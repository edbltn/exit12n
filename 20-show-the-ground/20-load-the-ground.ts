// The height grids built by 10-fetch-the-ground, finest first (the 1 m inner grid
// around the easement, the 2 m grid over the neighbourhood, the 8 m context for the
// fog of war), with bilinear sampling and the cell <-> lat/lon <-> local-metre
// bookkeeping every later step relies on.
import { EXAGGERATION } from "./19-exaggerate-the-heights";
import { restoreHeightDifferences } from "./21-restore-height-differences";
import { LocalMetres, type XYZ } from "./10-measure-in-metres";
import { COMPACT_STARTUP, GROUND_DATA_URL, MissingFile, decodeInt16, fetchBinary, fetchJson, groundMetaSchema, type GroundMeta } from "./15-read-the-data-files";

export type { GroundMeta };

export class GroundGrid {
  readonly local: LocalMetres;
  constructor(readonly meta: GroundMeta, readonly heights: Float32Array) {
    if (heights.length !== meta.width * meta.height) {
      throw new Error(`heights length ${heights.length} ≠ ${meta.width}×${meta.height}`);
    }
    this.local = new LocalMetres(meta.origin);
  }

  /** A grid's metadata and heights: the int16 centimetres when the fetch step wrote them (and their
   *  `.gz` sibling), else the float32 file; stretched by the page's exaggeration (19), so everything that reads them
   *  stands on the ground as drawn. */
  static async load(metaFile = "heights.json"): Promise<GroundGrid> {
    const meta = await fetchJson(GROUND_DATA_URL + metaFile, groundMetaSchema).catch((e: unknown) => {
      if (e instanceof MissingFile) throw new Error(`${metaFile} is missing: run 10-fetch-the-ground first (00-set-up/00-start-everything.sh does)`);
      throw e;
    });
    const enc = meta.int16;
    const heights = enc
      ? decodeInt16(COMPACT_STARTUP && enc.file.endsWith(".delta.i16")
        ? restoreHeightDifferences(new Int16Array(await fetchBinary(GROUND_DATA_URL + enc.file)), meta.width)
        : new Int16Array(await fetchBinary(GROUND_DATA_URL + enc.file)), enc.scale, enc.offset, enc.noData)
      : new Float32Array(await fetchBinary(GROUND_DATA_URL + meta.heightsFile));
    return new GroundGrid(meta, EXAGGERATION.stretch(heights));
  }

  get west() { return this.meta.bbox[0]; }
  get south() { return this.meta.bbox[1]; }
  get east() { return this.meta.bbox[2]; }
  get north() { return this.meta.bbox[3]; }
  get orthoUrl() { return GROUND_DATA_URL + (this.meta.orthoWebFile ?? this.meta.orthoFile); }

  contains(lat: number, lon: number): boolean {
    return lat >= this.south && lat <= this.north && lon >= this.west && lon <= this.east;
  }
  containsLocal(x: number, y: number): boolean {
    const p = this.local.toLatLon(x, y);
    return this.contains(p.lat, p.lon);
  }

  /** The grid's box in local metres: [west, south, east, north]. */
  localBounds(): [number, number, number, number] {
    const sw = this.local.toLocal(this.south, this.west), ne = this.local.toLocal(this.north, this.east);
    return [sw[0], sw[1], ne[0], ne[1]];
  }

  /** Fractional cell coordinates (col, row) of a lat/lon; cell centres sit at integers. */
  cellOf(lat: number, lon: number): [number, number] {
    return [(lon - this.west) / this.meta.cellLonDeg - 0.5, (this.north - lat) / this.meta.cellLatDeg - 0.5];
  }
  latLonOfCell(col: number, row: number): { lat: number; lon: number } {
    return { lat: this.north - (row + 0.5) * this.meta.cellLatDeg, lon: this.west + (col + 0.5) * this.meta.cellLonDeg };
  }
  heightOfCell(col: number, row: number): number {
    const c = Math.min(this.meta.width - 1, Math.max(0, col | 0));
    const r = Math.min(this.meta.height - 1, Math.max(0, row | 0));
    return this.heights[r * this.meta.width + c]!;
  }

  /** Bilinear height at a lat/lon, clamped to the grid's edge values outside it. */
  heightAt(lat: number, lon: number): number {
    const [cf, rf] = this.cellOf(lat, lon);
    const c = Math.min(this.meta.width - 1, Math.max(0, cf));
    const r = Math.min(this.meta.height - 1, Math.max(0, rf));
    const c0 = Math.floor(c), r0 = Math.floor(r);
    const c1 = Math.min(c0 + 1, this.meta.width - 1), r1 = Math.min(r0 + 1, this.meta.height - 1);
    const fc = c - c0, fr = r - r0;
    const w = this.meta.width, h = this.heights;
    const top = h[r0 * w + c0]! * (1 - fc) + h[r0 * w + c1]! * fc;
    const bot = h[r1 * w + c0]! * (1 - fc) + h[r1 * w + c1]! * fc;
    return top * (1 - fr) + bot * fr;
  }
  /** Bilinear height at local metres. */
  heightAtLocal(x: number, y: number): number {
    const p = this.local.toLatLon(x, y);
    return this.heightAt(p.lat, p.lon);
  }

  /** Local metres of a lat/lon, z from the grid unless given. */
  toLocal(lat: number, lon: number, z?: number): XYZ {
    return this.local.toLocal(lat, lon, z ?? this.heightAt(lat, lon));
  }
  /** Local metres of a cell centre. */
  cellToLocal(col: number, row: number): XYZ {
    const { lat, lon } = this.latLonOfCell(col, row);
    return this.local.toLocal(lat, lon, this.heightOfCell(col, row));
  }
}

/** The grids finest first: heights come from the finest grid that covers the point. */
export class GroundGrids {
  constructor(readonly list: GroundGrid[]) {
    if (!list.length) throw new Error("no height grids");
  }
  static async load(): Promise<GroundGrids> {
    const inner = await GroundGrid.load();
    const files = inner.meta.coarserFiles ?? [];
    // A coarser grid the metadata names must be there: a missing one is a broken data folder.
    const coarser = await Promise.all(files.map((f) => GroundGrid.load(f)));
    return new GroundGrids([inner, ...coarser]);
  }
  /** The 1 m grid around the easement. */
  get inner(): GroundGrid { return this.list[0]!; }
  /** The finest grid covering a local point (the coarsest when none does; it clamps). */
  gridAtLocal(x: number, y: number): GroundGrid {
    return this.list.find((g) => g.containsLocal(x, y)) ?? this.list[this.list.length - 1]!;
  }
  heightAtLocal(x: number, y: number): number {
    return this.gridAtLocal(x, y).heightAtLocal(x, y);
  }
  /** Local metres of a lat/lon, z from the finest grid there unless given. */
  toLocal(lat: number, lon: number, z?: number): XYZ {
    const [x, y] = this.inner.local.toLocal(lat, lon);
    return [x, y, z ?? this.heightAtLocal(x, y)];
  }
}
