import { describe, expect, it } from "vitest";
import { Matrix4, Quaternion, Vector3 } from "three";
import { drapeCellM, drapeOnGround, footprintGrid, insideRing, openRing, slabGeometry, type XY } from "./54-shape-the-slabs";

const square: XY[] = [[0, 0], [10, 0], [10, 10], [0, 10]];

describe("slabGeometry", () => {
  it("closes a ring into caps and sides between per-vertex bottoms and tops", () => {
    const ring: XY[] = [...square, [0, 0]]; // a closing duplicate is dropped
    const geo = slabGeometry(ring, [5, 6, 7, 8, 5], [4, 5, 6, 7, 4]);
    const pos = geo.getAttribute("position");
    expect(pos.count / 3).toBe(2 * 2 + 4 * 2); // two caps of 2 triangles, 4 sides of 2
    let maxY = -Infinity, minY = Infinity;
    for (let i = 0; i < pos.count; i++) { maxY = Math.max(maxY, pos.getY(i)); minY = Math.min(minY, pos.getY(i)); }
    expect(maxY).toBe(8);
    expect(minY).toBe(4);
    // north is -z in the scene
    let minZ = Infinity;
    for (let i = 0; i < pos.count; i++) minZ = Math.min(minZ, pos.getZ(i));
    expect(minZ).toBe(-10);
  });
});

describe("rings", () => {
  it("drops the closing duplicate with its value", () => {
    expect(openRing([...square, [0, 0]], [1, 2, 3, 4, 1])).toEqual({ ring: square, values: [1, 2, 3, 4] });
    expect(openRing(square).ring).toBe(square);
  });
  it("tests points in rings", () => {
    expect(insideRing(5, 5, square)).toBe(true);
    expect(insideRing(15, 5, square)).toBe(false);
  });
});

describe("footprintGrid and drapeOnGround (a soft area lying on the hill)", () => {
  const plane = (x: number) => 0.1 * x;
  const ys = (geo: import("three").BufferGeometry) => { const p = geo.getAttribute("position"); return Array.from({ length: p.count }, (_, i) => [p.getX(i), p.getY(i), p.getZ(i)] as const); };
  const triangles = (geo: import("three").BufferGeometry) => (geo.index ? geo.index.count : geo.getAttribute("position").count) / 3;

  it("lays a 10 m square on 1 m cells over z = 0.1·x: every vertex on that plane, 2 triangles a cell", () => {
    const geo = drapeOnGround(footprintGrid("square", 10, 1), plane, 0);
    expect(triangles(geo)).toBe(200);
    for (const [x, y] of ys(geo)) expect(Math.abs(y - plane(x))).toBeLessThan(0.001);
    expect(geo.getAttribute("normal")).toBeTruthy();
  });
  it("lifts it by the lift, and follows the plane wherever the object stands and however it is turned", () => {
    const place = new Matrix4().compose(new Vector3(100, 3, -40), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -0.6), new Vector3(1, 1, 1));
    const geo = drapeOnGround(footprintGrid("square", 10, 1), plane, 0.08, place);
    for (const [x, y, z] of ys(geo)) {
      const w = new Vector3(x, y, z).applyMatrix4(place);
      expect(Math.abs(w.y - (plane(w.x) + 0.08))).toBeLessThan(0.001);
    }
  });
  it("keeps a disc's radius, its triangles about 1 m across", () => {
    const geo = drapeOnGround(footprintGrid("circle", 24, 1), plane, 0);
    let rim = 0;
    for (const [x, y, z] of ys(geo)) {
      rim = Math.max(rim, Math.hypot(x, z));
      expect(Math.abs(y - plane(x))).toBeLessThan(0.001);
    }
    expect(rim).toBeCloseTo(12, 4);
    // every triangle used once round, facing up: on flat ground every normal points up
    const flat = drapeOnGround(footprintGrid("circle", 24, 1), () => 0, 0), n = flat.getAttribute("normal");
    for (let i = 0; i < n.count; i++) expect(n.getY(i)).toBeGreaterThan(0.999);
    // and they tile the disc: no gap, no overlap (their signed areas, seen from above, sum to the disc's)
    const p = flat.getAttribute("position"), ix = flat.index!;
    let area = 0;
    for (let k = 0; k < ix.count; k += 3) {
      const [a, b, c] = [ix.getX(k), ix.getX(k + 1), ix.getX(k + 2)];
      const cross = (p.getX(b) - p.getX(a)) * (p.getZ(c) - p.getZ(a)) - (p.getZ(b) - p.getZ(a)) * (p.getX(c) - p.getX(a));
      expect(cross).toBeLessThan(0); // facing up (+y) in a frame whose z points south
      area -= cross / 2;
    }
    expect(area / (Math.PI * 144)).toBeGreaterThan(0.99);
    expect(area / (Math.PI * 144)).toBeLessThan(1.0001);
    const sq = drapeOnGround(footprintGrid("square", 10, 1), () => 0, 0).getAttribute("normal");
    for (let i = 0; i < sq.count; i++) expect(sq.getY(i)).toBeGreaterThan(0.999);
    const expected = (2 * Math.PI * 12 * 12) / 1; // two triangles a square metre
    expect(triangles(geo)).toBeGreaterThan(expected * 0.8);
    expect(triangles(geo)).toBeLessThan(expected * 1.2);
  });
  it("chooses cells so a 30 m disc stays near 700 triangles, and never finer than 1 m", () => {
    expect(drapeCellM(6)).toBe(1);
    expect(triangles(footprintGrid("circle", 30, drapeCellM(30)))).toBeLessThan(800);
  });
});
