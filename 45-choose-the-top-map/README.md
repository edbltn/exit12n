Choose the top map: show the most voted proposals that fit together, phase by phase, with linked support and a stable draw for conflicting ties.

# 45-choose-the-top-map

Pure TypeScript. The same proposals, votes and seed produce the same result in any input order.

```ts
const { proposals, votes, ghosts } = topInputOf(submissions, joints);
const top = chooseTopMap(proposals, votes, ghosts, { seed: browserVoterId, phase, overlaps });
```

## How it works

Two proposals conflict when their footprints overlap by more than 10% of the smaller area. Exactly 10% is allowed. Removals conflict with nothing; moves compete at their new location. `OverlapTable` indexes candidate neighbours on a 10 m grid and caches measured areas by geometry key. It also reuses the most recent conflict graph while geometry, candidates, removal flags and threshold stay unchanged. Selection uses ordered score buckets and incremental linked-vote updates. Convex pairs are clipped; paths use scanline measurement.

Votes are counted once per person per proposal. A counted direct vote, positive or negative, overrides that person's conditional votes. Several conditional votes through different groups count once. Conditional votes enter the ranking when another member wins (`ghosts: after`); `always` counts them from the start. Phase votes accumulate through the phase (`upto`) or count only that phase (`exact`).

Stacked phases preserve earlier selections and reconsider earlier unselected proposals when their votes can change. Pooled phases consider everything up to the displayed phase together. Each phase splits candidates into independent parts joined by conflicts or pending votes. Within each part, highest cast count wins and activates linked votes on other proposals. Zero cast votes with pending conditional support remain eligible; unsupported zero and negative scores do not.

When top-count proposals conflict, more pending conditional votes wins. Remaining ties use an avalanche hash of visitor seed, phase and proposal id; the lowest draw wins. Nonconflicting tied proposals still go first in canonical order. This replaces the 11/19 DFS preference for eventual total votes and proposal count at conflicting ties. No exponential search or approximate fallback remains. `budget` is accepted for compatibility; `approximate` is always false and `branchPoints` counts conflicting tie decisions.

The page supplies its persistent browser voter id as seed. The draw remains stable on reload with unchanged inputs; different visitors can see different tied winners. If browser storage is unavailable, the identity lasts for the page. The pure API defaults to the seed `default` for deterministic nonbrowser callers.

Displayed scores are computed at the displayed phase after selection. Selected proposals receive all eligible conditional support, even if their linked partners lost; this affects display only. Unselected proposals receive only conditional votes activated by a winning partner. Counts remain deduplicated and direct votes retain precedence. `inherited` is the linked part of the displayed score. The default phase is the highest proposal phase with support; the page explicitly supplies its viewer phase.

## Checks

Run `npx vitest run 45-choose-the-top-map`. Tests compare incremental selection with an independent raw-vote reference under every phase/joint switch, exercise zero-cast proposals and selected counts, check conditional precedence and distribution over 900 seeds, and preserve overlap and phase tests. The worked fixture now reflects the seeded rule: without joints, default seed selects A and E, rather than DFS's A, C and D; the joint example still selects A, D and C.

The timing gate uses 1,000 proposals, 5,000 votes and 1,000 conditional votes, the visitor-aware page path, a warm overlap table, and requires a median below 1.5 ms. `npx vite-node 45-choose-the-top-map/check-it-works/10-time-it.ts` prints timings for every switch.

## Files

- `00-choose-the-top-map.ts`: Order inputs, measure conflicts, run phases, compute displayed counts and adapt submission/joint feeds (test beside it).
- `05-define-the-contract.ts`: Inputs, result fields and options, including visitor seed.
- `10-measure-the-overlaps.ts`: Footprint measurements and cached spatial lookup (test beside it).
- `20-count-the-votes.ts`: Direct and conditional support, phase filtering and per-person deduplication (test beside it).
- `30-place-the-proposals.ts`: Greedy placement, incremental cascades, pending-vote precedence and seeded conflicting ties (test beside it).

Also here: `fixtures/worked-example.json` and `check-it-works/10-time-it.ts` with its timing test.

## Viewer turns

The page passes `viewerId`, active `viewerOwnIds` and its zero-based turn. It considers the viewer’s own placements and other people’s proposals strictly before that turn, then ranks the visible set using votes up to that turn. Earlier winners are reconsidered when later votes change the ranking. Admins can browse turns without changing their stored placement count. Legacy switch-only calls remain available for the historical algorithm fixtures.
