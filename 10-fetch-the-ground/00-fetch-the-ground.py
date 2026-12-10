"""Fetch the ground and what stands on it: the three study areas, a 1 m DEM and
leaf-off orthos around the easement, a 2 m grid over the neighbourhood, an 8 m
context (kept for the pipelines; the viewer no longer loads it), and the site's trees, buildings, bridges and features.

The study areas (written to data/region.json):
  A  the easement: the part of Exit 12N that would be returned to the public. The research's
     easement.geojson (its "returned" features) when it is here, else the closed off-ramp's
     own footprint: the planimetric roadbed under OpenStreetMap way 5669370 (the off-ramp to
     125th Street) with the medians and retaining walls that touch it, grown
     EXIT12N_EASEMENT_MARGIN_M (default 3 m), cut where it meets the parkway's mainline and
     Riverside Drive. The on-ramp (5669328) is not in it. Full colour; drawing and voting.
  B  the neighbourhood: Riverside Park north of W 96th St, the NTAs Morningside
     Heights (MN0901) and Manhattanville-West Harlem (MN0902), and the Hudson from
     the shore to the New York-New Jersey line, between the W 96th St line and
     MN0902's north edge extended west. Slightly greyed; drawing and voting.
  C  everything else: off the board (the viewer draws nothing there), no drawing.

The story, one module each: 10 measure in local metres (shared with step 15), 20 read the
sources, 30 clean the bare earth, 40 draw the study areas, 50 gather the site, 55 fetch the
street surfaces, 60 write the ground.

Outputs in data/ (gitignored):
  region.json                     the easement and the neighbourhood outline (local metres and lat/lon)
  heights.f32 / heights.json      inner grid at 1 m, float32, NORTH row first, metres (NAVD88)
  heights.i16 (+ .gz)             the same as int16 centimetres for the web (scale and offset in heights.json)
  ortho.jpg / ortho-web.jpg       leaf-off texture over exactly the inner grid's bbox, and its half-resolution web copy
  heights-middle.*, ortho-middle(-web).jpg         the neighbourhood's bbox at 2 m, same layout
  heights-context.*, ortho-context(-web).jpg       the wider context at 8 m, same layout (not in the viewer's list)
  site.json                       ramp, trees, buildings, bridges, features over the neighbourhood
                                  (local east/north metres from the origin)
  planimetrics.json               the planimetrics' roadbed, sidewalks and medians over the neighbourhood's grid
                                  (local metres; step 15 paints the ground's surfaces from them)
  streets.json                    OpenStreetMap's centrelines, paths, crossings, signals and retaining walls
                                  (local metres; step 15 lays the markings from them, step 40 the easement)

Run:  .venv/bin/python 10-fetch-the-ground/00-fetch-the-ground.py [--margin-m 3]
      .venv/bin/python 10-fetch-the-ground/00-fetch-the-ground.py --pack-only   (the web copies of data/, no download)
      .venv/bin/python 10-fetch-the-ground/00-fetch-the-ground.py --surfaces-only   (only planimetrics.json and streets.json, over the existing grids)
      .venv/bin/python 10-fetch-the-ground/00-fetch-the-ground.py --region-only     (only region.json, from the data here and easement.geojson)
"""
from __future__ import annotations

import argparse
import io
import json
import os
import sys
from pathlib import Path

import httpx
import numpy as np

from clean_the_bare_earth import clean_dem
from draw_the_park_area import build_park_area
from draw_the_study_areas import build_study_area
from square_the_board import build as build_square_board
from read_the_local_osm import read_osm
from fetch_the_surfaces import fetch_streets, fetch_surfaces, write_planimetrics, write_streets
from find_what_is_in_the_park import find_what_is_in_the_park
from gather_the_site import build_site
from measure_in_local_metres import ORIGIN, Box, box_around, box_of, lon_lat_of, point_in_polygons
from pick_the_area import EXIT12N_ORIGIN, current_area, data_folder
from read_the_sources import (
    ORTHO_MAX_PX, USER_AGENT, fetch_footprints, fetch_ortho, fetch_osm_site, fetch_park_pieces, fetch_ramp, fetch_study_area_pieces, fetch_trees,
    ortho_px_for, read_dem,
)
from trim_view_data import write_view_data
from pack_board_context import pack_board_context
from write_the_ground import grid_meta, pack_existing, write_heights, write_meta, write_region, write_site, write_web_ortho

HERE = Path(__file__).resolve().parent
#: the area this run works on (EXIT12N_AREA, 05-pick-the-area.py), or None for Exit 12N; its files go in data/<key>/
AREA = current_area()
DATA = data_folder(HERE, AREA)


