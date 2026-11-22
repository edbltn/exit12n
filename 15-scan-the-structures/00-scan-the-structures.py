"""Scan the structures from measured data: trees from the 2021 LiDAR canopy, buildings from the city's
LOD2 model, bridge decks, elevated stations, piers and seawalls from the planimetrics.

Everything is written in the project's local frame: metres east (x) and north (y) of the origin
(Exit 12N's 40.81765, -73.961037, or the area's when EXIT12N_AREA is set), the flat-earth frame of `local_xy` in 10-fetch-the-ground; heights are absolute
NAVD88 metres, the datum of the USGS 3DEP grid in 10-fetch-the-ground/data/heights.f32.

The story, one module each: 05 lay the scan grid, 10 read the LiDAR, 15 read the city's data, 20 model
the ground and the canopy, 30 find the crowns, 40 model the buildings, 50 set the decks and piers,
60 write the structures (and their compact web copies), 65 paint the ground's surfaces, 70 lay the streets.

Sources (free, keyless):
  LiDAR      NYC 2021 (Eagleview, flown 12-21 May 2021), LAS 1.4 point format 6, EPSG:2263 US ft, NAVD88 US ft.
  Buildings  NYC 3D Building Model (tnru-abg2), DA13_3D_Buildings_Merged.gml (CityGML 1.0 LOD2, EPSG:2263 ft).
  Footprints 5zhs-2jue (to list buildings standing in 2021 with no LOD2 model).
  Trees      NYC Parks Forestry Tree Points hn5i-inap (dbh, genusspecies), joined to the LiDAR crowns.
  Decks      Planimetrics Transportation Structures r9cu-9r7b, Railroad Structure dwer-xbgx, Elevation Points 9uxf-ng6q.
  Piers      Planimetrics Hydrography Structures 6hbv-tek4; Digital City Map usmc-hn5p pierhead and bulkhead lines.

Outputs in data/ (gitignored): trees.json (+ trees.i16, trees-web.json), chm.f32/chm.json/chm.png,
buildings.f32/buildings.json (+ buildings.i16, buildings-web.json), buildings-missing.json, decks.json,
piers.json, surfaces.json with surfaces.png and surfaces-middle.png (the ground's surface classes),
surfaces-ground.* and surfaces-lines.* (the streets' vector surfaces, curbs and markings), scan.json,
scan.log, tiles/<tile>.npz (per-tile 0.5 m rasters, which make a rerun skip the tiles already done); every
.i16 and .png has a .gz sibling. LAS tiles are downloaded to --scratch and deleted once
rasterised.

Run:  .venv/bin/python 15-scan-the-structures/00-scan-the-structures.py [--scratch DIR] [--ftp-connections 3]
      .venv/bin/python 15-scan-the-structures/00-scan-the-structures.py --pack-only   (the web copies of data/, no download)
      .venv/bin/python 15-scan-the-structures/00-scan-the-structures.py --surfaces-only   (only the surfaces and the streets, from the cached tiles)
      .venv/bin/python 15-scan-the-structures/00-scan-the-structures.py --lines-only   (only surfaces-lines: the markings and the railways)
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import os
import sys
import tempfile
import time
from pathlib import Path

import numpy as np
import httpx

# The geometry both pipelines share lives in step 10 (measure_in_local_metres); this step also runs on its own.
sys.path.insert(1, str(Path(__file__).resolve().parent.parent / "10-fetch-the-ground"))

from clip_packed_structures import compact_packed_structures  # noqa: E402
from clip_surface_tiles import compact_surface_tiles  # noqa: E402
from thin_the_street_surfaces import thin_surface_tiles  # noqa: E402
from find_the_crowns import tree_rows  # noqa: E402
from lay_the_scan_grid import AREA, BOX, USER_AGENT, Grid, log, open_log, rings_of  # noqa: E402
from measure_in_local_metres import FRAME_CRS, ORIGIN, US_FT_M, Frame  # noqa: E402
from pick_the_area import data_folder  # noqa: E402
from model_the_buildings import GML_MEMBER, GML_ZIP, build_buildings, fetch_gml_member, missing_buildings, parse_buildings  # noqa: E402
from model_the_ground_and_canopy import make_chm, make_dtm, write_chm  # noqa: E402
from paint_the_surfaces import paint_surfaces  # noqa: E402
from lay_the_streets import lay_streets  # noqa: E402
from read_the_city_data import DATASETS, SOCRATA, box_wkt, socrata  # noqa: E402
from read_the_lidar import LIDAR_URL, ftp_listing, mosaic, scan_tiles, tiles_for_box  # noqa: E402
from set_the_decks_and_piers import scan_decks, scan_piers  # noqa: E402
from write_the_structures import (  # noqa: E402
    BuildingsFile, DecksFile, MissingFile, PiersFile, ScanSummary, TreesFile, pack_buildings, pack_existing, pack_trees, write_json,
)

HERE = Path(__file__).resolve().parent
DATA = data_folder(HERE, AREA)
GROUND = data_folder(HERE.parent / "10-fetch-the-ground", AREA)
ORIGIN_JSON = {"lat": ORIGIN[0], "lon": ORIGIN[1]}


def arguments(argv: list[str] | None) -> argparse.Namespace:
    p = argparse.ArgumentParser(description=(__doc__ or "").split("\n")[0])
    p.add_argument("--out", type=Path, default=DATA)
    p.add_argument("--scratch", type=Path, default=Path(os.environ.get(
        "EXIT12N_SCAN_SCRATCH", Path(tempfile.gettempdir()) / "exit12n-scan")),
        help="where LAS tiles are downloaded (each is deleted once rasterised) and the GML member is cached")
    p.add_argument("--ftp-connections", type=int, default=3, help="parallel FTP downloads (at most 4)")
    p.add_argument("--pack-only", action="store_true", help="write the web copies (trees.i16, buildings.i16, .gz) of an existing data folder")
    p.add_argument("--surfaces-only", action="store_true", help="paint only the ground's surfaces, from the cached tiles and step 10's data")
    p.add_argument("--lines-only", action="store_true",
                   help="lay only surfaces-lines (the markings and the railways), leaving surfaces-ground and the names as they are")
    return p.parse_args(argv)


def lidar_tiles(frame: Frame, g: Grid, out: Path, scratch: Path, connections: int) -> tuple[dict, list[str]]:
    """Every tile over the box rasterised (the cached ones skipped); returns the tiles' facts and their names."""
    # a park area's board is a long strip on a slant: only the tiles it touches (region.json, step 10), not its whole box
    board = json.loads((GROUND / "region.json").read_text())["neighbourhood"]["outlines"] if AREA else None
    tiles = tiles_for_box(frame, **BOX, board=board)
    log(f"lidar tiles intersecting the box: {len(tiles)}: {' '.join(tiles)}")
    facts_now = json.loads((out / "tiles" / "facts.json").read_text()) if (out / "tiles" / "facts.json").exists() else {}
    done = {t for t in tiles if (out / "tiles" / f"{t}.npz").exists() and facts_now.get(t, {}).get("frame") == "->".join(FRAME_CRS)}
    if set(tiles) - done:
        listed = ftp_listing()
        absent = [t for t in tiles if t not in listed and t not in done]
        if absent:
            log(f"lidar tiles not on the FTP (never delivered: river or New Jersey): {' '.join(absent)}")
        tiles = [t for t in tiles if t in listed or t in done]
    return scan_tiles(tiles, frame, g, scratch, out / "tiles", max(1, min(connections, 4))), tiles


