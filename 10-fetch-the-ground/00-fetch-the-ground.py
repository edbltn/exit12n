"""Fetch the ground and what stands on it: the three study areas, a 1 m DEM and
leaf-off orthos around the easement, a 2 m grid over the neighbourhood, an 8 m
context for the fog of war, and the site's trees, buildings, bridges and features.

The study areas (written to data/region.json):
  A  the easement: the Exit 12N ramps (OpenStreetMap ways 5669370, the off-ramp to
     125th Street, and 5669328, the on-ramp back) buffered EXIT12N_EASEMENT_BUFFER_M
     (default 100 m). Full colour; drawing and voting.
  B  the neighbourhood: Riverside Park north of W 96th St, the NTAs Morningside
     Heights (MN0901) and Manhattanville-West Harlem (MN0902), and the Hudson from
     the shore to the New York-New Jersey line, between the W 96th St line and
     MN0902's north edge extended west. Slightly greyed; drawing and voting.
  C  everything else: fog of war, no drawing.

The story, one module each: 10 measure in local metres (shared with step 15), 20 read the
sources, 30 clean the bare earth, 40 draw the study areas, 50 gather the site, 55 fetch the
street surfaces, 60 write the ground.

Outputs in data/ (gitignored):
  region.json                     the easement and the neighbourhood outline (local metres and lat/lon)
  heights.f32 / heights.json      inner grid at 1 m, float32, NORTH row first, metres (NAVD88)
  heights.i16 (+ .gz)             the same as int16 centimetres for the web (scale and offset in heights.json)
  ortho.jpg / ortho-web.jpg       leaf-off texture over exactly the inner grid's bbox, and its lighter web copy
  heights-middle.*, ortho-middle.jpg               the neighbourhood's bbox at 2 m, same layout
  heights-context.*, ortho-context(-web).jpg       the fog-of-war context at 8 m, same layout
  site.json                       ramp, trees, buildings, bridges, features over the neighbourhood
                                  (local east/north metres from the origin)
  planimetrics.json               the planimetrics' roadbed, sidewalks and medians over the neighbourhood's grid
                                  (local metres; step 15 paints the ground's surfaces from them)

Run:  .venv/bin/python 10-fetch-the-ground/00-fetch-the-ground.py [--buffer-m 100]
      .venv/bin/python 10-fetch-the-ground/00-fetch-the-ground.py --pack-only   (the web copies of data/, no download)
      .venv/bin/python 10-fetch-the-ground/00-fetch-the-ground.py --surfaces-only   (only planimetrics.json, over the existing grids)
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
from draw_the_study_areas import build_study_area
from fetch_the_surfaces import fetch_surfaces, write_planimetrics
from gather_the_site import build_site
from measure_in_local_metres import Box, box_around, box_of
from read_the_sources import (
    ORTHO_MAX_PX, USER_AGENT, fetch_footprints, fetch_ortho, fetch_osm_site, fetch_ramp, fetch_study_area_pieces, fetch_trees, ortho_px_for, read_dem,
)
from write_the_ground import grid_meta, pack_existing, write_heights, write_meta, write_region, write_site, write_web_ortho

HERE = Path(__file__).resolve().parent
DATA = HERE / "data"


def arguments(argv: list[str] | None) -> argparse.Namespace:
    p = argparse.ArgumentParser(description=(__doc__ or "").split("\n")[0])
    p.add_argument("--center-lat", type=float, default=float(os.environ.get("EXIT12N_CENTER_LAT", 40.81765)))
    p.add_argument("--center-lon", type=float, default=float(os.environ.get("EXIT12N_CENTER_LON", -73.961037)))
    p.add_argument("--buffer-m", type=float, default=float(os.environ.get("EXIT12N_EASEMENT_BUFFER_M", 100)), help="the easement: this far from the ramps")
    p.add_argument("--inner-margin-m", type=float, default=290, help="the 1 m grid reaches this far beyond the ramps (the easement plus a margin)")
    p.add_argument("--middle-margin-m", type=float, default=40, help="the 2 m grid's margin around the neighbourhood's bounding box")
    p.add_argument("--context-half-m", type=float, default=float(os.environ.get("EXIT12N_CONTEXT_HALF_M", 3500)))
    p.add_argument("--cell-m", type=float, default=1.0)
    p.add_argument("--middle-cell-m", type=float, default=2.0)
    p.add_argument("--middle-ortho-m", type=float, default=2.0, help="metres per pixel of the neighbourhood's ortho")
    p.add_argument("--context-cell-m", type=float, default=8.0)
    p.add_argument("--out", type=Path, default=DATA)
    p.add_argument("--pack-only", action="store_true", help="write the web copies (int16 heights, .gz, web orthos) of an existing data folder")
    p.add_argument("--surfaces-only", action="store_true", help="fetch only the street surfaces (planimetrics.json) over the existing middle grid")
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
        osm = fetch_osm_site(middle, client)
        print(f"site {len(osm['elements'])} OSM elements", flush=True)
    except (httpx.HTTPError, RuntimeError, ValueError) as e:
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


def main(argv: list[str] | None = None) -> int:
    a = arguments(argv)
    if a.pack_only:
        print(json.dumps(pack_existing(a.out), indent=1))
        return 0
    origin = (a.center_lat, a.center_lon)
    if a.surfaces_only:
        w, s_, e, n = json.loads((a.out / "heights-middle.json").read_text())["bbox"]
        with httpx.Client(headers={"User-Agent": USER_AGENT}, follow_redirects=True) as client:
            surfaces = fetch_surfaces(Box(w, s_, e, n), client, origin)
        write_planimetrics(a.out / "planimetrics.json", surfaces)
        print(f"wrote {a.out / 'planimetrics.json'}: {surfaces['counts']}")
        return 0
    a.out.mkdir(parents=True, exist_ok=True)
    with httpx.Client(headers={"User-Agent": USER_AGENT}, follow_redirects=True) as client:
        ramp, ramp_source = fetch_ramp(client)
        pieces, used = fetch_study_area_pieces(client)
        region = build_study_area(ramp, pieces, origin, a.buffer_m)
        region["sources"].update({"ramp": ramp_source, "read": used})
        hood = region["neighbourhood"]
        print(f"region easement {a.buffer_m:g} m around the ramps ({ramp_source}); neighbourhood {hood['areaKm2']} km², "
              f"{len(hood['outlines'])} outline(s), bbox {hood['bboxLonLat']}; pieces {used}", flush=True)

        inner = box_of([pt for pts in ramp.values() for pt in pts]).expanded(a.inner_margin_m)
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

    write_region(a.out / "region.json", region)
    meta = write_grid(a.out, "heights", "ortho.jpg", "inner", arr, actual, jpg, origin,
                      regionFile="region.json", coarserFiles=["heights-middle.json", "heights-context.json"])
    write_grid(a.out, "heights-middle", "ortho-middle.jpg", "middle", marr, mactual, mjpg, origin)
    write_grid(a.out, "heights-context", "ortho-context.jpg", "context", carr, cactual, cjpg, origin)
    site = build_site(ramp, ramp_source, a.buffer_m, origin, osm, trees, footprints)
    write_site(a.out / "site.json", site)
    write_planimetrics(a.out / "planimetrics.json", surfaces)
    print(f"wrote {a.out}: inner {arr.shape[::-1]} ({arr.nbytes/1e6:.1f} MB), middle {marr.shape[::-1]} ({marr.nbytes/1e6:.1f} MB), "
          f"context {carr.shape[::-1]} ({carr.nbytes/1e6:.1f} MB), site.json: {len(site['trees'])} trees, {len(site['buildings'])} buildings, "
          f"{len(site['bridges'])} bridge ways, {len(site['features'])} features")
    print(json.dumps({k: meta[k] for k in ('bbox', 'width', 'height', 'cellEastM', 'cellNorthM', 'minHeight', 'maxHeight')}))
    return 0


if __name__ == "__main__":
    sys.exit(main())