def arguments(argv: list[str] | None) -> argparse.Namespace:
    p = argparse.ArgumentParser(description=(__doc__ or "").split("\n")[0])
    p.add_argument("--center-lat", type=float, default=float(os.environ.get("EXIT12N_CENTER_LAT", ORIGIN[0])))
    p.add_argument("--center-lon", type=float, default=float(os.environ.get("EXIT12N_CENTER_LON", ORIGIN[1])))
    p.add_argument("--margin-m", type=float, default=float(os.environ.get("EXIT12N_EASEMENT_MARGIN_M", 3)),
                   help="the easement: this margin round the off-ramp's footprint")
    p.add_argument("--inner-margin-m", type=float, default=60 if AREA else 290,
                   help="the 1 m grid reaches this far beyond the ramps (the easement plus a margin); in a park area, beyond the park")
    p.add_argument("--middle-margin-m", type=float, default=40, help="the 2 m grid's margin around the neighbourhood's bounding box")
    p.add_argument("--context-half-m", type=float, default=float(os.environ.get("EXIT12N_CONTEXT_HALF_M", 3500)))
    p.add_argument("--cell-m", type=float, default=1.0)
    p.add_argument("--middle-cell-m", type=float, default=2.0)
    p.add_argument("--middle-ortho-m", type=float, default=2.0, help="metres per pixel of the neighbourhood's ortho")
    p.add_argument("--context-cell-m", type=float, default=8.0)
    p.add_argument("--out", type=Path, default=DATA)
    p.add_argument("--pack-only", action="store_true", help="write the web copies (int16 heights, .gz, web orthos) of an existing data folder")
    p.add_argument("--surfaces-only", action="store_true", help="fetch only the street surfaces (planimetrics.json, streets.json) over the existing middle grid")
    p.add_argument("--in-the-park-only", action="store_true",
                   help="in a park area: find only what is already in the park (in-the-park.json: its sports facilities and buildings), over the existing region.json")
    p.add_argument("--region-only", action="store_true", help="rebuild only region.json from planimetrics.json, streets.json and easement.geojson")
    return p.parse_args(argv)


def fetch_grid(name: str, box: Box, cell_m: float, client: httpx.Client, footprints: list[dict] | None) -> tuple[np.ndarray, Box]:
    print(f"DEM  {name} {box} at {cell_m} m ...", flush=True)
    raw, actual = read_dem(box, cell_m, client)
    arr = clean_dem(raw, actual, footprints)
    print(f"DEM  {arr.shape[1]}×{arr.shape[0]} cells, {np.nanmin(arr):.1f}..{np.nanmax(arr):.1f} m", flush=True)
    return arr, actual


def fetch_site_sources(middle: Box, client: httpx.Client) -> tuple[dict | None, list[dict] | None]:
    """OpenStreetMap's site features and the NYC Parks trees: each may be down, and then the site lacks it (said aloud)."""
    osm = trees = None
    try:
        osm = fetch_osm_site(middle)
        print(f"site {len(osm['elements'])} OSM elements", flush=True)
    except (httpx.HTTPError, OSError, RuntimeError, ValueError) as e:   # OSError: the extract is not downloaded yet
        print(f"site OSM unavailable ({e}); no bridges or park features this run", flush=True)
    try:
        trees = fetch_trees(middle, client)
        print(f"site {len(trees)} NYC Parks trees", flush=True)
    except (httpx.HTTPError, ValueError) as e:
        print(f"site NYC Parks trees unavailable ({e})", flush=True)
    return osm, trees


def write_grid(out: Path, stem: str, ortho_file: str, role: str, arr: np.ndarray, box: Box, jpg: bytes, origin: tuple[float, float], **extra) -> dict:
    from PIL import Image
    (out / ortho_file).write_bytes(jpg)
    heights_file, int16 = write_heights(out, stem, arr)
    web = write_web_ortho(out, ortho_file, role)
    meta = grid_meta(box, arr, origin, Image.open(io.BytesIO(jpg)).size, heights_file, int16, ortho_file, web, role=role, **extra)
    return write_meta(out / f"{stem}.json", meta)


def read_study_area_sources(client: httpx.Client) -> tuple[dict, str, dict, dict]:
    """What the study areas are drawn from: the ramps (none in a park area) and the pieces, each with where it was read."""
    if AREA:
        pieces, used = fetch_park_pieces(client, AREA.definition["park"]["id"])
        return {}, "none (a park area has no ramp)", pieces, used
    ramp, ramp_source = fetch_ramp()
    pieces, used = fetch_study_area_pieces(client)
    return ramp, ramp_source, pieces, used


def middle_grid_files(area, inner: Box, board_bbox: list[float]) -> list[str]:
    """The compact Exit 12N board needs no second grid when the inner grid contains it with room to sample."""
    if area is not None:
        return ["heights-middle.json"]
    board = Box(*board_bbox).expanded(4.0)
    covered = inner.west <= board.west and inner.south <= board.south and inner.east >= board.east and inner.north >= board.north
    return [] if covered else ["heights-middle.json"]


