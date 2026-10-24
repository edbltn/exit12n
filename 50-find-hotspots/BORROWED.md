Record what 50-find-hotspots borrowed and from where, so upstream changes can be pulled later.

# Borrowed

City Edit commit: `10cb1bdd5c395d9cea828d1c144b5613bde0e856` (`git -C ~/Documents/city-edit rev-parse HEAD`, 2026-10-19). Nothing was copied verbatim. The table records ideas and small routines that were re-implemented and adapted.

| What | Source | What changed here |
|---|---|---|
| Deterministic id by FNV-1a hash | `client-react/src/components/GraphLayer/routeProposals.ts` `proposalIdOf` | Hashes the anchor submission id, not legendIdx + edge ids. Two passes with different offsets and primes give 64 bits (`07-measure-geometry.ts` `hashId`). |
| Greedy spacing / non-max suppression in rank order | `topProposals.ts` `spaceOutWinners`, `takeSpacedBlocks` | Applied to the crowd (density-peak seeds), not to the finished winners. The radius is a brush-gap metric with size and shape terms for points, and a Dice threshold for lines (`30-group-points.ts`, `40-group-lines.ts`). |
| Near-duplicate test by Jaccard / containment of covered edges | `routeProposals.ts` `dedupeRoutes` (`DEFAULT_JACCARD = 0.5`) | Becomes the line similarity: a length-weighted Dice over buffered coverage, with link at 0.5 (`40-group-lines.ts`). |
| Diversity pass with backfill when a list runs out | `routeProposals.ts` `rankRouteProposals` | Becomes the point/line quota merge, which backfills from the other kind (`50-rank-fairly.ts`). |
| Count distinct people, never sums | `docs/algorithms/07-counts.md` via `topProposals.ts` header; `docs/three-layer-model.md` §6 invariant 4 | Per hotspot and per type, each person is counted once (see the PlaceSummary row below; `50-rank-fairly.ts`). |
| A single vote earns a pin (`TOP_PROPOSAL_MIN_NET = 0`) | `topProposals.ts` | `minPeople` defaults to 1. |
| Determinism contract: same input gives the same ids and order on every client | `docs/three-layer-model.md` §3.1 and §6 invariant 5 | Canonical id order plus shuffle tests that check byte-identical output. |
| Rasterized stacked ink, exposure against the busiest 1 % (`EXPOSURE = 0.6`), square-root compression, "nothing is dropped" | habibicode.org/thedrawnworld page script (read 2026-10-19; not open source, so only the ideas were used) | Heat layers per kind, painted with real brush widths. `combined` exposure per layer. See README, "Where the idea comes from". |
| PlaceSummary person counting: support = all for, oppose = all against, both = some of each | City Edit `server/place_summary.py` (via 60-describe-hotspots' copy; ce-tales-stats PRD 0013) | Used for `Hotspot` and `TypeTally` counts and the score, so the summary maps onto `PlaceSummary` one-to-one. Authoring a member counts as for. |
