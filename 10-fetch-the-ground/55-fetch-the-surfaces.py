"""Fetch the street surfaces over the neighbourhood: the city planimetrics' roadbed (i36f-5ih7),
sidewalks (52n9-sdep) and medians (ees7-4ufv), captured from the March 2022 orthos, as rings in
local metres (x east, y north). Step 15 paints the ground's surface classes from them and the
LiDAR (15-scan-the-structures/65-paint-the-surfaces.py). Written to data/planimetrics.json.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Literal

import httpx
from pydantic import BaseModel, ConfigDict

from measure_in_local_metres import Box, LatLon, local_xy

PLANIMETRICS = {"roadbed": "i36f-5ih7", "sidewalk": "52n9-sdep", "median": "ees7-4ufv"}
SOCRATA = "https://data.cityofnewyork.us/resource/{}.geojson"
SurfaceKind = Literal["roadbed", "sidewalk", "median"]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SurfacePolygon(Strict):
    kind: SurfaceKind
    #: the outer ring first, then its holes; local metres, the closing vertex dropped
    rings: list[list[tuple[float, float]]]


class PlanimetricsFile(Strict):
    origin: dict[str, float]
    bboxLonLat: tuple[float, float, float, float]
    sources: dict[str, str]
    counts: dict[str, int]
    polygons: list[SurfacePolygon]


def polygons_from_features(kind: str, features: list[dict], origin: LatLon) -> list[dict]:
    """Each GeoJSON (Multi)Polygon feature as polygons of local-metre rings (a feature without geometry is skipped)."""
    out = []
    for f in features:
        g = f.get("geometry")
        if not g or g.get("type") not in ("Polygon", "MultiPolygon"):
            continue
        for poly in g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]:
            rings = []
            for ring in poly:
                pts = ring[:-1] if len(ring) > 1 and ring[0] == ring[-1] else ring
                rings.append([[round(v, 2) for v in local_xy(lat, lon, origin)] for lon, lat, *_ in pts])
            if rings and len(rings[0]) >= 3:
                out.append({"kind": kind, "rings": rings})
    return out


def fetch_surfaces(box: Box, client: httpx.Client, origin: LatLon, page: int = 50000) -> dict:
    """The three layers over the box, paged; each layer is a few MB."""
    wkt = f"POLYGON(({box.west} {box.south},{box.east} {box.south},{box.east} {box.north},{box.west} {box.north},{box.west} {box.south}))"
    polygons, counts = [], {}
    for kind, dataset in PLANIMETRICS.items():
        features, offset = [], 0
        while True:
            r = client.get(SOCRATA.format(dataset), params={"$where": f"intersects(the_geom,'{wkt}')", "$limit": page, "$offset": offset, "$order": ":id"}, timeout=180)
            r.raise_for_status()
            rows = r.json()["features"]
            features += rows
            if len(rows) < page:
                break
            offset += page
        got = polygons_from_features(kind, features, origin)
        counts[kind] = len(got)
        polygons += got
        print(f"surfaces {kind}: {len(features)} features, {len(got)} polygons ({dataset})", flush=True)
    return {"origin": {"lat": origin[0], "lon": origin[1]}, "bboxLonLat": [box.west, box.south, box.east, box.north],
            "sources": {k: f"NYC Planimetrics {v} ({SOCRATA.format(v)})" for k, v in PLANIMETRICS.items()},
            "counts": counts, "polygons": polygons}


def write_planimetrics(path: Path, data: dict) -> None:
    PlanimetricsFile.model_validate(data)
    path.write_text(json.dumps(data, separators=(",", ":")))