def buildings(client: httpx.Client, frame: Frame, g: Grid, out: Path, scratch: Path) -> tuple[np.ndarray, list[dict], list, dict]:
    """The LOD2 buildings in the box, written with their web copy."""
    deflated, gml_info = fetch_gml_member(client, scratch)
    lon = np.r_[BOX["west"], BOX["east"], BOX["east"], BOX["west"]]
    lat = np.r_[BOX["south"], BOX["south"], BOX["north"], BOX["north"]]
    X, Y = frame.to_2263(lon, lat)
    raw = parse_buildings(deflated, (X.min() - 50, Y.min() - 50, X.max() + 50, Y.max() + 50))
    bverts, bindex, grounds = build_buildings(raw, frame, g)
    write_json(out / "buildings.json", BuildingsFile, {
        "origin": ORIGIN_JSON,
        "source": f"NYC 3D Building Model (tnru-abg2, ~2014), {GML_ZIP} :: {GML_MEMBER}; LOD2 Roof/Wall/Ground "
                  "surfaces, earcut-triangulated; buildings.f32 is float32 x,y,z triangle vertices",
        "units": "local metres; z absolute NAVD88 metres", "offsetsIn": "vertices",
        "roofFirst": "each building's first roofCount vertices are its roof triangles",
        "count": len(bindex), "vertexCount": int(len(bverts)), "buildings": bindex})
    bverts.tofile(out / "buildings.f32")
    pack_buildings(out, bverts, bindex)
    return bverts, bindex, grounds, gml_info


