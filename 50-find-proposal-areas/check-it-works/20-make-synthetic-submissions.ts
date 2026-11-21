// Seeded synthetic submissions for the tests and the demo PNGs: point crowds
// around random centres and line crowds along random corridors, plus scattered
// noise, in an 800 m box around the origin. Same seed, same dataset.

import type { Submission, XYZ } from "../05-define-the-contract";

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15)!, 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SyntheticOptions {
  points: number;
  lines: number;
  /** Half-size of the square box, metres. */
  halfBoxM?: number;
  /** Fraction of submissions scattered at random rather than in a crowd. */
  noise?: number;
  people?: number;
}

export interface SyntheticTruth {
  pointCenters: { x: number; y: number }[];
  corridors: XYZ[][];
}

const POINT_TYPES = [
  { typeId: "street-tree", shape: "circle" as const, w: [1.5, 6], color: "#2e7d32" },
  { typeId: "bench", shape: "square" as const, w: [1.5, 2.5], color: "#8d6e63" },
  { typeId: "plaza", shape: "circle" as const, w: [8, 25], color: "#f9a825" },
];
const LINE_TYPES = [
  { typeId: "bike-lane", w: [1.5, 2.5], color: "#00a651" },
  { typeId: "wider-sidewalk", w: [2.5, 4], color: "#9e9e9e" },
  { typeId: "pedestrian-street", w: [6, 12], color: "#ff7043" },
];

function gauss(rand: () => number): number {
  const u = Math.max(rand(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

function surfaceZ(x: number, y: number): number {
  // A gentle made-up slope with a bump, so z is not constant.
  return 10 + 0.03 * x + 6 * Math.exp(-((x - 100) ** 2 + (y + 50) ** 2) / 20000);
}

function densify(path: [number, number][], stepM: number): XYZ[] {
  const out: XYZ[] = [];
  for (let i = 0; i < path.length - 1; i++) {
    const [x0, y0] = path[i]!;
    const [x1, y1] = path[i + 1]!;
    const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / stepM));
    for (let k = 0; k < n; k++) {
      const x = x0 + ((x1 - x0) * k) / n;
      const y = y0 + ((y1 - y0) * k) / n;
      out.push([x, y, surfaceZ(x, y)]);
    }
  }
  const [x, y] = path[path.length - 1]!;
  out.push([x, y, surfaceZ(x, y)]);
  return out;
}

/** A point along a polyline at fraction t of its length. */
function along(path: [number, number][], t: number): [number, number] {
  const lens: number[] = [];
  let total = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const l = Math.hypot(path[i + 1]![0] - path[i]![0], path[i + 1]![1] - path[i]![1]);
    lens.push(l);
    total += l;
  }
  let d = t * total;
  for (let i = 0; i < lens.length; i++) {
    if (d <= lens[i]! || i === lens.length - 1) {
      const f = lens[i]! > 0 ? Math.min(1, d / lens[i]!) : 0;
      return [path[i]![0] + (path[i + 1]![0] - path[i]![0]) * f, path[i]![1] + (path[i + 1]![1] - path[i]![1]) * f];
    }
    d -= lens[i]!;
  }
  return path[path.length - 1]!;
}

/** The sub-path of `path` between fractions a < b. */
function slice(path: [number, number][], a: number, b: number): [number, number][] {
  const lens: number[] = [0];
  for (let i = 0; i < path.length - 1; i++) {
    lens.push(lens[i]! + Math.hypot(path[i + 1]![0] - path[i]![0], path[i + 1]![1] - path[i]![1]));
  }
  const total = lens[lens.length - 1]!;
  const out: [number, number][] = [along(path, a)];
  for (let i = 1; i < path.length - 1; i++) {
    const f = lens[i]! / total;
    if (f > a && f < b) out.push(path[i]!);
  }
  out.push(along(path, b));
  return out;
}

