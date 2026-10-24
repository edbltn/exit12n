Scan the structures from measured data: trees from the 2021 LiDAR canopy, buildings from the city's LOD2 model, bridge decks, elevated stations, piers and seawalls from the planimetrics, so the viewer raises what is really there instead of heuristics.

The scan box is lat 40.7920 to 40.8260, lon -73.9790 to -73.9450: the study area's land and a margin. Everything is written in the project's local frame (metres east and north of 40.81765, -73.961037, the flat frame of `local_xy` in `10-fetch-the-ground`, whose `10-measure-in-local-metres.py` both steps import), with heights as absolute NAVD88 metres, the datum of `10-fetch-the-ground/data/heights.f32`. NYC data comes in EPSG:2263 and NAVD88 in US survey feet; one foot is 1200/3937 m.

The datum step matters. The LiDAR header says NAD83(2011) (EPSG:6539, the same numbers as EPSG:2263). The city footprints, OpenStreetMap and the other steps are WGS84. pyproj's default EPSG:2263 to EPSG:4326 path treats NAD83 as WGS84. In the first run that left the LiDAR and LOD2 positions about 0.93 m south and 0.12 m east of the city footprints: the overlap (IoU) of footprints and class-6 cells rose from 0.769 to 0.802 only when the footprints were shifted 1 m south. The scan now converts EPSG:6539 to WGS 84 (G2139). The overlap is 0.803 unshifted, its best. The scan's ground agrees with the 3DEP grid to a median of 6 cm.

Run it with `.venv/bin/python 15-scan-the-structures/00-scan-the-structures.py --scratch DIR`. It downloads about 8.6 GB of LiDAR over FTP (three connections by default, at most four), one tile at a time per connection into `DIR`, and deletes each tile once it is rasterised. A rerun skips the tiles already in `data/tiles/`, and the CityGML member stays cached in `DIR`. Progress is logged to `data/scan.log`.

## How the trees are found

The NYC 2021 LiDAR (Eagleview, flown 12 to 21 May 2021, near leaf-on) is classified: 2 ground, 5 high vegetation, 6 building, 9 water. Each tile becomes 0.5 m rasters: the ground mean, the high-vegetation maximum, the building maximum and the first-return maximum (the surface model). The ground is filled from the nearest measured cell, using water where there is no ground. The canopy height is high vegetation minus the ground, kept where class-5 returns are dense and not on a roof that the tree does not overtop.

Crowns are the local maxima of the smoothed canopy (a window that widens with height, after Popescu and Wynne; at least 3 m tall). From each maximum a watershed grows the crown over canopy taller than 2 m. Crowns narrower than 1 m in radius are dropped, and so are crowns narrower than a twelfth of their height. The automated class 5 keeps facade strips, spires and poles; it seems to stop at about 53 m (175 ft). Footprints widened by 1 m mask most of them, and slenderness catches the rest: real crowns here have a height-to-radius ratio of about 3, the strips about 25. NYC Parks inventory trees within 3 m of a crown give it a trunk diameter and species.

## Outputs

These are in `data/`, which is gitignored:

- `trees.json`: `[x, y, groundZ, heightM, crownRadiusM, dbhIn|null, species|null]` per crown.
- `trees.i16` (+ `.gz`) and `trees-web.json`: the same crowns for the web, one int16 per field per tree (decimetres across, centimetres up, tenths of an inch; the species as an index into the list in the JSON).
- `chm.f32` / `chm.json` / `chm.png`: the canopy height at 1 m, north row first, and a grey preview (darker is taller).
- `buildings.f32` / `buildings.json`: LOD2 triangles as float32 xyz. The index gives each building's `offset`, `count` and `roofCount` in vertices, roof first.
- `buildings.i16` (+ `.gz`) and `buildings-web.json`: the same vertices for the web, as int16 centimetres from each building's centre (coarser steps for a building over 655 m across); each span is `[offset, count, roofCount, originX, originY, originZ, scale]`.
- `buildings-missing.json`: footprint BINs that show class-6 returns in 2021 but have no LOD2 model.
- `decks.json`: bridge, rail-bridge, pedestrian-bridge and elevated-station rings, with a deck height per vertex and a thickness, plus tunnel portals as rings.
- `piers.json`: pier and seawall rings with their deck height, and the pierhead and bulkhead lines.
- `surfaces.json`, `surfaces.png`, `surfaces-middle.png` (each `.png` with a `.gz`): the ground's surface classes for the viewer, see below.
- `scan.json`: counts, tiles, flight dates, timings, sanity numbers, sources and unit conversions.
- `tiles/`: the per-tile rasters that make a rerun cheap.

