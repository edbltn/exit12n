Find the hotspots: stamp every proposal's footprint on one grid, carve each patch of overlapping drawings into clusters by its most voted types, paint the heat as agreement, rank the clusters fairly between points and lines, and give each an outline, a label and a summary of who voted for what, so the app can show where people agree and Tales can describe it.

# 50-find-hotspots

Pure TypeScript, no DOM, no dependencies. Contract version 2 (2026-10-24): clusters carved from stamped footprints replaced the separate point and line grouping of version 1. Import it through the root alias:

```ts
import { findHotspots, summarizeHotspot } from "@find-hotspots/00-find-hotspots";

const result = findHotspots(submissions);                                      // all options default
const { hotspots, heat, skippedIds } = result;
const summary = summarizeHotspot(hotspots[0], { labelOf, familyLabelOf });     // for the panel and the Tales prompt
const here = hotspotAt(result, x, y);                                          // the cluster under a spot, O(1)
```

Run the checks from the project root:

```sh
npx vitest run 50-find-hotspots                                   # the tests (fairness, determinism, performance, ...)
npx vite-node 50-find-hotspots/check-it-works/40-draw-demo-pngs.ts   # heat + hotspots → shots/hotspots-*.png
npx vite-node 50-find-hotspots/check-it-works/50-time-the-phases.ts  # per-phase timing, best of 7
```

## How it works

### Where the idea comes from: borderline

