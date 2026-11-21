// Tiny builders for hand-made test submissions.

import type { Shape, Submission, Vote, XYZ } from "../05-define-the-contract";

let clock = 1_000;

export function pt(
  id: string,
  x: number,
  y: number,
  o: { widthM?: number; shape?: Shape; typeId?: string; authorId?: string; votes?: Vote[]; createdAt?: number } = {},
): Submission {
  return {
    id,
    kind: "point",
    typeId: o.typeId ?? "street-tree",
    widthM: o.widthM ?? 2,
    shape: o.shape ?? "circle",
    color: "#2e7d32",
    coords: [[x, y, 0]],
    authorId: o.authorId ?? `author-${id}`,
    votes: o.votes ?? [],
    createdAt: o.createdAt ?? clock++,
  };
}

/** A straight line from (x0, y0) to (x1, y1), densified every `stepM`. */
export function ln(
  id: string,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  o: { widthM?: number; typeId?: string; authorId?: string; votes?: Vote[]; createdAt?: number; stepM?: number } = {},
): Submission {
  const step = o.stepM ?? 2;
  const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / step));
  const coords: XYZ[] = [];
  for (let k = 0; k <= n; k++) coords.push([x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n, 5]);
  return {
    id,
    kind: "line",
    typeId: o.typeId ?? "bike-lane",
    widthM: o.widthM ?? 1.8,
    color: "#00a651",
    coords,
    authorId: o.authorId ?? `author-${id}`,
    votes: o.votes ?? [],
    createdAt: o.createdAt ?? clock++,
  };
}