export function makeSyntheticSubmissions(
  seed: number,
  opts: SyntheticOptions,
): { subs: Submission[]; truth: SyntheticTruth } {
  const rand = mulberry32(seed * 7919 + 17);
  const half = opts.halfBoxM ?? 400;
  const noise = opts.noise ?? 0.1 + 0.2 * rand();
  const nPeople = opts.people ?? 200 + Math.floor(rand() * 400);
  const people = (i: number) => `u${seed}-${i}`;
  const pickPerson = () => people(Math.floor(rand() * nPeople));
  const uni = (lo: number, hi: number) => lo + (hi - lo) * rand();
  const subs: Submission[] = [];
  let createdAt = 1_760_000_000_000 + seed * 1000;

  const votes = (author: string) => {
    const n = Math.floor(rand() * rand() * 8);
    const vs: Submission["votes"] = [];
    for (let i = 0; i < n; i++) {
      const voterId = pickPerson();
      if (voterId === author) continue;
      vs.push({ voterId, dir: rand() < 0.8 ? 1 : -1 });
    }
    return vs;
  };

  // Crowd popularity: a few big crowds, many small ones.
  const popularity = (k: number) => {
    const w = Array.from({ length: k }, () => Math.pow(rand(), 2) + 0.05);
    const s = w.reduce((a, b) => a + b, 0);
    return w.map((v) => v / s);
  };
  const pickIndex = (w: number[]) => {
    let r = rand();
    for (let i = 0; i < w.length; i++) {
      r -= w[i]!;
      if (r <= 0) return i;
    }
    return w.length - 1;
  };

  const kP = 5 + Math.floor(rand() * 10);
  const pointCenters = Array.from({ length: kP }, () => ({ x: uni(-half * 0.9, half * 0.9), y: uni(-half * 0.9, half * 0.9) }));
  const pointPop = popularity(kP);
  const pointSpread = uni(1.5, 7);
  for (let i = 0; i < opts.points; i++) {
    const t = POINT_TYPES[Math.floor(rand() * POINT_TYPES.length)]!;
    let x: number;
    let y: number;
    if (rand() < noise) {
      x = uni(-half, half);
      y = uni(-half, half);
    } else {
      const c = pointCenters[pickIndex(pointPop)]!;
      x = c.x + gauss(rand) * pointSpread;
      y = c.y + gauss(rand) * pointSpread;
    }
    const authorId = pickPerson();
    subs.push({
      id: `s${seed}-p${i}`,
      kind: "point",
      typeId: t.typeId,
      widthM: uni(t.w[0]!, t.w[1]!),
      shape: t.shape,
      color: t.color,
      coords: [[x, y, surfaceZ(x, y)]],
      authorId,
      votes: votes(authorId),
      createdAt: createdAt++,
    });
  }

  const kL = 5 + Math.floor(rand() * 10);
  const corridors2d: [number, number][][] = [];
  for (let c = 0; c < kL; c++) {
    const len = uni(80, 350);
    const n = 1 + Math.floor(rand() * 3);
    let x = uni(-half * 0.7, half * 0.7);
    let y = uni(-half * 0.7, half * 0.7);
    let heading = uni(0, 2 * Math.PI);
    const path: [number, number][] = [[x, y]];
    for (let k = 0; k < n; k++) {
      heading += uni(-0.6, 0.6);
      x += Math.cos(heading) * (len / n);
      y += Math.sin(heading) * (len / n);
      path.push([x, y]);
    }
    corridors2d.push(path);
  }
  const linePop = popularity(kL);
  const lineJitter = uni(0.5, 3);
  for (let i = 0; i < opts.lines; i++) {
    const t = LINE_TYPES[Math.floor(rand() * LINE_TYPES.length)]!;
    let path: [number, number][];
    if (rand() < noise) {
      const x0 = uni(-half, half);
      const y0 = uni(-half, half);
      const h = uni(0, 2 * Math.PI);
      const l = uni(40, 250);
      path = [[x0, y0], [x0 + Math.cos(h) * l, y0 + Math.sin(h) * l]];
    } else {
      const corridor = corridors2d[pickIndex(linePop)]!;
      const a = uni(0, 0.2);
      const b = uni(0.8, 1);
      const off = gauss(rand) * lineJitter;
      const sub = slice(corridor, a, b);
      // Offset sideways by `off` metres, using the first-to-last direction.
      const dx = sub[sub.length - 1]![0] - sub[0]![0];
      const dy = sub[sub.length - 1]![1] - sub[0]![1];
      const l = Math.hypot(dx, dy) || 1;
      path = sub.map(([px, py]) => [px - (dy / l) * off, py + (dx / l) * off] as [number, number]);
      if (rand() < 0.5) path.reverse();
    }
    const authorId = pickPerson();
    const coords = densify(path, 2).map(([px, py, pz]) => [px + gauss(rand) * 0.3, py + gauss(rand) * 0.3, pz] as XYZ);
    subs.push({
      id: `s${seed}-l${i}`,
      kind: "line",
      typeId: t.typeId,
      widthM: uni(t.w[0]!, t.w[1]!),
      color: t.color,
      coords,
      waypoints: [coords[0]!, coords[coords.length - 1]!],
      authorId,
      votes: votes(authorId),
      createdAt: createdAt++,
    });
  }

  const corridors = corridors2d.map((p) => densify(p, 5));
  return { subs, truth: { pointCenters, corridors } };
}

/** Fisher-Yates with its own seed, for the shuffle tests. */
export function shuffled<T>(xs: T[], seed: number): T[] {
  const rand = mulberry32(seed);
  const out = xs.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}
