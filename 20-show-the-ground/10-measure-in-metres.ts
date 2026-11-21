// Local east-north-up metres about the project origin. Over an 800 m box the
// equirectangular approximation is accurate to centimetres, and every other
// step (paths, the areas of proposals) speaks these metres rather than degrees.

export const M_PER_DEG_LAT = 111_320;

export interface LatLon { lat: number; lon: number }
export type XYZ = [number, number, number];

export class LocalMetres {
  readonly mPerDegLon: number;
  constructor(readonly origin: LatLon) {
    this.mPerDegLon = M_PER_DEG_LAT * Math.cos((origin.lat * Math.PI) / 180);
  }
  toLocal(lat: number, lon: number, z = 0): XYZ {
    return [(lon - this.origin.lon) * this.mPerDegLon, (lat - this.origin.lat) * M_PER_DEG_LAT, z];
  }
  toLatLon(x: number, y: number): LatLon {
    return { lat: this.origin.lat + y / M_PER_DEG_LAT, lon: this.origin.lon + x / this.mPerDegLon };
  }
}