def compact_exit12n_region(region: dict, pieces: dict, streets: dict | None) -> dict:
    """Square the Exit 12N board on the street grid (step 43), using pinned source linework."""
    origin = region["origin"]
    if (origin["lat"], origin["lon"]) != EXIT12N_ORIGIN:
        raise ValueError("compact Exit 12N extent requires its original coordinate origin")
    # The rough fetch pass precedes live street fetching; the repository's checked-in linework supplies its cuts.
    lines = streets if streets is not None else json.loads((HERE / "data" / "streets.json").read_text())
    # Pin the campus cuts, the complete waterfront and the grid streets the rectangle is measured on, so a
    # later full fetch or --region-only does not lose its own boundary after writing a narrower streets.json.
    reference = [way for name in ("42-board-lines.json", "43-grid-lines.json") for way in json.loads((HERE / name).read_text())["ways"]]
    ids = {way["id"] for way in reference}
    lines = {**lines, "ways": [way for way in lines["ways"] if way["id"] not in ids] + reference}
    return build_square_board(region, pieces, lines)["region"]


def draw_study_areas(ramp: dict, pieces: dict, origin: tuple[float, float], margin_m: float, planimetrics: list[dict], streets: dict | None,
                     rough: bool = False) -> dict:
    """Exit 12N's compact board, or the park area's unchanged board (47-draw-the-park-area.py)."""
    if AREA:
        return build_park_area(AREA, pieces, planimetrics)
    region = build_study_area(ramp, pieces, origin, margin_m, planimetrics, streets, **({"research": None, "rough": True} if rough else {}))
    return compact_exit12n_region(region, pieces, streets)


def study_areas(client: httpx.Client, origin: tuple[float, float], margin_m: float, planimetrics: list[dict], streets: dict,
                ramp: tuple[dict, str] | None = None, pieces: tuple[dict, dict] | None = None) -> dict:
    """region.json's content: the easement (the research's, else the off-ramp's footprint) and the neighbourhood."""
    if ramp is None or pieces is None:
        ways, ramp_source, found, used = read_study_area_sources(client)
    else:
        (ways, ramp_source), (found, used) = ramp, pieces
    region = draw_study_areas(ways, found, origin, margin_m, planimetrics, streets)
    region["sources"].update({"ramp": ramp_source, "read": used})
    e, hood = region["easement"], region["neighbourhood"]
    print(f"region easement {e['kind']}: {len(e['outlines'])} outline(s), {e['areaM2']:.0f} m² ({e['source']}); neighbourhood {hood['areaKm2']} km², "
          f"{len(hood['outlines'])} outline(s), bbox {hood['bboxLonLat']}; pieces {used}", flush=True)
    return region


def write_in_the_park(out: Path, origin: tuple[float, float], client: httpx.Client, footprints: list[dict]) -> None:
    """A park area's sports facilities and buildings, cross-checked across sources, over the board (in-the-park.json)."""
    region = json.loads((out / "region.json").read_text())
    box = Box(*region["neighbourhood"]["bboxLonLat"])
    park, board = region["easement"]["outlines"], region["neighbourhood"]["outlines"]
    found = find_what_is_in_the_park(box, origin, park, lambda x, y: True, lambda x, y: point_in_polygons((x, y), board), client, footprints, read_osm,
                                     cache=out / "osm-in-the-park.json")
    (out / "in-the-park.json").write_text(json.dumps(found, separators=(",", ":")))
    r = found["report"]
    print(f"in the park: {len(found['facilities'])} facilities {json.dumps(r['sightings'])} from parks/planimetrics/osm, {len(found['buildings'])} buildings; "
          f"sources {found['answered']}", flush=True)


