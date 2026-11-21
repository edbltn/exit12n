import { describe, expect, it } from "vitest";
import { DEFAULT_OPTIONS } from "./05-define-the-contract";
import { weighSubmissions } from "./10-weigh-submissions";
import { newFootprint, stampAll, stampFootprint } from "./20-stamp-footprints";
import { ln, pt } from "./check-it-works/10-build-test-submissions";

const box = { minX: -20, minY: -20, maxX: 40, maxY: 20 };
const o = { ...DEFAULT_OPTIONS, bounds: box };

/** Covered cells of item 0 as centre coordinates. */
function cells(subs: Parameters<typeof weighSubmissions>[0]) {
  const { items } = weighSubmissions(subs, o);
  const st = stampAll(items, o);
  const { originX, originY, cellM, width } = st.frame;
  const out: [number, number][] = [];
  for (let e = st.itemStart[0]!; e < st.itemStart[1]!; e++) {
    const i = st.cellOf[e]!;
    out.push([originX + ((i % width) + 0.5) * cellM, originY + (Math.floor(i / width) + 0.5) * cellM]);
  }
  return { out, st };
}

/** The area item 0 covers: its footprint stamped alone, each cell's coverage times the cell's area. */
function coveredArea(items: ReturnType<typeof weighSubmissions>["items"]): number {
  const st = stampAll(items, o);
  const fp = newFootprint(st.frame.width * st.frame.height);
  stampFootprint(fp, st.frame, items[0]!);
  let sum = 0;
  for (let k = 0; k < fp.n; k++) sum += fp.scratch[fp.cells[k]!]!;
  return sum * st.frame.cellM * st.frame.cellM;
}

describe("stamp footprints", () => {
  it("stamps a dot's disc within one cell of its true edge, and keeps the reference heat in total", () => {
    const { out, st } = cells([pt("d", 0.3, 0.2, { widthM: 10 })]);
    for (const [x, y] of out) expect(Math.hypot(x - 0.3, y - 0.2)).toBeLessThan(5 + 0.71);
    const inside = [];
    for (let x = -4.5; x <= 4.5; x++) for (let y = -4.5; y <= 4.5; y++) if (Math.hypot(x - 0.3, y - 0.2) < 5 - 0.71) inside.push([x, y]);
    for (const [x, y] of inside) expect(out.some(([a, b]) => a === x && b === y), `${x},${y}`).toBe(true);
    let total = 0;
    for (const v of st.point) total += v;
    expect(total).toBeCloseTo(Math.PI, 4); // a 2 m brush's area: every submission adds the same heat
  });

  it("stamps a square exactly and a path as its buffered line, by the same function", () => {
    const sq = cells([pt("s", 0, 0, { widthM: 6, shape: "square" })]).out;
    expect(sq.length).toBe(36);
    for (const [x, y] of sq) expect(Math.max(Math.abs(x), Math.abs(y))).toBeLessThan(3);
    const turned = cells([{ ...pt("r", 0, 0, { widthM: 6, shape: "square" }), rotationDeg: 45 }]).out;
    for (const [x, y] of turned) expect(Math.abs(x) + Math.abs(y)).toBeLessThan(3 * Math.SQRT2 + 1); // a diamond now
    expect(turned.some(([x, y]) => Math.abs(x) < 1 && Math.abs(y) > 3)).toBe(true);
    expect(turned.some(([x, y]) => Math.abs(x) > 2.4 && Math.abs(y) > 2.4)).toBe(false);
    const { out, st } = cells([ln("p", 0, 0, 20, 0, { widthM: 4 })]);
    for (const [x, y] of out) { expect(Math.abs(y)).toBeLessThan(2 + 0.5); expect(x).toBeGreaterThan(-0.5); expect(x).toBeLessThan(20.5); }
    for (let x = 0.5; x < 20; x++) for (const y of [-1.5, -0.5, 0.5, 1.5]) expect(out.some(([a, b]) => a === x && b === y)).toBe(true);
    // a path's heat is weight × reference width / width per covered cell: 2 m / 4 m
    expect(Math.max(...st.line)).toBeCloseTo(0.5, 5);
  });

  it("stamps a rectangle (a square with a length) as its whole footprint: a 4 × 8 covers 32 m², turned or not", () => {
    const rect = { ...pt("r", 0.25, 0.25, { widthM: 4, shape: "square" }), lengthM: 8 };
    const { out } = cells([rect]);
    for (const [x, y] of out) { expect(Math.abs(x - 0.25)).toBeLessThan(2 + 0.5); expect(Math.abs(y - 0.25)).toBeLessThan(4 + 0.5); }
    expect(out.some(([x, y]) => Math.abs(x) < 1 && Math.abs(y) > 3)).toBe(true); // along its length, north and south
    expect(out.some(([x]) => Math.abs(x - 0.25) > 2.5)).toBe(false);
    // its covered area: Σ cover × cell area = 32 m², unturned, a quarter turned (its length east-west), and at 30°
    for (const rotationDeg of [0, 90, 30]) {
      const { items } = weighSubmissions([{ ...rect, rotationDeg }], o);
      expect(coveredArea(items), `${rotationDeg}°`).toBeCloseTo(32, 0);
    }
    const quarter = cells([{ ...rect, rotationDeg: 90 }]).out;
    for (const [x, y] of quarter) { expect(Math.abs(x - 0.25)).toBeLessThan(4 + 0.5); expect(Math.abs(y - 0.25)).toBeLessThan(2 + 0.5); }
  });

  it("keeps coverage as CSR by cell: every entry once, items in order", () => {
    const { items } = weighSubmissions([pt("a", 0, 0, { widthM: 4 }), pt("b", 1, 0, { widthM: 4 }), ln("c", -5, 0, 5, 0)], o);
    const st = stampAll(items, o);
    expect(st.cellStart[st.cellStart.length - 1]).toBe(st.cellOf.length);
    expect(st.entryItem.length).toBe(st.cellOf.length);
    const cell = st.cellOf[st.itemStart[0]!]!; // a cell of a, also under b and c
    const here = Array.from(st.entryItem.subarray(st.cellStart[cell]!, st.cellStart[cell + 1]!));
    expect(here).toEqual([...here].sort((x, y) => x - y));
  });
});
