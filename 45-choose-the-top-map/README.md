Choose the top map: of the proposals competing for the same ground, show the most voted set that fits together, phase by phase, counting a vote cast for several proposals together once one of them is in.

# 45-choose-the-top-map

Pure TypeScript, no DOM, no dependencies; the same answer for any input order. The definition is plan.md section 5 and the contract is contract.md section 5 (both beside the worktree, in the shepherd's folder). Import it through the root alias:

```ts
import { chooseTopMap, topInputOf, OverlapTable } from "@choose-the-top-map/00-choose-the-top-map";

const overlaps = new OverlapTable();                        // keep it: later runs measure only what changed
const { proposals, votes, ghosts } = topInputOf(submissions, joints);
const top = chooseTopMap(proposals, votes, ghosts, { phaseVotes, ghosts: ghostRule, phases, overlaps });
// top.selected (in the order placed), top.scores, top.inherited, top.phase, top.maxPhase
```

Run the checks from the project root:

```sh
npx vitest run 45-choose-the-top-map                                 # the tests and the timing gate
npx vite-node 45-choose-the-top-map/check-it-works/10-time-it.ts     # the timing numbers, every switch
```

## How it works

Two proposals conflict when they share more than θ (10 %) of the smaller one's area. A removal conflicts with nothing: a road taken away under a new plaza is the plaza's ground, not its rival. A move competes at its new place.

### 1. Measure the overlaps (`10-measure-the-overlaps.ts`)

Circles (as a 64-gon with the circle's own area) and turned rectangles are convex, so two of them are clipped exactly with Sutherland–Hodgman and measured with the shoelace formula. A pair with a path is sampled: a grid of cell centres over the intersection of the two boxes, about 1,024 per smaller shape's area and never more than 4,096, each tested against the path's stroke outline (`strokeOutline` from 50-find-hotspots) and the other shape's exact inside test. Tests hold it within 2 % of the smaller area against a fine raster, ample for a 10 % threshold. An overlap of exactly 10 % is not a conflict.

`OverlapTable` finds candidate pairs on a 10 m grid and keeps every overlapping pair's area under the two ids and their geometry keys. A run brings it up to date, so an edit or a new proposal costs only that proposal's neighbours. Ids stay until `forget(id)`.

### 2. Count the votes (`20-count-the-votes.ts`)

A user's say on a proposal is one count. Their direct votes sum to a sign. If they have no counted direct vote there, their ghost votes (the joint votes, through any number of joints) are one +1, but only once another member of that joint is on the map, or at once when the ghost rule is `always`. A direct vote either way beats every ghost vote. A vote counts for phase j when it was cast in a phase up to j (`upto`) or exactly j (`exact`).

### 3. Place the proposals (`30-place-the-proposals.ts`)

Stacked, each phase places on top of the last: phase 1's proposals first, then phase 2's among what is left, and so on up to the phase shown. Pooled, everything up to that phase competes at once.

Within a phase, the candidates that conflict with nothing placed split into parts that neither a conflict nor a joint connects; each part is solved alone, which is exact. In a part, the highest score goes in, its conflicts go out, and its joints switch on the other members' ghost votes, which can lift them. When several tie at the top and conflict among themselves, the search tries each, in order (createdAt, then id), and keeps the one that ends with the most votes placed, then the most proposals, then the earlier. The tie is weighed only over the region it can affect, and states already seen are remembered. Past 5,000 branch points in one run, each open tie takes the member with the fewest conflicts left, and the result says `approximate` (nothing is shown to visitors).

### 4. The front door (`00-choose-the-top-map.ts`)

It keeps one copy per id (the newest), orders the proposals, brings the overlap table up to date, runs the phases and scores every proposal up to the phase shown under the final map: `scores` is direct plus inherited, `inherited` the joint part. The phase defaults to the highest phase of a proposal anyone is for; `maxPhase` is the highest there is, for the stepper. `topInputOf` turns the feed and the joints into this input: a missing phase is 1, a `remove-` type is a removal, and the geometry key covers exactly what the footprint depends on.

## Switches

| Option | Values (default first) | Meaning |
|---|---|---|
| `phaseVotes` | `upto`, `exact` | a vote counts for a phase when cast up to it, or in it |
| `ghosts` | `after`, `always` | a joint vote counts once a fellow member is in, or from the start |
| `phases` | `stack`, `pool` | phase on phase, or all at once |
| `theta` | 0.10 | the share of the smaller area that makes a conflict |
| `budget` | 5000 | branch points per run before the fallback |
| `phase` | the highest anyone is for | the phase to show |
| `overlaps` | one kept by the module | the caller's warm table |

## Tests

The worked example of plan section 5 is `fixtures/worked-example.json` (every case and its expected result; tracks C and D may import it): both components alone, the joint {A, D} with A showing 3 direct and 2 inherited, zero branch points under `always`, and the four phase cases with F. Beside it: the 10 % boundary (D at 11.8 and 11.79), circles against the closed-form lens, paths sampled within 2 % on fixed and random cases, one count per user, direct beating ghost, the phase filters, any input order giving the same result, split against unsplit, the search against a brute-force search of the definition for N ≤ 10 under every switch, and the budget fallback (flagged, deterministic, still a valid map).

## Speed

The timing gate (`check-it-works/10-time-it.test.ts`) runs N = 1,000 proposals, 5,000 votes and 1,000 ghost votes on a busy street with the table warm, in the shape `topInputOf` hands over (the feed's created_at order, each proposal's votes together), and needs a median under 1.5 ms. On the dev machine the default (`upto`, `after`, `stack`) runs at about 1.1 to 1.4 ms depending on what else is running; pooled runs take about 2.3 to 2.8 ms, because one round over every phase meets more ties. A cold table (every pair measured) takes 60 to 100 ms once.
