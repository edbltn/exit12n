Find the hotspots: paint every proposal onto a heatmap, group the points and the lines that pile up in the same place, rank those groups with points and lines treated fairly, and give each one an average point or line plus a summary of who voted for what, so the app can show where people agree and Tales can describe it.

# 50-find-hotspots

Pure TypeScript, no DOM, no dependencies. Owned by agent `street3d-hotspots`. Import it through the root alias:

```ts
import { findHotspots, summarizeHotspot } from "@find-hotspots/00-find-hotspots";

const { hotspots, heat, skippedIds } = findHotspots(submissions);            // all options default
const summary = summarizeHotspot(hotspots[0], submissions, { labelOf });     // for the panel and the Tales prompt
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

What this module borrows: the raster of stacked strokes (the heat layers; here each stroke keeps its real footprint but carries one submission's worth of heat, see step 2); the per-layer exposure against the busiest 1 % plus a square-root compression, so one kind can't drown the other and a single proposal still shows (`combined`); and "nothing is dropped" (every submission belongs to some hotspot, even a hotspot of one). What it adds, because Eric asked for more than a picture: explicit groups, an averaged point or line per group, a ranking that is fair between points and lines, and a vote summary.

### 1. Weigh the submissions (`10-weigh-submissions.ts`)

Unusable input is skipped and reported in `skippedIds`: no finite coordinates, a line with fewer than 2 distinct points, or an unknown kind. An id that arrives twice keeps its newest copy (`createdAt`) and is listed in `duplicateIds`. Widths are clamped to 0.05–100 m, so one mistyped width can't coarsen the heat grid or widen every neighbour search (tested). The rest are sorted by id. That canonical order is why any input order gives byte-identical output.

A voter's entries on one submission are summed, and the sign is their vote. 40-vote-on-proposals keeps one entry per voter anyway; summing just makes the order irrelevant. The author's own vote is ignored, since authoring already counts as support. Each submission gets a **weight** `max(heatFloor, 1 + voteWeight · (up − down))`, used for heat and for finding crowds. Lines are resampled every `lineSampleM` for matching, and simplified (Douglas–Peucker, half a heat cell) for painting.

### 2. Paint the heat (`20-paint-heat.ts`)

The grid covers the data's extent (or `bounds`) at `cellM`, coarsened if a side would pass `maxGridSide`. Row 0 is the south edge, and `index = row · width + col`. Points and lines go on **separate layers**.

**Rule: heat is demand, so every submission adds the same total heat however wide its brush is.** That total is what a `heatReferenceWidthM` (2 m) brush would add: a 2 m-wide line of the same length, or a 2 m circle. A wider brush spreads it over more ground, thinner. Each cell gets `weight × fraction of the cell the brush covers × intensity`, where:

- for lines, intensity = 2 m / width;
- for points, intensity = (area of a 2 m circle) / brush area.

The brush decides where the heat lands and how wide; the number of people decides how hot it gets.

- A circle point covers π r², and a square point covers its side² (axis-aligned in local east-north). Circles are rescaled so their painted total is exact; the radial coverage alone is about 8 % high at a one-cell radius. A circle smaller than a cell is deposited into its 4 nearest cells.
- A line is a width-buffered stroke with square ends and round joins. Each line is painted into a scratch layer by *max* first, so its own joints and self-overlaps count once.

I chose this rule (the shepherd's option a) over keeping heat per area and normalizing the display by people (option b). Under (a) the heat grid itself means demand, so the heat and the ranking can't tell different stories, and every consumer of `heat` gets the same meaning without extra bookkeeping.

The previous rule painted per area, at full intensity under any brush. In the equal-split demo, the shepherd's review read the 49-person corridor #11 (bottom right, mean stroke 5.3 m) as the most saturated band, although #2 and #3 have 144 and 158 people. Under the new rule it is no darker than them (see `shots/hotspots-equal-split.png`). Both bands the shepherd flagged turned out to be crowds, not single wide submissions. #11 ranks 11th because the fifth line slot went to #9 (68 people). The demo now also labels ranks 11–20.

Tested:

- painted total = a 2 m brush's worth ± 5 % for circles and squares from 0.5 to 10 m, and lines from 0.5 to 20 m wide;
- one person's 8 m line reads cooler than five people's overlapping 1.8 m lanes, and the lanes rank first;
- two people's 8 m lines read cooler than five people's 1.8 m lanes drawn 1–2 m apart. This test fails under the old rule (0.54 vs 0.57 mean heat) and passes now.

`combined = 1 − exp(−(pointScale · P^γ + lineScale · L^γ))`, where each scale makes that layer's `exposurePercentile` cell reach `exposure`.

### 3. Group the points (`30-group-points.ts`)

Distance between two points is the gap between their brushes, widened by size and shape:

```
d² = max(0, centre distance − rA − rB)² + (pointSizeScaleM · ln(wA / wB))² + (shapes differ ? pointShapeSeparationM : 0)²
```

So two 30 m plaza circles 40 m apart touch, two 2 m tree pits 40 m apart don't, and a bench square sits a little further from a tree circle than another bench would. A point's **density** is `Σ weight · exp(−d² / 2σ²)` over neighbours within `pointRadiusM` (σ = radius / 2). Walking from densest to sparsest, a point becomes a **seed** unless a seed already lies within `pointRadiusM`. Every point then joins its nearest seed. This is greedy non-max suppression, the same move as City Edit's `spaceOutWinners` / `takeSpacedBlocks`, applied to the crowd. Unlike single linkage it can't chain, so a row of trees along a whole avenue does not become one hotspot.

**Average point:** the weighted geometric median of the centres (Weiszfeld), so one stray point doesn't drag it. Its width is the weighted median, its shape the weighted majority, and z the weighted mean. **Footprint:** the convex hull of the members' brushes.

### 4. Group the lines (`40-group-lines.ts`)

A sample of line A **runs along** B when it lies within `wB/2 + lineMatchM` of B, so wide lines reach further. With cov(A→B) = the fraction of A's samples that run along B:

```
dice(A, B) = (cov(A→B) · len A + cov(B→A) · len B) / (len A + len B)
```

This is a length-weighted Dice overlap and a partial Hausdorff measure: direction doesn't matter, two copies of a line score 1, a line inside one three times its length scores 0.5, a crossing scores near 0, and a stray end doesn't break a match. Coverage is read at up to `lineMatchProbes` evenly spaced samples.

It all runs as a raster join on a `lineSampleM / 2` grid. Each line stamps its run-along zone, and the zones add their weights into one raster, so **density(A) = Σ weight_B · cov(A→B)** is read in a single pass. Seeds are chosen in density order, as for points, with `dice ≥ lineLinkDice` as "within reach". Each line joins the seed it has the highest dice with. Lines are only ever compared with **seeds**, found through per-cell lists of seed zones and seed probes. A corridor of 500 overlapping lines therefore costs 500 × (a few seeds), not 500².

**Average line:** start from the longest member. Each pass moves every sample to the weighted mean of its nearest point on each member that runs along it, trims the ends that less than half the group's weight reaches, and resamples by arc length. This is DTW-barycenter averaging with nearest-point matching instead of DTW. Matching by nearest point makes drawing direction irrelevant, and the trim makes the average **span exactly where a majority of the group runs** (tested). Width is the weighted median. The line is oriented west to east, and z is averaged; **the lead re-drapes it onto the surface.** At most `lineAverageMaxMembers` (the heaviest) are read. **Footprint:** the average line buffered by `width/2 + lineMatchM/2`, with mitred joins and square ends. Vertices that would run backwards on the inside of a sharp turn are dropped, so a hairpin's outline stays simple (tested), and containment uses nonzero winding.

### 5. Score and rank fairly (`50-rank-fairly.ts`)

The score counts **people, not submissions**, after City Edit's `docs/algorithms/07-counts.md`: count distinct devices, never sums. Each person in a hotspot is counted once, the way City Edit's `PlaceSummary` counts them:

- **support** if everything they did there was for (writing a member counts as for);
- **oppose** if everything was against;
- **both** if some of each.

These add up to `people`. `score = max(0, support − opposeWeight · oppose)`; people on both sides move it neither way. One person's 20 benches score 1 (tested). Ties go to more people, then more members, then id. `kindNormalizedScore = score / best score of that kind`.

**Fairness.** Points and lines score on different scales: a line crowd spreads along a street, while a point crowd piles onto a corner. A raw-score merge therefore favours whichever kind clusters tighter. The default `fairness: "quota"` fills rank k with the kind furthest behind its **share of submissions** (`share · k − taken`), like a largest-remainder seat allocation. Ties go to the higher `kindNormalizedScore`, then score, then id. When one kind runs out, the other fills the rest (City Edit's `rankRouteProposals` backfill). `fairness: "score"` is a plain merge by score.

| Test | Quota | Raw score |
|---|---|---|
| 200 seeded layouts, equal split: mean point share of the top 10 | **0.500** (required: 0.45–0.55) | 0.490 |
| 100 seeded layouts, 80/20 split | **0.800** (proportional to submission share) | n/a |
| tight point crowds, diffuse lines, equal split | **0.5** | 1.0 (all points) |

The synthetic layouts happen to be balanced, so a raw merge is nearly fair there too. The third row shows why the quota is the default: it holds whatever the layout.

### 6. Identify (`60-assemble-hotspots.ts`)

`id = "hs-" + kind initial + 64-bit FNV-style hash of the anchor`, where the **anchor** is the earliest member (`createdAt`, then id). New submissions are always newer, so a hotspot keeps its id as members join and as unrelated submissions arrive. Tested: a joining member keeps its hotspot's id, and over 90 % of ids survive. The id changes only if the anchor leaves (a split or a deletion) or the hotspot merges into an older one. That is what a Tales conversation ties to.

### 7. Summarize (`70-summarize-hotspot.ts`)

`summarizeHotspot(h, subs, { labelOf })` returns plain data:

- `submissionsHere` (n) of `submissionsInArea` (N): every submission of either kind whose brush or stroke (width included) touches the footprint, cleaned exactly as `findHotspots` cleans input;
- distinct `people`, plus whole-hotspot `support` / `oppose` / `both` (all for / all against / some of each, adding up to `people`), read from the hotspot so the panel and the ranking can't disagree;
- `types`, one row per type: submissions, people, support, oppose, both. The leading type comes first, by support;
- `leadingType` (labelled) and `otherTypes`: `[label, people]` for every type after the leading one;
- the representative's numbers (`widthM`, `shape`, `lengthM`, `center`);
- a `votesLine` such as `"4 people: bench 2 for, 1 against; street tree 2 for"`.

The copy follows the City Edit shepherd's prompt rules: plain literal phrases, distinct people rather than vote sums, and no "!" or "→".

## Contract

The types live in `05-define-the-contract.ts`; this is the summary.

```ts
type Kind = "point" | "line"; type XYZ = [number, number, number];   // local ENU metres, z = surface height
interface Submission { id; kind; typeId; widthM; shape?: "circle" | "square"; color; coords: XYZ[]; waypoints?; authorId;
                       votes: { voterId; dir: 1 | -1 }[]; createdAt }
