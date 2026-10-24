# Borrowed from City Edit

City Edit checkout: `~/Documents/city-edit`, commit `10cb1bdd5c395d9cea828d1c144b5613bde0e856` (read 2026-10-19).
Each entry: what was copied, from where, into where, and what changed, so upstream changes can be pulled later.

| Copied into | Source (City Edit path) | Changes |
|---|---|---|
| `40-vote-on-proposals/nyc-proposal-types.json` | `server/data/vote_type_hierarchies/nyc-proposals.json` | Verbatim copy (38 vote types with point/route kind and one-line descriptions). Read by `proposal-types.ts`, which adds per-type drawing defaults. |
| `40-vote-on-proposals/50-serve-the-votes.py` (pattern only) | `server/vote_identity.py` | Not copied: the storage/counting identity split (sha256 of the browser's voter id owns rows; a coarser ip hash is the counting key) is re-implemented in 60 lines with `VOTE_COUNT_IDENTITY` defaulting to `device` because a local app sees one IP. |
| `60-describe-hotspots/tales_link.py` | `server/tales_link.py` (commit `51a88e8b3aaf`) | Verbatim: the `cityedit.tales.link.v1` signed open-link contract (`build_link`, `verify`, gates `voters_required`/`threads_for_voters`). `turn_prompt` imports `place_summary` from the same folder, which also travelled. |
| `60-describe-hotspots/place_summary.py` | `server/place_summary.py` (commit `51a88e8b3aaf`, agent ce-tales-stats, PRD 0013) | Verbatim: the templated "N people voted on this (...)" / "Other votes" / "Already" lines. Hotspots feed it `blocks_total=None` (no blocks here) and `assets=None` (no existing-conditions data for the box yet). |
| `40-vote-on-proposals/icons/*.svg` (21 files) | `client-react/public/icons/*.svg` (commit `51a88e8b3aaf`) | Verbatim. `iconFor()` in `10-define-proposal-types.ts` re-implements `themes.ts` `iconForLabel` + `server/presets.py`'s label → icon table by keyword, extended for the types that table lacks (bus lane → transit, curb cut → accessibility, ...). |
| `20-show-the-ground/90-style-the-page.css` (tokens and recipes) | `client-react/src/styles/globals.css` (tokens 9-54, 249-309, 400-457; pins 2076-2410; cards and stepper 2418-3230; cast buttons 1135-1176), `components/VoteTypeSelector/VoteTypeSelector.css`, `components/SelectionPanel/SelectionPanel.css`, `components/TopBar/TopBarFloat.css` | Re-typed, not copied: the colour tokens, plate recipe (translucent paper, blur, hairline, sheen), type scale (Red Hat Mono), 44 px controls, 380 px rail, cast buttons, card and stepper. Values are the same; selectors are this app's. (The kite and pin CSS and the pin SVG paths from `GraphLayer/voteTypeIcon.ts` were dropped on 2026-10-23, when the proposals became 3D objects on the map.) |
| `55-show-hotspots/10-paint-the-heat.ts` (ramp) | `client-react/src/mapStyles.ts` (the "amber" heat ramp: warm, hot, peak, tip) | The four colours and their stops; alpha is this app's (lower, over satellite imagery). |
| `20-show-the-ground/models/trees/tree1_cityedit.glb` … `tree5_cityedit.glb` (65, 55, 559, 291, 85 KB) | `client-react/public/models/trees/` (commit `d7631d899f33`) | Verbatim (SHA-256 as in City Edit's README: `ac11933e…`, `19e02eb4…`, `54a5cd02…`, `a356f83e…`, `647593f8…`). Since 2026-10-24 the viewer loads them for every tree chunk nearer than 120 m to the camera (1.05 MB, 45,952 triangles for the five), after the ground. Supplied to City Edit by Morwenna; its README states no separate licence, and the City Edit repository is AGPL-3.0. |
| `20-show-the-ground/models/trees/lod/tree{1..5}_cityedit-low.glb` (19, 7, 35, 21, 17 KB) and `-medium.glb` (22, 11, 121, 60, 20 KB), `lod/manifest.json` | `client-react/public/models/trees/lod/` (same commit; built by City Edit's `scripts/build_tree_lods.py`) | Verbatim. The viewer loads the five `-medium` files (233 KB, 7,739 triangles in all) for tree chunks 120 to 400 m from the camera, bakes each level into one vertex-coloured geometry (colours lifted ×1.3, as City Edit lifts them; the decimated trunks' faces turned back), and gives the far crowns the originals' mean canopy green. The `-low` files are no longer loaded (their decimation looked janky up close). Same licence note. |

# Borrowed CC0 assets (2026-10-23)

Downloaded into the scratchpad first, then only the files used were vendored, each with its licence beside it.
Everything is CC0 1.0. Sizes are of the vendored files.

| Vendored as | Source | Changes |
|---|---|---|
| `40-vote-on-proposals/models/bench.glb` (3.6 KB) | Kenney Furniture Kit 2.0, `bench.glb` | Repacked with gltf-transform (dedup, weld, meshopt). The viewer swaps the kit's unlit materials for matte Lambert ones of the same colour. |
| `40-vote-on-proposals/models/chair.glb` (3.6 KB), `table.glb` (2.9 KB), `planter.glb` (5.4 KB) | Kenney Furniture Kit 2.0, `chair.glb`, `tableRound.glb`, `pottedPlant.glb` | Same. |
| `40-vote-on-proposals/models/young-tree.glb` (5.8 KB) | Kenney Nature Kit 2.1, `tree_oak.glb` | Same; the viewer recolours its teal leaves green (#6e9a45) and its orange bark brown (#6f5a48). |
| `40-vote-on-proposals/models/lamp.glb` (15 KB), `traffic-light.glb` (17 KB), `cone.glb` (15 KB), `barrier.glb` (15 KB) | Kenney City Kit (Roads) 2.2, `light-curved.glb`, `traffic-light.glb`, `construction-cone.glb`, `construction-barrier.glb` | Same, with the kit's shared `Textures/colormap.png` embedded in each file. |
| `40-vote-on-proposals/models/parasol.glb` (15 KB) | Kenney City Kit (Commercial) 2.1, `detail-parasol-a.glb` | Same, colour map embedded. |
| `40-vote-on-proposals/models/food-truck.glb` (41 KB) | Kenney Car Kit 3.1, `delivery.glb` | Same, colour map embedded. |
| `40-vote-on-proposals/models/License-Kenney.txt` | The kits' `License.txt` | Verbatim. |
| `20-show-the-ground/textures/asphalt.jpg` (74 KB), `concrete.jpg` (26 KB), `grass.jpg` (84 KB), `leaf-litter.jpg` (83 KB) | ambientCG Asphalt031, Concrete034, Grass004, Ground023 (1K-JPG sets) | The colour map only, resized to 512 px, JPEG quality 82. |

In all: 155 KB of CC0 models (under the 3 MB the brief allows) and 268 KB of textures (under 2 MB); none is in the first paint.