def main(argv: list[str] | None = None) -> int:
    a = arguments(argv)
    if a.pack_only:
        print(json.dumps(pack_existing(a.out), indent=1))
        if not AREA:
            write_view_data(a.out)
            pack_board_context(a.out)
        return 0
    origin = (a.center_lat, a.center_lon)
    if a.surfaces_only:
        w, s_, e, n = json.loads((a.out / "heights-middle.json").read_text())["bbox"]
        with httpx.Client(headers={"User-Agent": USER_AGENT}, follow_redirects=True) as client:
            surfaces = fetch_surfaces(Box(w, s_, e, n), client, origin)
            streets = fetch_streets(Box(w, s_, e, n), origin)
        write_planimetrics(a.out / "planimetrics.json", surfaces)
        write_streets(a.out / "streets.json", streets)
        if not AREA:
            write_view_data(a.out)
            pack_board_context(a.out)
        print(f"wrote {a.out / 'planimetrics.json'}: {surfaces['counts']}; streets.json: {len(streets['ways'])} ways")
        return 0
    if a.in_the_park_only:
        if not AREA:
            raise SystemExit("--in-the-park-only needs EXIT12N_AREA (Exit 12N has no park area)")
        with httpx.Client(headers={"User-Agent": USER_AGENT}, follow_redirects=True) as client:
            region = json.loads((a.out / "region.json").read_text())
            write_in_the_park(a.out, origin, client, fetch_footprints(Box(*region["neighbourhood"]["bboxLonLat"]), client))
        return 0
    if a.region_only:
        with httpx.Client(headers={"User-Agent": USER_AGENT}, follow_redirects=True) as client:
            region = study_areas(client, origin, a.margin_m, json.loads((a.out / "planimetrics.json").read_text())["polygons"],
                                 json.loads((a.out / "streets.json").read_text()))
        write_region(a.out / "region.json", region)
        if not AREA:
            write_view_data(a.out)
            pack_board_context(a.out)
        return 0
    a.out.mkdir(parents=True, exist_ok=True)
    with httpx.Client(headers={"User-Agent": USER_AGENT}, follow_redirects=True) as client:
        ramp, ramp_source, pieces, used = read_study_area_sources(client)
        # the neighbourhood's box first (the grids and the surfaces are fetched over it), the easement from them after
        rough = draw_study_areas(ramp, pieces, origin, a.margin_m, [], None, rough=True)
        hood = rough["neighbourhood"]

        inner = (box_of([lon_lat_of(x, y, origin)[::-1] for ring in rough["easement"]["outlines"] for x, y in ring]) if AREA
                 else box_of([pt for pts in ramp.values() for pt in pts])).expanded(a.inner_margin_m)
        middle = Box(*hood["bboxLonLat"]).expanded(a.middle_margin_m)
        footprints = fetch_footprints(middle, client)
        print(f"site {len(footprints)} building footprints over the neighbourhood", flush=True)

        arr, actual = fetch_grid("inner", inner, a.cell_m, client, footprints)
        s = min(ORTHO_MAX_PX / arr.shape[1], ORTHO_MAX_PX / arr.shape[0], 8.0)
        jpg = fetch_ortho(actual, int(arr.shape[1] * s), int(arr.shape[0] * s), client)
        marr, mactual = fetch_grid("middle", middle, a.middle_cell_m, client, footprints)
        mjpg = fetch_ortho(mactual, *ortho_px_for(mactual, a.middle_ortho_m), client)
        carr, cactual = fetch_grid("context", box_around(*origin, a.context_half_m), a.context_cell_m, client, None)
        cjpg = fetch_ortho(cactual, *ortho_px_for(cactual, 1.0, max_px=2048), client)
        osm, trees = fetch_site_sources(middle, client)
        surfaces = fetch_surfaces(mactual, client, origin)
        streets = fetch_streets(mactual, origin)
        region = study_areas(client, origin, a.margin_m, surfaces["polygons"], streets, ramp=(ramp, ramp_source), pieces=(pieces, used))

    write_region(a.out / "region.json", region)
    if AREA:
        with httpx.Client(headers={"User-Agent": USER_AGENT}, follow_redirects=True) as client:
            write_in_the_park(a.out, origin, client, footprints)
    meta = write_grid(a.out, "heights", "ortho.jpg", "inner", arr, actual, jpg, origin,
                      regionFile="region.json", coarserFiles=middle_grid_files(AREA, actual, region["neighbourhood"]["bboxLonLat"]))
    write_grid(a.out, "heights-middle", "ortho-middle.jpg", "middle", marr, mactual, mjpg, origin)
    write_grid(a.out, "heights-context", "ortho-context.jpg", "context", carr, cactual, cjpg, origin)
    site = build_site(ramp, ramp_source, a.margin_m, origin, osm, trees, footprints)
    write_site(a.out / "site.json", site)
    write_planimetrics(a.out / "planimetrics.json", surfaces)
    write_streets(a.out / "streets.json", streets)
    if not AREA:
        write_view_data(a.out)
        pack_board_context(a.out)
    print(f"wrote {a.out}: inner {arr.shape[::-1]} ({arr.nbytes/1e6:.1f} MB), middle {marr.shape[::-1]} ({marr.nbytes/1e6:.1f} MB), "
          f"context {carr.shape[::-1]} ({carr.nbytes/1e6:.1f} MB), site.json: {len(site['trees'])} trees, {len(site['buildings'])} buildings, "
          f"{len(site['bridges'])} bridge ways, {len(site['features'])} features")
    print(json.dumps({k: meta[k] for k in ('bbox', 'width', 'height', 'cellEastM', 'cellNorthM', 'minHeight', 'maxHeight')}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