[Borderline](https://www.habibicode.org/borderline) (Habibi Code) is a game where people draw a country's border from memory. Its crowd map, [The Drawn World](https://www.habibicode.org/thedrawnworld), shows "every border and coastline drawn from memory". I read its page script (2026-10-19). It does **not** compute an average line. Instead:

- It rasterizes every drawing into a grid. A cell keeps how many people crossed it (`hits`) and an "ink" value: each drawing's opacity is its game score, and the opacities stack as `1 − Π(1 − aᵢ)`, so "dark means many people drew the same line".
- It weights each cell's ink against the *typical* crossing count of the area around it (`SHARE_FULL = 2`, `SHARE_FLOOR = 0.1`, blended smoothly between neighbouring blocks), so a busy region does not wash out a quiet one, and no line ever drops to nothing ("Nothing is dropped for being a bad guess").
- It exposes the map against itself: the busiest 1 % of cells reach darkness `EXPOSURE = 0.6`, with optical depth `−log(1 − ink)` divided by a square root of the local typical darkness. However many drawings arrive, the map never turns solid.
- The consensus line is what you see: the dark ridge where the strokes overlap.

What this module borrows: the raster of stacked strokes (each stroke keeps its real footprint but carries one submission's worth of heat, see step 2); the exposure against the busiest 1 % plus a square-root compression, so a single proposal still shows (`combined`); and "nothing is dropped" (every stamped cell belongs to exactly one cluster, even a cluster of one). What it adds, because Eric asked for more than a picture: clusters carved by what people agree on, a heat that rewards agreement, a ranking that is fair between points and lines, and a vote summary.

### 1. Weigh the submissions (`10-weigh-submissions.ts`)

Unusable input is skipped and reported in `skippedIds`: no finite coordinates, a line with fewer than 2 distinct points, or an unknown kind. An id that arrives twice keeps its newest copy (`createdAt`) and is listed in `duplicateIds`. Widths are clamped to 0.05–100 m, so one mistyped width can't coarsen the grid (tested). The rest are sorted by id. That canonical order is why any input order gives byte-identical output.

A voter's entries on one submission are summed, and the sign is their vote. The author's own vote is ignored, since authoring already counts as support. Each submission gets a **weight** `max(heatFloor, 1 + voteWeight · (up − down))`, times its `fade` while it ramps in, used for heat and for carving; its **net** (authoring as +1, plus the others' net votes) is what a label shows. A **removal** (`removal: true`, a vote against something that is there: + for removing it, − for keeping it) weighs instead by its remove lead, `voteWeight · (removes − keeps)` over every voter with the author's vote counted, times its fade, never lifted by `heatFloor`, and its net is that lead; while keep leads or ties it is skipped (listed in `skippedIds`), so it stamps no heat, joins no cluster and gets no label (tested). Its **family** is `familyId` (the app fills it from `40-vote-on-proposals/12-group-the-types.ts`), else its type. Lines are resampled every `lineSampleM` and simplified (Douglas–Peucker, half a cell) for stamping.

### 2. Stamp the footprints (`20-stamp-footprints.ts`)

The grid covers the data's extent (or `bounds`) at `cellM`, coarsened if a side would pass `maxGridSide`. Row 0 is the south edge, and `index = row · width + col`. **One function for places and paths**, since both are an area someone selected: a dot stamps its disc, square or rectangle (a square with a `lengthM` along its turned Y axis), a path its line buffered by half its width (round joins, square ends), each path into a scratch layer by max first so its own joints count once. A dot smaller than a cell still stamps the cell it is in.

**Heat is demand, so every submission adds the same total heat however wide its brush is**: what a `heatReferenceWidthM` (2 m) brush would add. A dot's cells share `weight × (area of a 2 m circle) / cell²` by coverage; a path's cells get `weight × 2 m / width × coverage`. One person's 8 m path reads as one person over a wide strip, not four people.

The stamps are kept as CSR by cell, in two passes (count per cell, then fill): memory is the total of stamped cells, never types × cells. Each entry holds the drawing and the heat it leaves on the cell. The point and line layers (heat mass by kind) are filled on the way. Tested: a disc is stamped within one cell of its true edge and keeps exactly the 2 m brush's heat; a square is exact; a path covers its buffered line.

### 3. Join the footprints (`30-join-the-footprints.ts`)

A flood fill over the stamped cells with 8 neighbours makes **patches**: footprints that touch or overlap, even corner to corner, are one patch. A drawing belongs to the patch its cells are in. The walk starts only from stamped cells.

### 4. Carve the clusters (`40-carve-the-clusters.ts`)

Within a patch the types are ranked by their drawings' total weight (votes). The top type's **cluster** is the union of its drawings' footprints; the next type takes the cells still free, and so on until every stamped cell of the patch is in exactly one cluster. Eric's example, tested: five tree pits and one bush with four votes, all Greening, give the trees' cluster first (five votes) and the bush's uncovered cells second. Types of equal total share a turn: a cell both cover goes to the nearer drawing (a dot's centre, a path's line), the Voronoi rule, never beyond a footprint (tested). A type left with no free cell has no cluster. Every drawing whose footprint reaches into a cluster is **allocated** to it (its votes show in the cluster's list); the cluster's own type's drawings are its **members**, and the one with the most net votes is its **top** drawing, the label.

### 5. Paint the consensus (`45-paint-the-consensus.ts`)

In each stamped cell the heat is summed per family. With `s` the dominant family's share and `q` its leading type's share of that family:

`consensus = s² × total × (1 + typeBonus × q²)`, `typeBonus = 0.25`

so one strong family at a spot glows, five families at once stay dim (`s² = 0.04`), and a family that also agrees on the type glows a quarter more (tested). `agreement` keeps `s`; `family` is the cell's cluster's family (the hue field); `dominant` and `dominantVotes` are the drawing with the most votes covering the cell (ties to the cell's cluster type, then the earliest) and its votes, which is what the app paints: each cell in its dominant proposal's type colour, opacity growing with its votes against `maxVotes`. `combined = 1 − exp(−consensusScale · consensus^γ)`, the 99th-percentile cell reaching darkness 0.6.

### 6. Score and rank fairly (`50-rank-fairly.ts`)

Each cluster is scored by distinct people (City Edit's PlaceSummary counting over its members: all for, all against, some of each; `score = max(0, support − opposeWeight · oppose)`), and ranked by **consensus** = `score × Σ consensus / Σ heat` over its cells: a crowd asking for one thing outranks the same crowd split across families. Points and lines (a cluster's kind is its top drawing's) score on different scales, so the default `"quota"` merge fills rank k with the kind furthest behind its share of submissions, ties to the higher `kindNormalizedScore`. Tested on 200 seeded datasets: an equal split gives points 50.0 % of the top 10, an 80/20 split 80.0 %; one person's 20 benches do not outrank five people.

### 7. Assemble, outline and pick (`55-trace-the-outlines.ts`, `60-assemble-hotspots.ts`, `65-pick-the-cluster.ts`)

`id = "hs-c-" + 64-bit FNV-style hash of the anchor`, the earliest member (`createdAt`, then id). A joining member keeps its cluster's id (tested; over 80 % of ids survive one joiner in a dense synthetic set, since a type that gains votes can take every free cell of a weaker type in its patch). The cluster grid in the heat (`heat.cluster`) then names each cell's hotspot by its position in the ranked list, and `hotspotAt(result, x, y)` reads it in O(1). Every cluster's **outline** is traced in one pass by marching squares on that grid (only squares around labelled cells are looked at): rings half a cell outside its centres, corners cut at 45°, corner-to-corner neighbours kept apart. `footprint` is the largest ring.

### 8. Summarize (`70-summarize-hotspot.ts`)

`summarizeHotspot(h, { labelOf, familyLabelOf })` returns plain data: the `family` and a `headline` ("Add tree +5"); `submissionsHere` (members, n) of `submissionsInArea` (allocated, N); distinct `people` and `support` / `oppose` / `both` over the allocated drawings (adding up to `people`); `types`, one row per type, the cluster's type first; `leadingType` and `otherTypes` (`[label, people]`); the top drawing's numbers; and a `votesLine` such as `"5 people: bench 2 for, 1 against; street tree 2 for; bike lane 1 for"`. The copy follows the City Edit shepherd's prompt rules: plain literal phrases, distinct people rather than vote sums.

### 9. Score the consensus and fade the wider (`48-score-the-consensus.ts`, `49-fade-the-wider.ts`)

A cluster is emerging consensus when enough different people have voted there and few of their votes go elsewhere: at least 1 voter (one vote is enough, 2026-11-04: on a small map every backed drawing is a hotspot), or 10 % of everyone voting on the map once that is more, and at most 35 % of its votes either against something or for another type than the cluster's. These thresholds are `CONSENSUS` in `48-score-the-consensus.ts`; every hotspot carries its `activity` (voters), `conflict` (that share) and `emerging`, and the app's hotspots and its Others' view are found only from the drawings inside emerging clusters.

Where drawings of the same type overlap (a fork that widens a lane, or two dots laid over each other), the wider ones paint fainter so the narrower reads on top: their distinct widths are ranked narrowest first and each wider step gets 0.6 times the strength of the one below, whatever the votes. `fadeTheWider` finds the overlaps geometrically for the drawings' painter; the finder passes the overlaps it already knows from its stamped cells (sharing a 2 m cell, a little looser than the geometry; the geometric search cost 3 s on the 5,000-drawing test), and keeps the strongest fade among the dominant type's drawings in each cell as the heat grid's `dominantFade`.

## Contract

The types live in `05-define-the-contract.ts` (`CONTRACT_VERSION = 2`); this is the summary.

```ts
interface Submission { id; kind; typeId; familyId?; widthM; shape?; color; coords: XYZ[]; waypoints?; authorId; votes; removal?; createdAt }
interface Hotspot   { id; kind; rank; typeId; familyId; score; consensus; kindNormalizedScore; anchorId; topId; topNet;
                      representative; center; outline: [x, y][][]; footprint: [x, y][]; cells;
                      memberIds; allocatedIds; typeTally; people; support; oppose; both }
interface HeatGrid  { originX; originY; cellM; width; height; point; line; combined; pointScale; lineScale; consensusScale; exposureGamma;
                      consensus; agreement; family: Uint8Array; familyIds; dominant: Int32Array; dominantVotes; typeIds; maxVotes; cluster: Int32Array }
findHotspots(subs, opts?): { hotspots; heat; skippedIds; duplicateIds }
summarizeHotspot(h, { labelOf?, familyLabelOf? }): HotspotSummary      // adds familyId, family, headline
hotspotAt(result, x, y): Hotspot | null
```

From version 1: every field is still there, with these meanings changed: a hotspot is a cluster (`kind` is its top drawing's; `representative` is its top drawing, not an average; `memberIds` its type's drawings; the tallies cover the allocated drawings), `combined` is the exposed consensus, and `summarizeHotspot` no longer takes the submissions (N is the allocated count). The point and line grouping knobs are gone.

## Tuning knobs (`DEFAULT_OPTIONS`)

| Knob | Default | What it does |
|---|---|---|
| `cellM` | 1 | Cell size (m) of the stamp, cluster and heat grid. The app uses 2. |
| `heatReferenceWidthM` | 2 | Every submission adds the heat of a brush this wide, spread over its own brush. |
| `maxGridSide` | 2048 | Cells per side before `cellM` is coarsened. |
| `bounds` | data extent | Fix the grid to the project box. |
| `lineSampleM` | 4 | Resampling step of a line's representative. |
| `voteWeight` | 1 | Weight per net vote. |
| `heatFloor` | 0.25 | Lowest weight of a heavily opposed submission (it still shows). |
| `typeBonus` | 0.25 | Consensus bonus when the dominant family is all one type. |
| `fade` | none | Per id, a factor in [0, 1] on weight and votes (a drawing ramping in). |
| `opposeWeight` | 1 | Supporters one opposer cancels in the score. |
| `fairness` | `"quota"` | `"quota"` (fair between points and lines) or `"score"` (by consensus). |
| `minPeople` | 1 | Drop clusters with fewer distinct people. |
| `limit` | ∞ | Most hotspots returned. |
| `exposure`, `exposurePercentile`, `exposureGamma` | 0.6, 0.99, 0.5 | Combined heat: the 99th-percentile cell reaches darkness 0.6, after a square root. |

## Measured

5,000 submissions (2,500 points and 2,500 lines of 80–350 m) on a 1,223 × 1,170 grid at 1 m, 2.9 million stamped cells, 72 clusters. On 2026-10-24, with the machine at load average 13 (three panes at work), version 1 took 483 ms best of 7 and this version 555 ms in the same run (at load 27: 723 and 755 ms). Phases, best of 5 at load 13: weigh 54, stamp 204, join 14, carve 42, consensus 69, whole 512 ms. On 2026-11-01 at load average 40, adding the consensus score and the width fade took the same run from 530 ms (HEAD) to 614 ms best of 7. The test asks for under 900 ms locally and 2,000 ms on CI (version 1 asked 500 ms at load 6–10, then 650 ms).

## For the lead (street3d-lead)

- **Call it** with `bounds` set to the project box and `cellM: 2`, so the grid stays put as submissions arrive. It is pure; a Web Worker can transfer the typed arrays.
- **Heat layer:** paint each cell with `dominant`'s type colour at an opacity from `dominantVotes / maxVotes`, times `dominantFade` (`55-show-hotspots/10-paint-the-heat.ts`). Outline each cluster with `outline` in its family's hue; label it at `center` with its type and `topNet`.
- **Picking:** `hotspotAt(result, x, y)` for hover and click on empty ground.
- **Tales:** tie a room to `hotspot.id`; `summarizeHotspot` maps onto PlaceSummary one-to-one:

  | `PlaceSummary` field | `HotspotSummary` source |
  |---|---|
  | `voters` | `people` (distinct authors + voters) |
  | `support`, `oppose`, `both` | the same names; `support + oppose + both = people` |
  | `other_types` | `otherTypes` |
  | `blocks_total`, `blocks_voted` | `None`; `submissionsHere` of `submissionsInArea` gives the "n of N" line |
  | `assets`, `lanes` | `None` |
  | `as_of` | Your clock. |

## Files

In Finder order. Each test sits beside the file it tests and shares its name.

| File | Job |
|---|---|
| `00-find-hotspots.ts` | Front door: the whole public API (`findHotspots`, `summarizeHotspot`, `hotspotAt`, `DEFAULT_OPTIONS`, `CONTRACT_VERSION`, the types). |
| `05-define-the-contract.ts` | Types and `DEFAULT_OPTIONS`. |
| `07-measure-geometry.ts` | Shared plan-view geometry: resampling, distances, capsule spans, outlines, medians, ids. |
| `10-weigh-submissions.ts` (+ `.test.ts`) | Cleaning, canonical order, votes, weights, nets, families, fades; a removal by its remove lead. |
| `20-stamp-footprints.ts` (+ `.test.ts`) | One stamp for dots and paths, equal heat per submission, coverage as CSR by cell. |
| `30-join-the-footprints.ts` (+ `.test.ts`) | Patches of touching footprints (8-neighbour flood fill). |
| `40-carve-the-clusters.ts` (+ `.test.ts`) | Clusters by type, most voted first, the Voronoi tie, allocation, the top drawing. |
| `45-paint-the-consensus.ts` (+ `.test.ts`) | Consensus heat, agreement, the family and dominant-proposal fields, exposure. |
| `48-score-the-consensus.ts` (+ `.test.ts`) | Emerging consensus per cluster: activity, conflict, the `CONSENSUS` thresholds. |
| `49-fade-the-wider.ts` (+ `.test.ts`) | Wider overlapping drawings of a type paint fainter: the width rank, shared by the heat and the painter. |
| `50-rank-fairly.ts` (+ `.test.ts`) | People-based score and the fair point/line merge by consensus. |
| `55-trace-the-outlines.ts` (+ `.test.ts`) | Every cluster's outline rings by marching squares, in one pass. |
| `60-assemble-hotspots.ts` (+ `.test.ts`) | Runs steps 10–55 in order; ids, anchors, the cluster grid. Its test covers determinism, identity and performance. |
| `65-pick-the-cluster.ts` (+ `.test.ts`) | The hotspot under a spot, from the cluster grid. |
| `70-summarize-hotspot.ts` (+ `.test.ts`) | Panel and prompt data (maps onto PlaceSummary). |
| `check-it-works/10-build-test-submissions.ts` | Small builders for hand-made test submissions. |
| `check-it-works/20-make-synthetic-submissions.ts` | Seeded synthetic datasets (crowds and noise). |
| `check-it-works/30-render-png.ts` | Renders a result to PNG (pure Node). |
| `check-it-works/40-draw-demo-pngs.ts` | Script: three demo datasets → `shots/hotspots-*.png`. |
| `check-it-works/50-time-the-phases.ts` | Script: per-phase timing, best of N. |

Borrowed ideas and code are logged in `BORROWED.md`.
