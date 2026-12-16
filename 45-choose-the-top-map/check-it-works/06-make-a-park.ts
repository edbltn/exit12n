// A made-up park for the tests: 104 proposals with their votes in the shape the API serves them (FeedSubmission), the
// same ones every time. Nothing here was drawn or voted by anyone: places, widths, times, people (p1 to p12) and votes
// come from a seeded generator. It is crowded on purpose, so that every rule has something to decide: things that
// overlap things, paths that overlap paths, paths across things, and roads to remove under all of them.
// The real map's proposals and votes stay out of this repository (Eric, 12/16).

import type { FeedSubmission } from "../00-choose-the-top-map";
import { rng } from "./05-make-random-maps";

type ParkSubmission = FeedSubmission & { authorId: string };

/** Things placed on a spot: the type, its width in metres and, for a rectangle, its length. */
const THINGS: readonly [typeId: string, widthM: number, lengthM?: number][] = [
  ["rain-garden", 8], ["food-truck", 7], ["add-bench", 3], ["add-seating", 5], ["lawn", 18], ["community-garden", 12],
  ["pollinator-meadow", 14], ["tennis-court", 11, 24], ["basketball-court", 15, 28], ["performance-stage", 10],
  ["fitness-station", 6], ["barbecue-area", 8], ["add-planter-boxes", 4], ["add-bike-parking", 4],
];
/** Paths drawn along the park: the type and its width in metres. */
const PATHS: readonly [typeId: string, widthM: number][] = [["add-bike-lane", 3], ["add-bus-lane", 3.5], ["boardwalk", 4], ["add-crosswalk", 3]];

const PROPOSALS = 104, ROADS = 14, LINES = 26;
const WIDE = 110, LONG = 420;

/** The id of the boardwalk drawn along a road that another proposal removes, and of that removal. */
export const BOARDWALK = "made-up-boardwalk", ROAD_GONE = "made-up-remove-road";

export function madeUpPark(): ParkSubmission[] {
  const r = rng(1216);
  const person = () => `p${1 + Math.floor(r() * 12)}`;
  const start = 1_790_000_000_000;
  const path = (x: number, y: number, length: number): [number, number, number][] =>
    Array.from({ length: 5 }, (_, k) => [x + (r() - 0.5) * 3, y + (length * k) / 4, 0]);
  const out: ParkSubmission[] = [];
  for (let i = 0; i < PROPOSALS; i++) {
    const x = r() * WIDE, y = r() * LONG, authorId = person();
    const base = { id: `made-up-${String(i).padStart(3, "0")}`, authorId, createdAt: start + i * 3_600_000 + Math.floor(r() * 3_000_000) };
    const votes = r() < 0.12 ? [] : [{ voterId: authorId, dir: 1 }];
    for (let more = r() < 0.2 ? 1 + Math.floor(r() * 2) : 0; more > 0; more--) {
      const voterId = person();
      if (!votes.some((v) => v.voterId === voterId)) votes.push({ voterId, dir: r() < 0.75 ? 1 : -1 });
    }
    if (i < ROADS) out.push({ ...base, kind: "line", typeId: "remove-road", widthM: 7, coords: path(x, y * 0.7, 60), votes });
    else if (i < ROADS + LINES) {
      const [typeId, widthM] = PATHS[i % PATHS.length]!;
      out.push({ ...base, kind: "line", typeId, widthM, coords: path(x, y * 0.8, 50), votes });
    } else {
      const [typeId, widthM, lengthM] = THINGS[i % THINGS.length]!;
      out.push({ ...base, kind: "point", typeId, shape: i % 5 === 0 ? "circle" : "square", widthM, ...(lengthM && i % 5 !== 0 ? { lengthM } : {}), rotationDeg: Math.floor(r() * 90), coords: [[x, y, 0]], votes });
    }
  }
  // one boardwalk laid along a road that is also proposed for removal, both well liked: both must show
  const road = out[0]!, walk = out.find((s) => s.typeId === "boardwalk")!;
  const liked = [{ voterId: "p1", dir: 1 }, { voterId: "p2", dir: 1 }, { voterId: "p3", dir: 1 }];
  out[out.indexOf(walk)] = { ...walk, id: BOARDWALK, coords: road.coords, votes: liked };
  out[0] = { ...road, id: ROAD_GONE, votes: liked };
  return out;
}