def sanity_numbers(client: httpx.Client, frame: Frame, g: Grid, trees: list, rows: np.ndarray, cols: np.ndarray, bindex: list[dict], grounds: list) -> dict:
    """Riverside Park's trees between W 96th and W 125th St, the tallest trees, Grant's Tomb's height."""
    sanity: dict = {}
    park = socrata(client, DATASETS["parks"], "signname='Riverside Park'")
    rp_mask = np.zeros((g.height, g.width), bool)
    for f in park:
        for rings in rings_of(f["geometry"], frame):
            w = g.window_of(rings[0])
            if w:
                rp_mask[w[0]:w[2], w[1]:w[3]] |= g.mask(rings, w)
    _, y96 = frame.from_lonlat(-73.9745, 40.7985)   # W 96th St at Riverside Drive
    _, y125 = frame.from_lonlat(-73.9605, 40.8180)  # W 125th St at the river
    in_park = [t for t, rw, cl in zip(trees, rows, cols) if rp_mask[rw, cl] and y96 <= t[1] <= y125]
    sanity["riversideParkTrees96to125"] = len(in_park)
    sanity["riversideParkMatched"] = sum(t[5] is not None for t in in_park)
    sanity["tallestTreeM"] = max((t[3] for t in trees), default=None)
    sanity["treesOver35m"] = sum(t[3] >= 35 for t in trees)
    gx, gy = frame.from_lonlat(-73.96308, 40.81347)  # Grant's Tomb
    best = None
    for b, rings in zip(bindex, grounds):
        c = np.concatenate(rings).mean(axis=0)
        dd = math.hypot(c[0] - gx, c[1] - gy)
        if best is None or dd < best[0]:
            best = (dd, b)
    if best:
        sanity["grantsTomb"] = {"bin": best[1]["bin"], "roofZ": best[1]["roofZ"], "groundZ": best[1]["groundZ"],
                                "heightM": round(best[1]["roofZ"] - best[1]["groundZ"], 1), "distanceM": round(best[0], 1)}
    return sanity


SCAN_NOTES = {
    "conversions": {
        "horizontal": "EPSG:2263 numbers read as EPSG:6539 (NAD83(2011) / NY Long Island, US ft, the LAS header's "
                      "CRS) -> EPSG:9057 WGS 84 (G2139) with pyproj (about 0.9 m north, 0.1 m west of the NAD83 "
                      "position) -> local metres: x = (lon - lon0)·111320·cos(lat0), y = (lat - lat0)·111320; LiDAR tiles "
                      "use a quadratic fit to pyproj per tile (checked to 1 cm)",
        "vertical": "NAVD88 US ft × 1200/3937 = NAVD88 m (GEOID18 per the vendor report); same datum as 3DEP",
        "usSurveyFootM": US_FT_M, "lidarScale": "LAS scale × X/Y/Z + offset, in US ft"},
    "notes": ["DTM = class-2 mean per 0.5 m cell, class-9 water mean where no ground, gaps filled from the nearest "
              "measured cell then smoothed", "CHM = class-5 max - DTM where 3x3 class-5 count >= 3, not on roofs",
              "crowns: Gaussian sigma 1 cell, local maxima within a Popescu-Wynne window (min 3 m), watershed "
              "over CHM > 2 m, radius = sqrt(area/pi) >= 1 m and >= height/12",
              "canopy masked by NYC footprints and LOD2 footprints widened 1 m"],
}


