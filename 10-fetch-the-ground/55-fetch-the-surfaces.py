"""Fetch the street surfaces over the neighbourhood: the city planimetrics' roadbed (i36f-5ih7),
sidewalks (52n9-sdep) and medians (ees7-4ufv), captured from the March 2022 orthos, as rings in
local metres (x east, y north), written to data/planimetrics.json; and OpenStreetMap's streets
(centrelines with their one-way and lane tags, footways, crossings, signals and retaining walls),
written to data/streets.json. Step 15 paints the ground's surface classes and lays the streets'
meshes and markings from them (15-scan-the-structures/65-paint-the-surfaces.py, 70-lay-the-streets.py);
step 40 here draws the easement from the ramp's own roadbed.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Literal

import httpx
from pydantic import BaseModel, ConfigDict

from measure_in_local_metres import Box, LatLon, local_xy
import read_the_local_osm as local_osm

PLANIMETRICS = {"roadbed": "i36f-5ih7", "sidewalk": "52n9-sdep", "median": "ees7-4ufv"}
SOCRATA = "https://data.cityofnewyork.us/resource/{}.geojson"
SurfaceKind = Literal["roadbed", "sidewalk", "median"]
#: the OSM highway values that are streets with a roadbed (markings are laid along them)
ROAD_KINDS = ("motorway", "motorway_link", "trunk", "trunk_link", "primary", "primary_link", "secondary", "secondary_link",
              "tertiary", "tertiary_link", "residential", "unclassified", "living_street")
#: the OSM highway values drawn as a narrow path where no planimetric surface is
PATH_KINDS = ("footway", "path", "pedestrian", "cycleway", "steps", "bridleway", "track")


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


class StreetWay(Strict):
    id: int
    #: the OSM highway value (or "retaining_wall" for a barrier)
    kind: str
    name: str | None
    oneway: bool
    lanes: int | None
    #: the OSM footway / service / bridge / tunnel / layer tags that matter for drawing
    footway: str | None = None
    bridge: bool = False
    tunnel: bool = False
    #: local metres, OSM node ids alongside
    pts: list[tuple[float, float]]
    nodes: list[int]


class StreetsFile(Strict):
    origin: dict[str, float]
    bboxLonLat: tuple[float, float, float, float]
    source: str
    ways: list[StreetWay]
    #: highway=crossing nodes and highway=traffic_signals nodes: [x, y, node id]
    crossings: list[tuple[float, float, int]]
    signals: list[tuple[float, float, int]]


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


def streets_from_elements(elements: list[dict], box: Box, origin: LatLon) -> dict:
    """OSM elements (ways with geometry, nodes; Overpass's `out geom` shape, which read_the_local_osm gives) as streets.json's shape."""
    ways, crossings, signals = [], [], []
    yes = lambda v: v in ("yes", "true", "1", "-1")
    for e in elements:
        t = e.get("tags", {})
        if e["type"] == "node":
            xy = [round(v, 2) for v in local_xy(e["lat"], e["lon"], origin)]
            if t.get("highway") == "crossing" or t.get("crossing") not in (None, "no"):
                crossings.append((xy[0], xy[1], e["id"]))
            if t.get("highway") == "traffic_signals":
                signals.append((xy[0], xy[1], e["id"]))
            continue
        if e["type"] != "way" or "geometry" not in e:
            continue
        kind = "retaining_wall" if t.get("barrier") == "retaining_wall" else t.get("highway")
        if not kind:
            continue
        lanes = t.get("lanes", "")
        ways.append({"id": e["id"], "kind": kind, "name": t.get("name"), "oneway": yes(t.get("oneway", "")) or t.get("junction") == "roundabout"
                     or kind in ("motorway", "motorway_link"), "lanes": int(lanes) if lanes.isdigit() else None,
                     "footway": t.get("footway"), "bridge": yes(t.get("bridge", "")), "tunnel": yes(t.get("tunnel", "")),
                     "pts": [tuple(round(v, 2) for v in local_xy(p["lat"], p["lon"], origin)) for p in e["geometry"]], "nodes": e.get("nodes", [])})
    return {"origin": {"lat": origin[0], "lon": origin[1]}, "bboxLonLat": [box.west, box.south, box.east, box.north],
            "source": local_osm.source_label(), "ways": ways, "crossings": crossings, "signals": signals}


#: what the streets query asks of OSM: streets and paths, retaining walls, crossings and signals
STREET_CLAUSES = [
    local_osm.way({"highway": ROAD_KINDS + PATH_KINDS + ("service",)}),
    local_osm.way({"barrier": "retaining_wall"}),
    local_osm.node({"highway": ("crossing", "traffic_signals")}),
    local_osm.node({"crossing": True}),
]


def fetch_streets(box: Box, origin: LatLon) -> dict:
    """OSM's streets, paths, crossings, signals and retaining walls over the box (a few MB), from the local extract."""
    data = streets_from_elements(local_osm.read_osm(box, STREET_CLAUSES)["elements"], box, origin)
    print(f"streets {len(data['ways'])} ways, {len(data['crossings'])} crossings, {len(data['signals'])} signals", flush=True)
    return data


def write_streets(path: Path, data: dict) -> None:
    StreetsFile.model_validate(data)
    path.write_text(json.dumps(data, separators=(",", ":")))
