// "Add a bike rack to the tennis courts": the thing goes beside the place, a few metres off the edge of what stands
// there and on ground that can hold it, not on top of it. Without the DOM: the things there come in as outlines, the
// ground that can hold a thing as a question.
import { distanceToPolyline, insideRings, type XY } from "@show-the-ground/25-mark-the-region";

/** What stands at the place: a facility's outline (or, without one, a disc). */
export interface Obstacle { x: number; y: number; radiusM: number; ring?: readonly XY[] }

/** How far clear of the nearest thing there the placement stands (m). */
export const MARGIN_M = 3;
/** How far out the search goes (m). */
const REACH_M = 120;
const DIRECTIONS = 24;

function clearance(x: number, y: number, o: Obstacle): number {
  if (o.ring && o.ring.length >= 3) {
    const edge = distanceToPolyline(x, y, [...o.ring, o.ring[0]!]);
    return insideRings(x, y, [o.ring as XY[]]) ? -edge : edge;
  }
  return Math.hypot(x - o.x, y - o.y) - o.radiusM;
}

/** The point beside `centre`: the nearest one, on any bearing, that is at least MARGIN_M clear of every obstacle and that
 *  `canHold` accepts; among bearings that are as near, the one toward `toward` (where he looks from), else the first.
 *  Null when no bearing finds any. */
export function besideThe(centre: readonly [number, number], obstacles: readonly Obstacle[], canHold: (x: number, y: number) => boolean, toward?: readonly [number, number]): [number, number] | null {
  const [cx, cy] = centre;
  const near = obstacles.filter((o) => Math.hypot(o.x - cx, o.y - cy) <= o.radiusM + REACH_M);
  const clear = (x: number, y: number) => canHold(x, y) && near.every((o) => clearance(x, y, o) >= MARGIN_M);
  const want = toward ? Math.atan2(toward[1] - cy, toward[0] - cx) : 0;
  let best: { r: number; turn: number; p: [number, number] } | null = null;
  for (let k = 0; k < DIRECTIONS; k++) {
    const a = (2 * Math.PI * k) / DIRECTIONS, ux = Math.cos(a), uy = Math.sin(a);
    for (let r = 0.5; r <= REACH_M; r += 0.5) {
      const x = cx + ux * r, y = cy + uy * r;
      if (!clear(x, y)) continue;
      const turn = toward ? Math.abs(Math.atan2(Math.sin(a - want), Math.cos(a - want))) : k;
      if (!best || r < best.r - 1 || (Math.abs(r - best.r) <= 1 && turn < best.turn)) best = { r, turn, p: [x, y] };
      break;
    }
  }
  return best ? best.p : null;
}