interface Hotspot   { id; kind; rank; score; kindNormalizedScore; anchorId;
                      representative: { coords: XYZ[]; widthM; shape? }; center: XYZ; footprint: [x, y][];
                      memberIds: string[]; typeTally: TypeTally[]; people; support; oppose; both }
interface TypeTally { typeId; submissions; people; support; oppose; both }
interface HeatGrid  { originX; originY; cellM; width; height; point: Float32Array; line: Float32Array;
                      combined: Float32Array; pointScale; lineScale; exposureGamma }
findHotspots(subs, opts?: Partial<HotspotOptions>): { hotspots: Hotspot[]; heat: HeatGrid; skippedIds: string[]; duplicateIds: string[] }
summarizeHotspot(h, subs, { labelOf? }): HotspotSummary
```

Changes from the shepherd's draft:

- added `anchorId`, `center` (label/pin spot), `support`/`oppose`/`both` (PlaceSummary counting), `skippedIds`/`duplicateIds`, and `heat.combined` with its scales;
- the summary has `both`, `leadingType` and `otherTypes` for a one-to-one PlaceSummary mapping;
- heat is equal-total per submission (`heatReferenceWidthM`), not per area;
- votes are summed per voter (order-independent, rather than "last wins");
- widths are clamped to 0.05–100 m;
- `people` counts authors and voters;
- `summarizeHotspot` takes an optional `labelOf`.

## Tuning knobs (`DEFAULT_OPTIONS`)

| Knob | Default | What it does |
|---|---|---|
| `cellM` | 1 | Heat cell size (m). |
| `heatReferenceWidthM` | 2 | Every submission adds the heat of a brush this wide (line width or circle diameter), spread over its own brush. |
| `maxGridSide` | 2048 | Cells per side before `cellM` is coarsened. |
| `bounds` | data extent | Fix the heat grid to the project box. |
| `pointRadiusM` | 15 | How far (brush gap, after size and shape terms) a point may sit from its hotspot's seed. About a building frontage. |
| `pointSizeScaleM` | 4 | Metres of separation per e-fold width ratio (2× width ≈ 2.8 m). |
| `pointShapeSeparationM` | 8 | Extra separation between a circle and a square. Below `pointRadiusM`, so benches and trees on one corner share a hotspot (and its summary). Set it above `pointRadiusM` to split shapes. |
| `lineSampleM` | 4 | Line resampling step (m). The match grid is half this. |
| `lineMatchM` | 6 | Tolerance beyond B's half-width for "runs along". Keeps the two sides of a 30 m avenue apart. |
| `lineMatchProbes` | 24 | Most samples per line used to measure coverage. |
| `lineLinkDice` | 0.5 | Dice needed to share a hotspot. A line inside one 3× its length just qualifies. |
| `lineAverageIterations` | 2 | Refinement passes of the average line. |
| `lineAverageMaxMembers` | 64 | Members read by the average (the heaviest). |
| `voteWeight` | 1 | Heat/seed weight per net vote. |
| `heatFloor` | 0.25 | Lowest weight of a heavily opposed submission (it still shows). |
| `opposeWeight` | 1 | Supporters one opposer cancels in the score. |
| `fairness` | `"quota"` | `"quota"` (fair) or `"score"` (raw merge). |
| `minPeople` | 1 | Drop hotspots with fewer distinct people. A single proposal is a hotspot, as in City Edit (`TOP_PROPOSAL_MIN_NET = 0`). |
| `limit` | ∞ | Most hotspots returned. |
| `exposure`, `exposurePercentile`, `exposureGamma` | 0.6, 0.99, 0.5 | Combined heat: the 99th-percentile cell of each layer reaches darkness 0.6, after a square root. |

## Measured

On the lead's root vitest (Node 20, Apple Silicon, shared machine with load average 6–10):

- **5,000 submissions** (2,500 points and 2,500 lines of 80–350 m, in crowds of up to 560 lines): **331–400 ms** across runs of the test (389 ms after the equal-heat change). Best of 7 in `50-time-the-phases.ts`: weigh 38, heat 125, points 35, lines 134, whole 355 ms. One 100 km brush among them: 337 ms, thanks to the width clamp.
- The first version took 1,741 ms. Most of the gain came from comparing lines with seeds instead of all pairs, from `Math.sqrt` in place of `Math.hypot`, and from capsule row spans.

## For the lead (street3d-lead)

- **Call it** off the main thread if you like: it's pure, takes plain objects, and returns typed arrays, so a Web Worker can transfer the heat buffers. Re-run on each change, or batched as City Edit does (it is a few hundred ms at 5,000).
- Pass `bounds` set to the project box, so the heat grid stays put as submissions arrive and can be uploaded as one texture: `width × height` cells, row 0 = south, at `cellM` metres from (`originX`, `originY`).
- **Heat layer:** use `heat.combined` (0..1) as alpha for one ramp. For a per-kind view, `1 − exp(−scale · v^exposureGamma)` with `pointScale` / `lineScale`.
- **Hotspots:** draw `representative` (re-drape the line onto the surface; the point is a brush of `widthM` and `shape`), highlight `footprint`, put the rank pin at `center`, and use `kindNormalizedScore` for emphasis.
- **Summary panel / Tales:** call `summarizeHotspot(h, subs, { labelOf: (t) => typeLabel(t) })`. Tie the Tales room to `hotspot.id`; it survives new submissions, as explained in step 6.
- **PlaceSummary mapping** (`60-describe-hotspots/place_summary.py`, copied from City Edit). Every field maps one-to-one, with no arithmetic on your side:

  | `PlaceSummary` field | `HotspotSummary` source |
  |---|---|
  | `voters` | `people` (distinct authors + voters) |
  | `support` | `support` (all for) |
  | `oppose` | `oppose` (all against) |
  | `both` | `both` (some of each). `support + oppose + both = people`, so "neither" is always 0. |
  | `other_types` | `otherTypes`: `[label, people]` for each type after the leading one (`leadingType` is `types[0]`, the room's subject). Labels come from your `labelOf`. |
  | `blocks_total`, `blocks_voted` | `None`. Hotspots have no blocks. Instead, `submissionsHere` (n) of `submissionsInArea` (N) gives the "n of N" line, as your `prompt_for` already writes it. |
  | `assets`, `lanes` | `None` (no existing-conditions data for Exit 12N yet). |
  | `as_of` | Your clock. |

  `describe_hotspots.summary_for` passes `both` through directly and uses the posted `otherTypes`, building it from `types[1:]` only when it is absent (the same list).

## Files

In Finder order. Each test sits beside the file it tests and shares its name.

| File | Job |
|---|---|
| `00-find-hotspots.ts` | Front door: the whole public API (`findHotspots`, `summarizeHotspot`, `DEFAULT_OPTIONS`, the types). |
| `05-define-the-contract.ts` | Types and `DEFAULT_OPTIONS`. |
| `07-measure-geometry.ts` | Shared plan-view geometry: resampling, distances, capsule spans, outlines, medians, ids. |
| `10-weigh-submissions.ts` (+ `.test.ts`) | Cleaning, canonical order, votes, weights. |
| `20-paint-heat.ts` (+ `.test.ts`) | Heat layers, equal heat per submission, exposure. |
| `30-group-points.ts` (+ `.test.ts`) | Point grouping and the average point. |
| `40-group-lines.ts` (+ `.test.ts`) | Line matching, grouping and the average line. |
| `50-rank-fairly.ts` (+ `.test.ts`) | People-based score and the fair point/line merge. |
| `60-assemble-hotspots.ts` (+ `.test.ts`) | Runs steps 10–50 in order; ids, anchors and centres. Its test covers determinism, identity and performance. |
| `70-summarize-hotspot.ts` (+ `.test.ts`) | Panel and prompt data (maps onto PlaceSummary). |
| `check-it-works/10-build-test-submissions.ts` | Small builders for hand-made test submissions. |
| `check-it-works/20-make-synthetic-submissions.ts` | Seeded synthetic datasets (crowds and noise). |
| `check-it-works/30-render-png.ts` | Renders a result to PNG (pure Node). |
| `check-it-works/40-draw-demo-pngs.ts` | Script: three demo datasets → `shots/hotspots-*.png`. |
| `check-it-works/50-time-the-phases.ts` | Script: per-phase timing, best of N. |

Borrowed ideas and code are logged in `BORROWED.md`.
