Choose the top map: show the most voted proposals that fit together, phase by phase, with linked support, searching conflicting ties for the map that shows the most votes.

# 45-choose-the-top-map

Pure TypeScript. The same proposals, votes and turn produce the same result in any input order, for every visitor.

```ts
const { proposals, votes, ghosts } = topInputOf(submissions, joints);
const top = chooseTopMap(proposals, votes, ghosts, { viewerId, viewerOwnIds, phase, overlaps });
```

## How it works

Two proposals conflict when their footprints overlap by more than 10% of the smaller area. Exactly 10% is allowed. A path (a drawn line: a walkway, a lane, a crossing) and an object (a placed square, circle or model) never conflict, whatever their footprints share (Eric, 11/21 19:54: "make it so paths and objects can't conflict with each other in the top proposal ranking"): neither can keep the other out. Path against path and object against object compete as before. Two proposals with the same name never conflict, however much they overlap (Eric, 11/22 10:25: "Same name never conflicts"): two boardwalks on one strip both show, as do two "Close it to cars". The name is the proposal's own label when it has one, else its type's label, compared without case (`nameOf`, set by `topInputOf`). A removal competes with other removals only, never with a path or an object (Eric, 11/22 09:59: "Removals must not compete with paths or objects"; 11:10: in the live app too), so a bike lane drawn along a road someone proposed to close shows beside that removal. That rule is `mayCompete` in `05-define-the-contract.ts`, the one place that says which pairs may compete at all; the conflict graph, `OverlapTable.conflicts` and the collision check all ask it. A downvoted proposal never blocks a new placement (Eric, 11/22 11:10): one whose direct votes, every turn counted whatever turn is viewed and one count per person, come to below zero takes no part in the choice and is placed last, only on ground nothing chosen holds (`VoteBook.downvoted`, the `last` pass of `chooseOnGraph`). Zero is not downvoted, and joint votes are not counted for it. The page counts a vote only up to the viewer's turn, so before this a removal whose −s came in later turns read as a + to anyone at an earlier turn and kept a new bike lane off its strip. One constant each goes back: `PATHS_AND_OBJECTS_COMPETE`, `REMOVALS_ONLY_AMONG_THEMSELVES`, `SAME_NAME_PROPOSALS_COMPETE`, `DOWNVOTED_PROPOSALS_BLOCK` (or the options of the same names). Before 11/21 a removal conflicted with nothing at all ("a road taken away under a new plaza is the plaza's ground"), which is still `REMOVALS_STAND_ASIDE` (the `removalsExempt` option). Moves compete at their new location. `OverlapTable` indexes candidate neighbours on a 10 m grid and caches measured areas by geometry key. It also reuses the most recent conflict graph while geometry, candidates, kinds, removal flags, names, rules and threshold stay unchanged. Selection uses ordered score buckets and incremental linked-vote updates. Convex pairs are clipped; paths use scanline measurement.

Votes are counted once per person per proposal. A counted direct vote, positive or negative, overrides that person's conditional votes. Several conditional votes through different groups count once. Conditional votes enter the ranking when another member wins (`ghosts: after`); `always` counts them from the start. Phase votes accumulate through the phase (`upto`) or count only that phase (`exact`).

Stacked phases preserve earlier selections and reconsider earlier unselected proposals when their votes can change. Pooled phases consider everything up to the displayed phase together. Each phase splits candidates into independent parts joined by conflicts or pending votes, and solves each alone, which is exact. Within each part the highest score goes in, its conflicts go out, and it switches on the linked votes of the other members of its groups, which can lift them. Zero cast votes with pending conditional support remain eligible; unsupported zero and negative scores do not. A tied top whose members do not all conflict places the first that conflicts with none of the others, in canonical order (createdAt, then id).

When every tied proposal conflicts with another, the search of the 11/19 spec decides (Eric, 11/21 16:53, in place of the 13:00 visitor draw): it tries each in canonical order, runs the rest of the tie's region to the end with cascades, and keeps the branch whose map shows the most votes, then the most proposals, then the earlier. What a branch's map shows is each placed proposal's count with all its linked support, the count a selected proposal displays. So pending linked support is not a rule of its own any more: it decides a tie by adding to what the map shows, and loses one when another branch places more votes elsewhere (the tests show both). A tie is weighed only over its region, what a conflict or a pending linked vote still connects to it, and the branches remember regions already solved from the same local state. Large parts and regions keep their candidates in score buckets, so a step does not rescan the part. The budget is 5,000 branch points per run and 200 scanned members per budgeted point; past either, each open tie takes the member with the fewest conflicts left, then the earlier, and the result says `approximate` (the Top list then says the map is approximate). `branchPoints` counts the ties searched.

