// Render a findHotspots result to PNG for eyeballing. Pure Node (no browser):
// one pixel per heat cell, north up. Line heat is blue (borderline's ink), point
// heat orange; the top 10 hotspots are drawn in black with their rank over their
// footprint outline, the rest as thin grey representatives (ranks 11–20 labelled small).

import { deflateSync } from "node:zlib";
import type { HeatGrid, Hotspot, HotspotResult } from "../05-define-the-contract";

type RGB = [number, number, number];

class Canvas {
  px: Uint8Array;
  constructor(
    public w: number,
    public h: number,
    bg: RGB,
  ) {
    this.px = new Uint8Array(w * h * 3);
    for (let i = 0; i < w * h; i++) this.px.set(bg, i * 3);
  }
  blend(x: number, y: number, c: RGB, a: number): void {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h || a <= 0) return;
    const i = (y * this.w + x) * 3;
    for (let k = 0; k < 3; k++) this.px[i + k] = Math.round(this.px[i + k]! * (1 - a) + c[k]! * a);
  }
  disc(x: number, y: number, r: number, c: RGB, a = 1): void {
    for (let dy = -Math.ceil(r); dy <= Math.ceil(r); dy++)
      for (let dx = -Math.ceil(r); dx <= Math.ceil(r); dx++) if (dx * dx + dy * dy <= r * r) this.blend(x + dx, y + dy, c, a);
  }
  line(x0: number, y0: number, x1: number, y1: number, r: number, c: RGB, a = 1): void {
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
    for (let k = 0; k <= n; k++) this.disc(x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n, r, c, a);
  }
  png(): Buffer {
    const raw = Buffer.alloc((this.w * 3 + 1) * this.h);
    for (let y = 0; y < this.h; y++) {
      raw[y * (this.w * 3 + 1)] = 0;
      Buffer.from(this.px.buffer, y * this.w * 3, this.w * 3).copy(raw, y * (this.w * 3 + 1) + 1);
    }
    const crcTable = Array.from({ length: 256 }, (_, n) => {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      return c >>> 0;
    });
    const crc = (b: Buffer) => {
      let c = 0xffffffff;
      for (const x of b) c = crcTable[(c ^ x) & 0xff]! ^ (c >>> 8);
      return (c ^ 0xffffffff) >>> 0;
    };
    const chunk = (type: string, data: Buffer) => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length);
      const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
      const c = Buffer.alloc(4);
      c.writeUInt32BE(crc(td));
      return Buffer.concat([len, td, c]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(this.w, 0);
    ihdr.writeUInt32BE(this.h, 4);
    ihdr[8] = 8;
    ihdr[9] = 2;
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", ihdr),
      chunk("IDAT", deflateSync(raw)),
      chunk("IEND", Buffer.alloc(0)),
    ]);
  }
}

// 3×5 digits, rows top to bottom.
const DIGITS = ["111101101101111", "010110010010111", "111001111100111", "111001111001111", "101101111001001", "111100111001111", "111100111101111", "111001001001001", "111101111101111", "111101111001111"];
function label(cv: Canvas, x: number, y: number, text: string, scale: number): void {
  const w = text.length * 4 * scale + scale;
  for (let dy = -scale; dy < 6 * scale; dy++) for (let dx = -scale; dx < w; dx++) cv.blend(x + dx, y + dy, [255, 255, 255], 0.85);
  [...text].forEach((ch, i) => {
    const bits = DIGITS[Number(ch)]!;
    for (let r = 0; r < 5; r++)
      for (let c = 0; c < 3; c++)
        if (bits[r * 3 + c] === "1")
          for (let sy = 0; sy < scale; sy++) for (let sx = 0; sx < scale; sx++) cv.blend(x + (i * 4 + c) * scale + sx, y + r * scale + sy, [0, 0, 0], 1);
  });
}

export function render(result: HotspotResult, topK = 10): Buffer {
  const heat: HeatGrid = result.heat;
  const cv = new Canvas(heat.width, heat.height, [247, 247, 245]);
  const toPx = (x: number, y: number): [number, number] => [(x - heat.originX) / heat.cellM - 0.5, heat.height - 1 - ((y - heat.originY) / heat.cellM - 0.5)];
  for (let row = 0; row < heat.height; row++) {
    for (let col = 0; col < heat.width; col++) {
      const i = row * heat.width + col;
      const y = heat.height - 1 - row;
      const la = 1 - Math.exp(-heat.lineScale * Math.pow(heat.line[i]!, heat.exposureGamma));
      const pa = 1 - Math.exp(-heat.pointScale * Math.pow(heat.point[i]!, heat.exposureGamma));
      cv.blend(col, y, [37, 99, 235], la * 0.85);
      cv.blend(col, y, [234, 88, 12], pa * 0.85);
    }
  }
  const draw = (h: Hotspot, top: boolean) => {
    const ink: RGB = top ? [0, 0, 0] : [150, 150, 150];
    const fp = top ? h.footprint.map(([x, y]) => toPx(x, y)) : [];
    for (let k = 0; k < fp.length; k++) {
      const [x0, y0] = fp[k]!;
      const [x1, y1] = fp[(k + 1) % fp.length]!;
      cv.line(x0, y0, x1, y1, 0.5, ink, 0.6);
    }
    const r = Math.max(1, h.representative.widthM / heat.cellM / 2);
    if (h.kind === "line") {
      const p = h.representative.coords.map(([x, y]) => toPx(x, y));
      for (let k = 1; k < p.length; k++) cv.line(p[k - 1]![0], p[k - 1]![1], p[k]![0], p[k]![1], top ? Math.max(1.5, r) : 0.5, ink, top ? 0.9 : 0.5);
    } else {
      const [x, y] = toPx(h.representative.coords[0]![0], h.representative.coords[0]![1]);
      const rr = Math.max(3, r);
      if (h.representative.shape === "square") {
        cv.line(x - rr, y - rr, x + rr, y - rr, 1, ink);
        cv.line(x + rr, y - rr, x + rr, y + rr, 1, ink);
        cv.line(x + rr, y + rr, x - rr, y + rr, 1, ink);
        cv.line(x - rr, y + rr, x - rr, y - rr, 1, ink);
      } else {
        for (let k = 0; k < 64; k++) {
          const a0 = (k / 64) * 2 * Math.PI;
          const a1 = ((k + 1) / 64) * 2 * Math.PI;
          cv.line(x + Math.cos(a0) * rr, y + Math.sin(a0) * rr, x + Math.cos(a1) * rr, y + Math.sin(a1) * rr, 1, ink);
        }
      }
    }
  };
  const ranked = result.hotspots;
  for (const h of ranked.slice(topK).reverse()) draw(h, false);
  for (const h of ranked.slice(0, topK).reverse()) draw(h, true);
  // Ranks 11–20 get small labels too, so every band that reads as hot has a visible rank.
  for (const h of ranked.slice(topK, 2 * topK)) {
    const [x, y] = toPx(h.center[0], h.center[1]);
    label(cv, x + 4, y - 12, String(h.rank), 2);
  }
  for (const h of ranked.slice(0, topK)) {
    const [x, y] = toPx(h.center[0], h.center[1]);
    label(cv, x + 6, y - 18, String(h.rank), 3);
  }
  return cv.png();
}