def main(argv: list[str] | None = None) -> int:
    a = arguments(argv)
    out: Path = a.out
    if a.pack_only:
        packed = pack_existing(out)
        if AREA is None:
            packed["onBoard"] = compact_packed_structures(out, GROUND / "region.json")
        print(json.dumps(packed, indent=1))
        return 0
    if a.lines_only:
        lay_streets(out, GROUND, Frame(ORIGIN), lines_only=True)
        if AREA is None:
            compact_surface_tiles(out, GROUND / "region.json", ("surfaces-lines",))
            thin_surface_tiles(out, ("surfaces-lines",))
        return 0
    if a.surfaces_only:
        paint_surfaces(out, GROUND, Grid.over(Frame(ORIGIN), BOX), Frame(ORIGIN))
        lay_streets(out, GROUND, Frame(ORIGIN))
        if AREA is None:
            compact_surface_tiles(out, GROUND / "region.json")
            thin_surface_tiles(out, ("surfaces-ground", "surfaces-lines"))
        return 0
    out.mkdir(parents=True, exist_ok=True)
    a.scratch.mkdir(parents=True, exist_ok=True)
    open_log(out / "scan.log")
    log("=" * 20, "scan the structures", dt.datetime.now().isoformat(timespec="seconds"))
    timings: dict[str, float] = {}
    t_all = t0 = time.time()
    frame = Frame(ORIGIN)
    g = Grid.over(frame, BOX)
    log(f"grid {g.width}x{g.height} cells of {g.cell} m over x {g.x0:.1f}..{g.x1:.1f}, y {g.y0:.1f}..{g.y1:.1f}")
    client = httpx.Client(headers={"User-Agent": USER_AGENT}, timeout=180, follow_redirects=True)
    where_box = f"intersects(the_geom,'{box_wkt(BOX)}')"

    # 1. LiDAR tiles -> rasters
    tile_facts, tiles = lidar_tiles(frame, g, out, a.scratch, a.ftp_connections)
    timings["lidarTiles"] = time.time() - t0
    t0 = time.time()
    r = mosaic(tiles, g, out / "tiles")
    dtm = make_dtm(r)
    timings["mosaic"] = time.time() - t0
    log(f"rasters: ground in {100 * (r['ground_n'] > 0).mean():.1f}% of cells, high vegetation in "
        f"{100 * (r['veg_n'] > 0).mean():.1f}%, class-6 in {100 * (r['bld_n'] > 0).mean():.1f}%")

    # 2. buildings (before the trees: their footprints keep roofs and towers out of the canopy)
    t0 = time.time()
    bverts, bindex, grounds, gml_info = buildings(client, frame, g, out, a.scratch)
    timings["buildings"] = time.time() - t0
    log(f"buildings: {len(bindex)} LOD2 buildings in the box, {len(bverts) // 3} triangles, {timings['buildings']:.0f} s")
    fps = socrata(client, DATASETS["footprints"], where_box)
    missing, built = missing_buildings(fps, bindex, grounds, r["bld_n"], g, frame)
    write_json(out / "buildings-missing.json", MissingFile, {
        "origin": ORIGIN_JSON,
        "source": f"footprints {DATASETS['footprints']} whose BIN has no LOD2 model and which LOD2 footprints cover "
                  "under 50%, yet 2021 LiDAR class-6 returns cover at least half (15 m² or more)",
        "count": len(missing), "bins": [m["bin"] for m in missing], "buildings": missing}, indent=1)
    log(f"buildings: {len(fps)} footprints in the box, {len(missing)} standing in 2021 with no LOD2 model")

    # 3. canopy, crowns + inventory
    t0 = time.time()
    chm = make_chm(r, dtm, built)
    log(f"canopy: CHM > 2 m in {100 * (chm > 2).mean():.1f}% of cells after masking "
        f"{100 * built.mean():.1f}% of the box as building footprints")
    inv = socrata(client, DATASETS["trees"], f"within_box(location,{BOX['north']},{BOX['west']},{BOX['south']},"
                  f"{BOX['east']}) AND tpstructure='Full'", fmt="json")
    trees, rows, cols, matched = tree_rows(chm, dtm, g, frame, inv)
    timings["crowns"] = time.time() - t0
    log(f"trees: {len(trees)} crowns from the canopy in {timings['crowns']:.0f} s")
    log(f"trees: {len(inv)} inventory trees (Full) in the box, {matched} matched to a crown within 3 m")
    flown = sorted({f["flownFrom"] for f in tile_facts.values()} | {f["flownTo"] for f in tile_facts.values()})
    write_json(out / "trees.json", TreesFile, {
        "origin": ORIGIN_JSON,
        "source": f"NYC 2021 LiDAR ({LIDAR_URL}), class 5 over class 2, 0.5 m CHM, watershed crowns; "
                  f"dbh/species from NYC Parks Forestry Tree Points {DATASETS['trees']} within 3 m",
        "flownOn": [flown[0], flown[-1]] if flown else None, "count": len(trees),
        "fields": ["x", "y", "groundZ", "heightM", "crownRadiusM", "dbhIn", "species"], "trees": trees})
    pack_trees(out, trees)
    write_chm(out, chm, g, frame, LIDAR_URL)

    # 4. decks, 5. piers and seawalls, pierhead and bulkhead lines
    t0 = time.time()
    decks, portals, sanity_decks, ep = scan_decks(client, frame, g, dtm, r["dsm"], where_box)
    timings["decks"] = time.time() - t0
    write_json(out / "decks.json", DecksFile, {
        "origin": ORIGIN_JSON,
        "source": f"Planimetrics {DATASETS['transport']} (2300 bridge, 2320 rail bridge, 2330 pedestrian bridge; 2310 "
                  f"portals) and {DATASETS['railroad']} (2140 elevated station); deck surface from Elevation Points "
                  f"{DATASETS['elevation']} sub_code 300020 along the structure, else the 2021 first-return DSM "
                  "median inside the ring minus 0.3 m",
        "decks": decks, "portals": portals}, indent=1)
    piers, lines = scan_piers(client, frame, g, r["dsm"], where_box)
    write_json(out / "piers.json", PiersFile, {
        "origin": ORIGIN_JSON,
        "source": f"Planimetrics Hydrography Structures {DATASETS['hydro']} (2800 piers, 2820 seawalls; elevation in "
                  f"US ft); Digital City Map {DATASETS['dcm']} pierhead and bulkhead lines",
        "piers": piers, "lines": lines}, indent=1)
    npier = sum(p["kind"] == "pier" for p in piers)

    # 6. the ground's surfaces (from step 10's planimetrics and features, and the tiles)
    paint_surfaces(out, GROUND, g, frame)
    # 7. the streets: the ground's vector surfaces, curbs and markings (from the surfaces, the planimetrics and OSM)
    lay_streets(out, GROUND, frame)

    sanity = {"decks": sanity_decks, **sanity_numbers(client, frame, g, trees, rows, cols, bindex, grounds), "piers": npier, "seawalls": len(piers) - npier}
    for k, v in sanity.items():
        if k != "decks":
            log("sanity:", k, json.dumps(v))
    if AREA is None:
        log(f"packed web structures on board: {compact_packed_structures(out, GROUND / 'region.json')}")
        log(f"packed street tiles on board: {compact_surface_tiles(out, GROUND / 'region.json')}")
        log(f"street tiles thinned: {thin_surface_tiles(out)}")
    timings["total"] = time.time() - t_all
    sizes = {p.name: p.stat().st_size for p in sorted(out.iterdir()) if p.is_file()}
    sizes["tiles/"] = sum(p.stat().st_size for p in (out / "tiles").iterdir())
    write_json(out / "scan.json", ScanSummary, {
        "origin": ORIGIN_JSON, "box": BOX,
        "grid": {"cellM": g.cell, "width": g.width, "height": g.height, "localBounds": [g.x0, g.y0, g.x1, g.y1]},
        "counts": {"trees": len(trees), "treesMatched": matched, "inventoryTrees": len(inv),
                   "buildings": len(bindex), "buildingTriangles": int(len(bverts) // 3),
                   "buildingsMissing": len(missing), "footprints": len(fps), "decks": len(decks),
                   "portals": len(portals), "piers": npier, "seawalls": len(piers) - npier,
                   "shoreLines": len(lines), "bridgeElevationPoints": int(len(ep))},
        "tiles": tile_facts, "flownOn": [flown[0], flown[-1]] if flown else None,
        "timingsS": {k: round(v, 1) for k, v in timings.items()}, "sanity": sanity, "fileBytes": sizes,
        "sources": {"lidar": LIDAR_URL, "lidarIndex": "https://elevation.its.ny.gov/arcgis/rest/services/indexes/"
                    "Historic_LiDAR_Collections/FeatureServer/0 (NYC 2021)",
                    "buildings": {"url": GML_ZIP, "dataset": "tnru-abg2", **gml_info},
                    **{k: {"dataset": v, "url": SOCRATA.format(v, "geojson")} for k, v in DATASETS.items()}},
        **SCAN_NOTES}, indent=1)
    log(f"done in {timings['total']:.0f} s; files: " + ", ".join(f"{k} {v / 1e6:.1f} MB" for k, v in sizes.items()))
    log(f"refreshed {dt.datetime.now().isoformat(timespec='seconds')}")  # the cue for readers to reload the outputs
    return 0


if __name__ == "__main__":
    sys.exit(main())
