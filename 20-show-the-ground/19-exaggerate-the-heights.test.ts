import { describe, expect, it } from "vitest";
import { EXIT12N_EXAGGERATION, Exaggeration, contoursOf, exaggerationOf } from "./19-exaggerate-the-heights";
import { GroundGrid } from "./20-load-the-ground";
import { liftTheScan } from "./55-raise-the-structures";
import { decodeTile, liftTheTile } from "./44-lay-the-streets";
import type { GroundMeta } from "./15-read-the-data-files";

const meta = (w: number, h: number): GroundMeta => ({
  origin: { lat: 40.81765, lon: -73.961037 }, bbox: [-73.9611, 40.8176, -73.9609, 40.8177], width: w, height: h,
  cellLonDeg: 0.0002 / w, cellLatDeg: 0.0001 / h, heightsFile: "h.f32",
} as unknown as GroundMeta);

describe("the exaggeration", () => {
  it("is Exit 12N's modest stretch, for every area unless its file says otherwise (parity: Riverside too)", () => {
    expect(EXIT12N_EXAGGERATION).toBeGreaterThanOrEqual(1.3);
    expect(EXIT12N_EXAGGERATION).toBeLessThanOrEqual(1.6);
    expect(exaggerationOf(null)).toBe(EXIT12N_EXAGGERATION);
    expect(exaggerationOf({})).toBe(EXIT12N_EXAGGERATION);
    expect(exaggerationOf({ verticalExaggeration: 1.2 })).toBe(1.2);
  });
  it("draws contours on every area unless its file turns them off (parity: Riverside too)", () => {
    expect(contoursOf(null)).toBe(true);
    expect(contoursOf({})).toBe(true);
    expect(contoursOf({ contours: false })).toBe(false);
    expect(contoursOf({ contours: true })).toBe(true);
  });
  it("stretches heights about the datum and gives them back", () => {
    const e = new Exaggeration(1.5);
    expect(e.shown(0)).toBe(0);
    expect(e.shown(10)).toBe(15);
    expect(e.trueOf(15)).toBeCloseTo(10, 9);
    // a thing standing on ground 10 m up moves up by what its ground moved
    expect(e.liftOnShown(15)).toBeCloseTo(5, 9);
  });
  it("leaves a grid untouched at 1", () => {
    const h = new Float32Array([1, 2, 3, 4]);
    new Exaggeration(1).stretch(h);
    expect([...h]).toEqual([1, 2, 3, 4]);
  });
});

describe("what stands on the ground stays on it", () => {
  const e = new Exaggeration(1.5);
  const trueHeights = new Float32Array([10, 10, 20, 20]);
  const grid = new GroundGrid(meta(2, 2), e.stretch(Float32Array.from(trueHeights)));
  const shownAt = (x: number, y: number) => grid.heightAtLocal(x, y);
  const lift = (x: number, y: number) => e.liftOnShown(shownAt(x, y));

  it("a grid read gives the stretched height and the true one back", () => {
    const [x, y] = grid.local.toLocal(40.81765, -73.961);
    const shown = grid.heightAtLocal(x, y);
    expect(e.trueOf(shown)).toBeGreaterThanOrEqual(10);
    expect(e.trueOf(shown)).toBeLessThanOrEqual(20);
    expect(shown).toBeCloseTo(e.shown(e.trueOf(shown)), 6);
  });

  it("a scanned tree on the true ground stands on the stretched ground; a deck keeps its clearance", () => {
    const [x, y] = grid.local.toLocal(40.81765, -73.961);
    const ground = e.trueOf(shownAt(x, y));
    const scan = {
      box: null, lines: [],
      trees: [[x, y, ground, 12, 4, 10, "Quercus"]] as never,
      lod2: { xyz: new Float32Array([x, y, ground, x, y, ground + 9]), spans: [{ offset: 0, count: 2, roofCount: 0 }] },
      decks: [{ ring: [[x, y], [x + 1, y], [x + 1, y + 1]], z: [ground + 6, ground + 6, ground + 6], kind: "bridge" }] as never,
      piers: [{ ring: [[x, y], [x + 1, y], [x + 1, y + 1]], z: ground + 2, kind: "pier" }] as never,
    };
    liftTheScan(scan as never, lift);
    const t = (scan.trees as unknown as number[][])[0]!;
    expect(t[2]).toBeCloseTo(shownAt(x, y), 4);
    expect(scan.lod2.xyz[2]).toBeCloseTo(shownAt(x, y), 4);
    expect(scan.lod2.xyz[5]! - scan.lod2.xyz[2]!).toBeCloseTo(9, 4); // a building keeps its true height
    const d = (scan.decks as unknown as { z: number[] }[])[0]!;
    expect(d.z[0]! - shownAt(x, y)).toBeCloseTo(6, 3); // the clearance under a deck is true
    const p = (scan.piers as unknown as { z: number }[])[0]!;
    expect(p.z - (ground + 2)).toBeCloseTo(lift(x + 2 / 3, y + 1 / 3), 4); // a pier moves with the ground under its middle
  });

  it("a street tile's vertices move with the ground under them", () => {
    const [x, y] = grid.local.toLocal(40.81765, -73.961);
    const ground = e.trueOf(shownAt(x, y));
    const tile = { origin: [x, y, ground] as [number, number, number], vertexOffset: 0, vertexCount: 1, indexOffset: 0, indexCount: 0 };
    const vertices = new Int16Array([0, 0, 5, 1]); // 5 cm over the true ground
    const before = decodeTile(tile as never, vertices, new Uint16Array(0)).position[1]!;
    expect(before).toBeCloseTo(ground + 0.05, 4);
    liftTheTile(tile as never, vertices, lift);
    const after = decodeTile(tile as never, vertices, new Uint16Array(0)).position[1]!;
    expect(after - shownAt(x, y)).toBeCloseTo(0.05, 2);
  });
});