Every output is checked against its pydantic model (`60-write-the-structures.py`) before it is written. `00-scan-the-structures.py --pack-only` writes the web copies of an existing `data/` without the LiDAR or the network. On 2026-10-23 the split scan, run over the cached tiles and the cached CityGML member into a scratch folder, wrote every output byte for byte the same as the one-file script had (scan.json differs only in its timings and file sizes).

## The ground's surfaces

`65-paint-the-surfaces.py` gives every cell near the ground a class the viewer textures up close instead of the blurry ortho: asphalt (the planimetrics' roadbed), concrete (their sidewalks and medians), grass (OpenStreetMap's lawns, parks, gardens, pitches and meadows from step 10's site.json), leaf litter (woods and scrub, and the park floor under the LiDAR's high vegetation, leaf-off), water (the LiDAR's water returns with no ground, OSM's water, and the river the fetch step flattened in the DEM), or none (everything else, and under the LiDAR's buildings, where the ortho shows). Later classes win in that order; buildings clear all; nothing outside the easement and the neighbourhood. The rasters are 0.5 m over the inner grid (2206 × 2817, 0.12 MB) and 1 m over the neighbourhood's grid (3223 × 3443, 0.20 MB), paletted PNGs whose palette entry k is grey 40 k, so the viewer reads a class from a texel's red. `--surfaces-only` repaints them from the cached tiles and step 10's planimetrics.json in about 4 s.

## Files

- `00-scan-the-structures.py`: Scan in story order: the LiDAR tiles, the buildings, the canopy and its crowns, the decks and piers, the ground's surfaces, the sanity numbers and scan.json (or, with `--pack-only`, only the web copies; with `--surfaces-only`, only the surfaces).
- `05-lay-the-scan-grid.py`: Lay the 0.5 m scan grid over the box and keep what every part shares: the log, polygons in local metres, a raster's median inside a polygon.
- `10-read-the-lidar.py`: Find, download, rasterise and merge the LiDAR tiles (ground and water means, vegetation and building maxima, the first-return surface) (test beside it).
- `15-read-the-city-data.py`: Read NYC Open Data through Socrata, paged and limited to the box.
- `20-model-the-ground-and-canopy.py`: Model the terrain and the canopy height from the merged rasters, and write the canopy at 1 m with a preview.
- `30-find-the-crowns.py`: Find the crowns in the canopy and join the Parks inventory's trunks and species (test beside it).
- `40-model-the-buildings.py`: Read the LOD2 model from the cached CityGML member, triangulate it roof first, and find the 2021 buildings it lacks (test beside it).
- `50-set-the-decks-and-piers.py`: Set the decks' heights from the elevation points or the surface, keep the portals, set the piers and seawalls, and report the known structures (test beside it).
- `60-write-the-structures.py`: Check each output against its pydantic model, write it, and pack the trees and buildings for the web (test beside it).
- `65-paint-the-surfaces.py`: Paint the ground's surface classes (asphalt, concrete, grass, leaf litter, water) at 0.5 m and 1 m from step 10's planimetrics and features and the LiDAR's classes, as paletted PNGs with surfaces.json (test beside it).
