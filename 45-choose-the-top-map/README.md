Choose the top map: of the proposals competing for the same ground, show the most voted set that fits together, phase by phase, counting a vote cast for several proposals together once one of them is in.

# 45-choose-the-top-map

Pure TypeScript, no DOM, no dependencies; the same answer for any input order. The definition is section 5 of the panel+phases plan and the interface is section 5 of its contract. Import it through the root alias:

```ts
import { chooseTopMap, topInputOf, OverlapTable } from "@choose-the-top-map/00-choose-the-top-map";

const overlaps = new OverlapTable();                        // keep it: later runs measure only what changed
const { proposals, votes, ghosts } = topInputOf(submissions, joints);
const top = chooseTopMap(proposals, votes, ghosts, { phaseVotes, ghosts: ghostRule, phases, overlaps });
// top.selected (in the order placed), top.scores, top.inherited, top.phase, top.maxPhase, top.approximate
```

Run the checks from the project root:

```sh
npx vitest run 45-choose-the-top-map                                 # the tests and the timing gate
npx vite-node 45-choose-the-top-map/check-it-works/10-time-it.ts     # the timing numbers, every switch
```

## How it works

Two proposals conflict when they share more than θ (10 %) of the smaller one's area; exactly 10 % is not a conflict. Which pairs may compete at all is one function, `mayCompete` in `05-define-the-contract.ts`, asked by the conflict graph, `OverlapTable.conflicts` and the collision check. A path (a drawn line) and an object (a placed circle or square) never conflict, whatever their footprints share (Eric, 11/21 19:54); path against path and object against object compete as before. A removal conflicts with no path and no object (Eric, 11/22 09:59: "Removals must not compete with paths or objects": removing a road is what invites a new object in its place), only with another removal. Two proposals with the same name never conflict, however much they share (Eric, 11/22 10:25: the two boardwalks at 84 % both show); the name is the proposal's own label when it has one (create-your-own), else its type's label, compared without case (`name` on `TopProposal`, `SAME_NAME_PROPOSALS_COMPETE`, option `sameNamesCompete`). The overlap that makes a pair conflict is more than θ of the smaller footprint, which is the same as more than θ of either one's area. Before, a removal competed with everything (11/21 18:38, `removalsOnlyAmongThemselves: false`, constant `REMOVALS_ONLY_AMONG_THEMSELVES`), and before that with nothing (`REMOVALS_STAND_ASIDE`, `removalsExempt`); a path and an object competed until `PATHS_AND_OBJECTS_COMPETE` was set false. A move competes at its new place.

`40-find-the-collisions.ts` checks it from outside: `collisionsAmong(drawn)` (and `collisionsAmongSubmissions(feed, ids)`) takes what a view draws and returns the pairs that collide by this rule, largest share first, measured with its own overlap table. The tests assert it is empty for the final map and the last turn on production's 104 proposals of 11/21 (`fixtures/production-2026-11-21.json`), and that the choice takes well under 200 ms with a cold table. With `theta: 0` it lists every pair that overlaps at all: what the 10 % rule still lets stand (on production's data, at most 8.0 % of the smaller footprint).