Nothing about the visitor enters the choice but their turn and their own proposals: two visitors at the same turn on the same data see the same map. The page no longer passes its browser voter id.

Displayed scores are computed at the displayed phase after selection. Selected proposals receive all eligible conditional support, even if their linked partners lost; this affects display only. Unselected proposals receive only conditional votes activated by a winning partner. Counts remain deduplicated and direct votes retain precedence. `inherited` is the linked part of the displayed score. The default phase is the highest proposal phase with support; the page explicitly supplies its viewer phase.

## The collision check

`collisionsAmong(drawn)` (and `collisionsAmongSubmissions(feed, ids)`) takes what a view draws and returns the pairs that collide by the rule above, largest share first. It asks the same `mayCompete`, so a path and an object are never named, and it measures with its own overlap table, so it does not lean on the chooser's cache. The top map's tests assert it is empty for the final map and the last turn on a crowded made-up park of 104 proposals (`check-it-works/06-make-a-park.ts`); check-it-works/68 asserts it on every replayed visitor. With `theta: 0` it lists every pair that may compete and overlaps at all: on the made-up park, 2 pairs, both within the 10 % the rule allows. With `pathsAndObjectsCompete: true` it also lists the path-and-object pairs the final map shows over 10 % of the smaller footprint.

## Checks

Run `npx vitest run 45-choose-the-top-map`. Tests compare the search with a brute-force search of the definition (every tie branched, no split, no memo, scores recomputed from the raw votes) for N ≤ 10 under every switch and on tie-heavy cases with many joints, check split against unsplit, a tie decided through its cascade, pending linked support deciding a tie and losing one to more votes elsewhere, pending support never beating cast votes, zero-cast proposals and selected counts, the budget fallback, and that a stray seed or another visitor id changes nothing. The worked example of the spec (`fixtures/worked-example.json`) selects A, C and D without joints and A, D and C with the joint {A, D}. On a crowded made-up park (`check-it-works/06-make-a-park.ts`: 104 proposals and their votes from a seeded generator, nobody's real drawing or vote) the final map and the last turn show no colliding pair, and the choice takes well under 200 ms with a cold overlap table.

The timing gate uses 1,000 proposals, 5,000 votes and 1,000 conditional votes, the visitor-aware page path, a warm overlap table, and requires a median below 1.5 ms. `npx vite-node 45-choose-the-top-map/check-it-works/10-time-it.ts` prints timings for every switch.

## Files

- `00-choose-the-top-map.ts`: Order inputs, measure conflicts, run phases, compute displayed counts and adapt submission/joint feeds (test beside it).
- `05-define-the-contract.ts`: Inputs, result fields and options, including the viewer's turn.
- `10-measure-the-overlaps.ts`: Footprint measurements and cached spatial lookup (test beside it).
- `20-count-the-votes.ts`: Direct and conditional support, phase filtering and per-person deduplication (test beside it).
- `25-find-the-final-turn.ts`: The final turn (`finalTurnOf`): one past the last placement and at least the latest vote; the chooser's own last turn, and the turn the page's Vote mode shows (test beside it: at that turn the page's call chooses what the static final map chose, 73 of the made-up park's 104).
- `30-place-the-proposals.ts`: Greedy placement with cascades and the search over conflicting ties (test beside it).
- `40-find-the-collisions.ts`: The invariant from outside: the pairs of what a view draws that collide (test beside it).

Also here: `fixtures/worked-example.json`, `check-it-works/05-make-random-maps.ts`, `check-it-works/06-make-a-park.ts` and `check-it-works/10-time-it.ts` with its timing test.

## Viewer turns

The page passes `viewerId`, active `viewerOwnIds` and its zero-based turn. It considers the viewer’s own placements and other people’s proposals strictly before that turn, then ranks the visible set using votes up to that turn. Earlier winners are reconsidered when later votes change the ranking. Admins can browse turns without changing their stored placement count. Legacy switch-only calls remain available for the historical algorithm fixtures.