`10-measure-the-overlaps.ts` measures the overlaps. Circles (as a 64-gon with the circle's own area) and turned rectangles are convex, so two of them are clipped exactly with Sutherland–Hodgman and measured with the shoelace formula. A pair with a path is measured by scanline. Along each row the spans of both shapes are exact: the path's stroke outline (`strokeOutline` from 50-find-hotspots) under nonzero winding, so a path that doubles back covers its ground once, and the circle or rectangle exactly. The rows are summed by the midpoint rule, at most an eighth of the thinnest shape's width apart. A path's own area is measured the same way, so its area and its overlaps agree. Tests hold paths within 2 % of a fine raster on fixed and random cases, including long thin diagonals and a hairpin.

`OverlapTable` finds candidate pairs on a 10 m grid and keeps every overlapping pair's area under the two ids and their geometry keys. A run brings it up to date, so an edit or a new proposal costs only that proposal's neighbours; ids stay until `forget(id)`.

`20-count-the-votes.ts` counts the votes. A user's say on a proposal is one count. Their direct votes sum to a sign. Without a counted direct vote there, their joint votes (through any number of joints) are one +1, but only once another member of that joint is on the map, or at once when the ghost rule is `always`. A direct vote either way beats every joint vote. A vote counts for phase j when it was cast in a phase up to j (`upto`) or exactly j (`exact`).

`30-place-the-proposals.ts` places the proposals. Stacked, each phase places on top of the last: phase 1's proposals first, then phase 2's among what is left, and so on up to the phase shown. Pooled, everything up to that phase competes at once.

Within a phase, the candidates that conflict with nothing placed split into parts that neither a conflict nor a joint connects, and each part is solved alone, which is exact. In a part the highest score goes in, its conflicts go out, and its joints switch on the other members' joint votes, which can lift them. When several tie at the top and all conflict among themselves, the search tries each in order (createdAt, then id) and keeps the branch that ends with the most votes placed, then the most proposals, then the earlier. A tie is weighed only over its region, what a conflict or a pending joint vote still connects to it, and regions already solved from the same local state are remembered. The budget is 5,000 branch points per run and, because a branch point over a large region costs far more than one over a pair, 200 scanned members per budgeted point. Past either, each open tie takes the member with the fewest conflicts left, then the earlier, and the result says `approximate`. Nothing is shown to visitors.

The front door, `00-choose-the-top-map.ts`, orders the proposals (the feed already arrives in created_at order, so usually there is nothing to sort), brings the overlap table up to date, runs the phases, and scores every proposal up to the phase shown under the final map: `scores` is direct plus inherited, `inherited` the joint part. Callers pass one copy per id; a repeated id keeps the newer createdAt, then the later given. The phase defaults to the highest phase of a proposal someone is for (its votes in every phase come to more than zero); `maxPhase` is the highest there is, for the stepper. `topInputOf` turns the feed and the joints into this input: a missing phase is 1, a `remove-` type is a removal, and the geometry key covers exactly what the footprint depends on.

## Switches

| Option | Values (default first) | Meaning |
|---|---|---|
| `phaseVotes` | `upto`, `exact` | a vote counts for a phase when cast up to it, or in it |
| `ghosts` | `after`, `always` | a joint vote counts once a fellow member is in, or from the start |
| `phases` | `stack`, `pool` | phase on phase (each phase weighs its own proposals and the earlier ones not on the map yet, and what an earlier phase placed stays), or all at once |
| `theta` | 0.10 | the share of the smaller area that makes a conflict |
| `budget` | 5000 | branch points per run before the fallback |
| `phase` | the highest anyone is for | the phase to show |
| `overlaps` | one kept by the module | the caller's warm table |

## Tests and speed

The worked example of plan section 5 is `fixtures/worked-example.json`, every case with its expected result; tracks C and D may import it. Its tests cover both components alone, the joint {A, D} with A showing 3 direct and 2 inherited, zero branch points under `always`, and the four phase cases with F. Beside them: the 10 % boundary (D at 11.8 and 11.79), circles against the closed-form lens, paths against a fine raster, one count per user, direct beating joint votes, the phase filters, any input order giving the same result, split against unsplit, the search against a brute-force search of the definition for N ≤ 10 under every switch and on tie-heavy cases with joints, a remembered tie that must tell a placed joint partner from a dead one, and the budget fallback (flagged, deterministic, still a valid map).

The timing gate (`check-it-works/10-time-it.test.ts`) runs N = 1,000 proposals, 5,000 votes and 1,000 joint votes on a busy street with the table warm, in the shape `topInputOf` hands over, and needs a median under 1.5 ms (the best of up to five medians, because the dev machine is shared). On the dev machine the default (`upto`, `after`, `stack`) runs at about 1.0 to 1.4 ms depending on load, pooled runs at about 2.2 to 2.8 ms, and a cold table (every pair measured) takes 35 to 60 ms once. The hardest case found is a dense fresh map, four times the gate's density with one vote each: 2 to 4 ms stacked and about 6 ms pooled, and pooled with joints linking proposals across the map it reaches the work budget at about 14 to 19 ms and says `approximate`.

## Files

- `00-choose-the-top-map.ts`: The front door: order the proposals, bring the overlap table up to date, run the phases (stacked or pooled), score every proposal up to the phase shown under the final map, and turn the feed and the joints into the input (`topInputOf`) (test beside it).
- `05-define-the-contract.ts`: The input and output types of contract section 5 (`TopProposal`, `TopVote`, `TopGhost`, `TopOptions`, `TopResult`).
- `10-measure-the-overlaps.ts`: Measure the overlaps: convex pairs clipped exactly, pairs with a path by scanline under nonzero winding, kept in `OverlapTable` on a 10 m grid by id and geometry key (test beside it).
- `20-count-the-votes.ts`: Count the votes: one say per user per proposal, direct beating joint, joint votes counted once a fellow member is in (or at once), filtered by phase (test beside it).
- `30-place-the-proposals.ts`: Place the proposals: split into unconnected parts, place the highest score, switch on the joint votes it brings, search the ties over their region with a memo and a work budget, and fall back deterministically past it (test beside it).
- `40-find-the-collisions.ts`: The invariant from outside: the pairs of what a view draws that collide (test beside it).

Also here: `fixtures/worked-example.json` (the plan's worked example with every case's expected result), `fixtures/production-2026-11-21.json` (production's 104 proposals of 11/21, voter and author hashes replaced) and `check-it-works/10-time-it.ts` with its test (the timing gate and the numbers for every switch).
