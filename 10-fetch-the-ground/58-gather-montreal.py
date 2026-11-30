"""Gather a small clipped ground for a Montréal area, end to end: one box of OpenStreetMap (api.openstreetmap.org map
call, cached as osm-raw.xml) and the City's public-tree inventory (donnees.montreal.ca, CKAN datastore, CC BY 4.0,
cached as trees-raw.json), written as the same files, in the same shapes, as the first area's data, so the viewer's
loaders, its zod contracts and step 15's serializers read it unchanged. The area is EXIT12N_AREA's file
(05-pick-the-area.py): its origin and `scanBox` are the board; no area is named here.

Written to 10-fetch-the-ground/data/<key>/: region.json, site.json, streets.json, heights*.json (+ .f32 / .i16.gz),
ortho*.jpg, in-the-park.json, planimetrics.json, provenance.json. And to 15-scan-the-structures/data/<key>/: trees.*,
buildings.*, decks.json, piers.json, scan.json, play-areas.json, surfaces.json and its raster, then (through
70-lay-the-streets.py) surfaces-ground.*, surfaces-lines.* and street-names.json.

What is measured and what is inferred (also in provenance.json and scan.json's counts):
  measured   building footprints, streets, parks, crossings and signals (OpenStreetMap); tree positions, trunk
             diameters (DHP, cm) and species (the City's inventory)
  inferred   the ground (flat, 0 m: no terrain is downloaded, nothing here is surveyed height); building heights
             (OSM height or building:levels, else HEIGHT_DEFAULT_M); tree heights and crown radii (from the trunk
             diameter); road widths (width or lanes tags, else per kind) and the sidewalks (a strip beside each
             road, off the buildings): the City's sidewalk layer is a whole-city download, not clipped here
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

import numpy as np
from shapely import contains_xy
from shapely.geometry import LineString, Point, Polygon, box as sbox
from shapely.geometry.polygon import orient
from shapely.ops import polygonize, unary_union

HERE = Path(__file__).resolve().parent
sys.path.insert(1, str(HERE.parent / "15-scan-the-structures"))

from measure_in_local_metres import M_PER_DEG_LAT, Frame, local_xy, lon_lat_of  # noqa: E402
from pick_the_area import Area, current_area, data_folder  # noqa: E402
from write_the_ground import GroundMeta, LatLon, write_binary, write_heights, write_region, write_site  # noqa: E402

OSM_API = "https://api.openstreetmap.org/api/0.6/map"
TREES_CKAN = "https://donnees.montreal.ca/api/3/action/datastore_search_sql"
TREES_RESOURCE = "64e28fe6-ef37-437a-972d-d1d3f1f7d891"
USER_AGENT = "exit12n-ground (clipped prototype data; contact via the project's public site)"
#: a footprint with no height or levels tag is raised to this (m): labelled inferred in every file that counts it
HEIGHT_DEFAULT_M = 9.0
LEVEL_M = 3.2
#: lane width and the roadbed's half width by road kind when OSM gives neither width nor lanes (m, inferred)
LANE_M = 3.0
ROAD_WIDTH_M = {"motorway": 14.0, "trunk": 12.0, "primary": 12.0, "secondary": 10.0, "tertiary": 8.0, "unclassified": 7.0,
                "residential": 7.0, "living_street": 5.0, "service": 4.0, "pedestrian": 6.0}
SIDEWALK_M = 2.0
FEATURE_KEYS = ("leisure", "natural", "landuse")
PARK_KINDS = {"park", "garden", "pitch", "playground", "recreation_ground", "grass", "meadow", "village_green", "wood", "water", "forest"}


# ── OpenStreetMap, parsed ────────────────────────────────────────────────

class Osm:
    """nodes {id: (lat, lon, tags)}, ways {id: (node ids, tags)}, relations {id: (members, tags)}."""

    def __init__(self, nodes: dict, ways: dict, relations: dict) -> None:
        self.nodes, self.ways, self.relations = nodes, ways, relations

    @staticmethod
    def parse(xml: bytes | str) -> "Osm":
        root = ET.fromstring(xml)
        tags_of = lambda e: {t.get("k"): t.get("v") for t in e.findall("tag")}
        nodes = {int(n.get("id")): (float(n.get("lat")), float(n.get("lon")), tags_of(n)) for n in root.findall("node")}
        ways = {int(w.get("id")): ([int(n.get("ref")) for n in w.findall("nd")], tags_of(w)) for w in root.findall("way")}
        rels = {int(r.get("id")): ([(m.get("type"), int(m.get("ref")), m.get("role") or "") for m in r.findall("member")], tags_of(r))
                for r in root.findall("relation")}
        return Osm(nodes, ways, rels)

    def way_latlon(self, wid: int) -> list[tuple[float, float]]:
        return [(self.nodes[n][0], self.nodes[n][1]) for n in self.ways[wid][0] if n in self.nodes]

    def way_xy(self, wid: int, origin) -> list[tuple[float, float]]:
        return [local_xy(la, lo, origin) for la, lo in self.way_latlon(wid)]

    def relation_polygon(self, rid: int, origin) -> MultiPolygon | Polygon | None:
        """A multipolygon relation as a shapely geometry in local metres (outer ways merged into rings)."""
        members, _ = self.relations[rid]
        lines = {"outer": [], "inner": []}
        for typ, ref, role in members:
            if typ == "way" and role in lines and ref in self.ways and len(self.way_latlon(ref)) >= 2:
                lines[role].append(LineString(self.way_xy(ref, origin)))
        outer = unary_union(list(polygonize(unary_union(lines["outer"])))) if lines["outer"] else None
        if outer is None or outer.is_empty:
            return None
        inner = unary_union(list(polygonize(unary_union(lines["inner"])))) if lines["inner"] else None
        return outer.difference(inner) if inner is not None and not inner.is_empty else outer

    def areas(self, origin, wanted) -> list[tuple[str, int, dict, Polygon]]:
        """(type, id, tags, polygon in local metres) of every closed way and multipolygon whose tags `wanted` accepts."""
        out = []
        for wid, (refs, tags) in self.ways.items():
            if not wanted(tags) or len(refs) < 4 or refs[0] != refs[-1]:
                continue
            pts = self.way_xy(wid, origin)
            if len(pts) >= 4:
                poly = Polygon(pts)
                poly = poly if poly.is_valid else poly.buffer(0)
                if poly.area > 0:
                    out.append(("way", wid, tags, poly))
        for rid, (_, tags) in self.relations.items():
            if tags.get("type") == "multipolygon" and wanted(tags):
                g = self.relation_polygon(rid, origin)
                if g is not None and not g.is_empty:
                    out.append(("relation", rid, tags, g))
        return out

    def overpass_elements(self) -> list[dict]:
        """The ways and relations as Overpass `out geom` would give them, for the helpers written for Overpass."""
        geom = lambda wid: [{"lat": la, "lon": lo} for la, lo in self.way_latlon(wid)]
        els = [{"type": "way", "id": wid, "tags": tags, "geometry": geom(wid)} for wid, (_, tags) in self.ways.items()]
        for rid, (members, tags) in self.relations.items():
            ms = [{"type": "way", "ref": ref, "role": role, "geometry": geom(ref)} for typ, ref, role in members if typ == "way" and ref in self.ways]
            els.append({"type": "relation", "id": rid, "tags": tags, "members": ms})
        return els


def rings_of(g) -> list[list[list[tuple[float, float]]]]:
    """A polygon or multipolygon as [[outer, hole...], ...], rings without the closing vertex, outer counter-clockwise."""
    polys = [g] if isinstance(g, Polygon) else [p for p in getattr(g, "geoms", []) if isinstance(p, Polygon)]
    out = []
    for p in polys:
        if p.is_empty or p.area < 0.5:
            continue
        p = orient(p, 1.0)
        out.append([[(round(x, 2), round(y, 2)) for x, y in list(r.coords)[:-1]] for r in [p.exterior, *p.interiors]])
    return out


# ── the sources ──────────────────────────────────────────────────────────

def load_osm(folder: Path, box: dict, reuse: Path | None) -> tuple[Osm, str]:
    """osm-raw.xml in the data folder: kept from an earlier run, copied from `reuse`, or fetched (one map call)."""
    cache = folder / "osm-raw.xml"
    if not cache.exists():
        if reuse:
            cache.write_bytes(reuse.read_bytes())
        else:
            import httpx
            bbox = f"{box['west']},{box['south']},{box['east']},{box['north']}"
            r = httpx.get(OSM_API, params={"bbox": bbox}, headers={"User-Agent": USER_AGENT}, timeout=120, follow_redirects=True)
            r.raise_for_status()
            cache.write_bytes(r.content)
    return Osm.parse(cache.read_bytes()), dt.datetime.fromtimestamp(cache.stat().st_mtime, dt.timezone.utc).date().isoformat()


def load_trees(folder: Path, box: dict) -> tuple[list[dict], str]:
    """trees-raw.json: the City's inventory rows inside the box, kept from an earlier run or asked of the datastore."""
    cache = folder / "trees-raw.json"
    if not cache.exists():
        import httpx
        sql = (f'SELECT * FROM "{TREES_RESOURCE}" WHERE "Latitude" IS NOT NULL AND "Latitude" <> \'\' '
               f'AND CAST("Latitude" AS FLOAT) BETWEEN {box["south"]} AND {box["north"]} '
               f'AND CAST("Longitude" AS FLOAT) BETWEEN {box["west"]} AND {box["east"]}')
        r = httpx.get(TREES_CKAN, params={"sql": sql}, headers={"User-Agent": USER_AGENT}, timeout=180)
        r.raise_for_status()
        cache.write_text(json.dumps(r.json()["result"]["records"], ensure_ascii=False))
    return json.loads(cache.read_text()), dt.datetime.fromtimestamp(cache.stat().st_mtime, dt.timezone.utc).date().isoformat()


# ── the streets ──────────────────────────────────────────────────────────

def _int(v) -> int | None:
    try:
        return int(str(v).split(";")[0])
    except (TypeError, ValueError):
        return None


def street_ways(osm: Osm, origin, reach: tuple[float, float, float, float]) -> list[dict]:
    """streets.json's ways: every highway way that reaches the board (x0, y0, x1, y1), whole, in local metres."""
    x0, y0, x1, y1 = reach
    out = []
    for wid, (refs, t) in sorted(osm.ways.items()):
        if "highway" not in t:
            continue
        keep = [(n, local_xy(osm.nodes[n][0], osm.nodes[n][1], origin)) for n in refs if n in osm.nodes]
        if len(keep) < 2 or not any(x0 <= p[0] <= x1 and y0 <= p[1] <= y1 for _, p in keep):
            continue
        out.append({"id": wid, "kind": t["highway"], "name": t.get("name"), "oneway": t.get("oneway") in ("yes", "true", "1", "-1"),
                    "lanes": _int(t.get("lanes")), "footway": t.get("footway"), "bridge": t.get("bridge") not in (None, "no"),
                    "tunnel": t.get("tunnel") not in (None, "no"), "pts": [[round(p[0], 2), round(p[1], 2)] for _, p in keep], "nodes": [n for n, _ in keep]})
    return out


def street_points(osm: Osm, origin, reach, value: str) -> list[list[float]]:
    x0, y0, x1, y1 = reach
    out = []
    for nid, (la, lo, t) in sorted(osm.nodes.items()):
        if t.get("highway") == value:
            x, y = local_xy(la, lo, origin)
            if x0 <= x <= x1 and y0 <= y <= y1:
                out.append([round(x, 2), round(y, 2), nid])
    return out


def road_width(t: dict) -> float:
    try:
        return float(str(t["width"]).split()[0])
    except (KeyError, ValueError):
        pass
    lanes = _int(t.get("lanes"))
    if lanes:
        return LANE_M * lanes + (LANE_M if t.get("oneway") not in ("yes", "true", "1", "-1") and lanes == 1 else 0)
    return ROAD_WIDTH_M.get(t["highway"], 6.0)


def street_at_origin(osm: Osm, ways: list[dict], within_m: float = 15.0) -> tuple[LineString | None, int | None]:
    """The block of the road way that passes within `within_m` of the origin (0, 0): that way from the junction before
    the origin to the junction after it (a node shared with another road, not a service lane)."""
    best = None
    for w in ways:
        if w["kind"] in ROAD_WIDTH_M and not w["bridge"] and not w["tunnel"]:
            d = LineString(w["pts"]).distance(Point(0, 0))
            if d <= within_m and (best is None or d < best[0]):
                best = (d, w)
    if not best:
        return None, None
    w = best[1]
    others = {n for o in ways if o["id"] != w["id"] and o["kind"] in ROAD_WIDTH_M and o["kind"] != "service" for n in o["nodes"]}
    pts = np.array(w["pts"])
    k = int(np.argmin(np.hypot(pts[:, 0], pts[:, 1])))
    lo = next((i for i in range(k, -1, -1) if w["nodes"][i] in others), 0)
    hi = next((i for i in range(k, len(pts)) if w["nodes"][i] in others), len(pts) - 1)
    if lo == hi:
        lo, hi = 0, len(pts) - 1
    return LineString(w["pts"][lo:hi + 1]), w["id"]


def planimetrics(osm: Osm, origin, ways: list[dict], buildings, board: Polygon) -> dict:
    """The roadbed (each road way grown by half its width) and the sidewalk (a SIDEWALK_M strip beside it, off the
    buildings), as the polygons 70-lay-the-streets.py reads. Widths and sidewalks are inferred, not surveyed."""
    roads, edge = [], []
    for w in ways:
        t = osm.ways[w["id"]][1]
        if w["kind"] not in ROAD_WIDTH_M or w["tunnel"]:
            continue
        line = LineString(w["pts"])
        half = road_width(t) / 2
        roads.append(line.buffer(half, cap_style="flat", join_style="round"))
        if w["kind"] not in ("service", "pedestrian", "living_street"):
            edge.append(line.buffer(half + SIDEWALK_M, cap_style="flat", join_style="round"))
    roadbed = unary_union(roads).intersection(board) if roads else Polygon()
    walk = unary_union(edge).difference(roadbed).intersection(board) if edge else Polygon()
    if buildings:
        walk = walk.difference(unary_union([b for b in buildings]).buffer(0.3))
    polys = [{"kind": "roadbed", "rings": r} for r in rings_of(roadbed)] + [{"kind": "sidewalk", "rings": r} for r in rings_of(walk)]
    return {"origin": {"lat": origin[0], "lon": origin[1]}, "polygons": polys,
            "sources": {"roadbed": "OpenStreetMap highways grown by half their width (width or lanes tag, else per kind: inferred)",
                        "sidewalk": f"a {SIDEWALK_M:g} m strip beside each road, off the building footprints (inferred; the City's sidewalk layer is not clipped here)",
                        "median": "none"}}


# ── the site: trees, buildings, features ─────────────────────────────────

def building_height(t: dict) -> tuple[float, str]:
    """(metres, how): the height tag, else building:levels × LEVEL_M, else the default."""
    try:
        return float(str(t["height"]).split()[0]), "height"
    except (KeyError, ValueError):
        pass
    try:
        return float(t["building:levels"]) * LEVEL_M + 1.0, "levels"
    except (KeyError, ValueError):
        return HEIGHT_DEFAULT_M, "default"


def tree_size(dbh_cm: float | None) -> tuple[float, float]:
    """(height m, crown radius m) from the trunk diameter: inferred, a smooth rise that flattens for old trees."""
    if not dbh_cm or dbh_cm <= 0:
        return 6.0, 2.5
    return round(min(28.0, 3.0 + 4.6 * math.sqrt(dbh_cm / 10.0)), 1), round(min(7.0, 1.0 + 0.045 * dbh_cm), 1)


def census_trees(rows: list[dict], origin, board: dict) -> list[dict]:
    """The City's inventory rows with a position inside the board: x, y, DHP in cm, species (Latin)."""
    out = []
    for r in rows:
        try:
            la, lo = float(r["Latitude"]), float(r["Longitude"])
        except (KeyError, TypeError, ValueError):
            continue
        if not (board["south"] <= la <= board["north"] and board["west"] <= lo <= board["east"]):
            continue
        try:
            dbh = float(r.get("DHP") or 0) or None
        except ValueError:
            dbh = None
        x, y = local_xy(la, lo, origin)
        out.append({"id": r.get("_id"), "x": round(x, 2), "y": round(y, 2), "dbhCm": dbh, "species": r.get("Essence_latin") or None})
    return out


def osm_trees(osm: Osm, origin, board: dict, census: list[dict]) -> list[dict]:
    """OSM natural=tree nodes the inventory does not already hold (none within 2 m of an inventory tree)."""
    held = np.array([[t["x"], t["y"]] for t in census]) if census else np.zeros((0, 2))
    out = []
    for nid, (la, lo, t) in sorted(osm.nodes.items()):
        if t.get("natural") != "tree" or not (board["south"] <= la <= board["north"] and board["west"] <= lo <= board["east"]):
            continue
        x, y = local_xy(la, lo, origin)
        if len(held) and float(np.hypot(held[:, 0] - x, held[:, 1] - y).min()) < 2.0:
            continue
        out.append({"id": nid, "x": round(x, 2), "y": round(y, 2), "dbhCm": None, "species": t.get("species") or t.get("genus") or None})
    return out


# ── the buildings as LOD2 triangles (roof first, then walls) ─────────────

def building_triangles(poly: Polygon, height: float) -> tuple[np.ndarray, int, np.ndarray]:
    """A flat-roofed prism standing on z = 0 as triangle vertices: (the roof's, how many, the walls')."""
    from model_the_buildings import triangulate_polygon
    poly = orient(poly, 1.0)
    roof = triangulate_polygon([np.column_stack([np.array(r.coords)[:-1], np.full(len(r.coords) - 1, height)]) for r in [poly.exterior, *poly.interiors]])
    walls = []
    for k, ring in enumerate([poly.exterior, *poly.interiors]):
        pts = np.array(ring.coords)
        for (ax, ay), (bx, by) in zip(pts[:-1], pts[1:]):
            if (ax, ay) == (bx, by):
                continue
            a0, b0, a1, b1 = (ax, ay, 0.0), (bx, by, 0.0), (ax, ay, height), (bx, by, height)
            walls += [a0, b0, b1, a0, b1, a1]
    return roof, len(roof), np.array(walls, float).reshape(-1, 3)


def build_buildings(footprints: list[tuple[str, Polygon, float]]) -> tuple[np.ndarray, list[dict]]:
    verts, index, offset = [], [], 0
    for ident, poly, height in footprints:
        for p in ([poly] if isinstance(poly, Polygon) else list(poly.geoms)):
            if p.area < 4.0:
                continue
            roof, n_roof, walls = building_triangles(p, height)
            tri = np.concatenate([roof, walls])
            if not len(tri):
                continue
            index.append({"bin": None, "doittId": ident, "offset": offset, "count": len(tri), "roofCount": n_roof, "roofZ": round(height, 2), "groundZ": 0.0})
            verts.append(tri)
            offset += len(tri)
    return (np.concatenate(verts).astype("<f4") if verts else np.zeros((0, 3), "<f4")), index


# ── writing the ground ───────────────────────────────────────────────────

def flat_ground(out: Path, stem: str, board: dict, cell_m: float, origin, role: str, coarser: list[str] | None) -> dict:
    """A flat 0 m grid over the board at about cell_m, with its tiny neutral ortho (no terrain or photo is downloaded)."""
    from PIL import Image
    lat_mid = (board["north"] + board["south"]) / 2
    cell_lat = cell_m / M_PER_DEG_LAT
    cell_lon = cell_lat / math.cos(math.radians(lat_mid))
    w, h = round((board["east"] - board["west"]) / cell_lon), round((board["north"] - board["south"]) / cell_lat)
    arr = np.zeros((h, w), "<f4")
    heights_file, enc = write_heights(out, stem, arr)
    ortho = f"ortho{stem.removeprefix('heights')}.jpg"
    Image.new("RGB", (16, 16), (150, 156, 140)).save(out / ortho, "JPEG", quality=70)
    web = ortho.replace(".jpg", "-web.jpg")
    (out / web).write_bytes((out / ortho).read_bytes())
    meta = GroundMeta(
        bbox=(board["west"], board["south"], board["east"], board["north"]), width=w, height=h, cellLatDeg=(board["north"] - board["south"]) / h,
        cellLonDeg=(board["east"] - board["west"]) / w, cellNorthM=cell_m, cellEastM=(board["east"] - board["west"]) / w * M_PER_DEG_LAT * math.cos(math.radians(lat_mid)),
        origin=LatLon(lat=origin[0], lon=origin[1]), rowOrder="north-first", minHeight=0.0, maxHeight=0.0, heightsFile=heights_file, int16=enc,
        orthoFile=ortho, orthoPx=(16, 16), orthoWebFile=web, despiked=False,
        sources={"dem": "none: flat schematic ground at 0 m; no terrain downloaded, no height here is surveyed",
                 "ortho": "none: a flat neutral colour tile, no aerial photo"},
        role=role, regionFile="region.json" if role == "inner" else None, coarserFiles=coarser)
    (out / f"{stem}.json").write_text(json.dumps(meta.model_dump(exclude_none=True), indent=1))
    return {"cells": [w, h], "cellM": cell_m}


def region_of(osm: Osm, area: Area, board: dict, frame_origin, park: tuple | None, corridor: LineString | None, source_note: str) -> dict:
    """region.json: the easement (the park, and the street block the area names, inside the board) and the board."""
    x0, y0 = local_xy(board["south"], board["west"], frame_origin)
    x1, y1 = local_xy(board["north"], board["east"], frame_origin)
    rect = sbox(x0, y0, x1, y1)
    parts = [g for g in (park[3] if park else None, corridor.buffer(12.0, cap_style="flat") if corridor else None) if g is not None]
    editable = unary_union(parts).intersection(rect) if parts else rect
    outlines = [r[0] for r in rings_of(editable)]
    outline = max(outlines, key=lambda r: Polygon(r).area)
    ring = lambda pts: [[round(x, 1), round(y, 1)] for x, y in pts]
    rect_ring = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
    ll = [[round(lon_lat_of(x, y, frame_origin)[0], 6), round(lon_lat_of(x, y, frame_origin)[1], 6)] for x, y in rect_ring]
    landmarks = []
    if park:
        rp = park[3].intersection(rect).representative_point() if park[3].intersects(rect) else Point(0, 0)
        landmarks.append({"name": park[2].get("name", "Park"), "osmWay": int(park[1]), "x": round(rp.x, 1), "y": round(rp.y, 1), "tier": 0})
    return {
        "origin": {"lat": frame_origin[0], "lon": frame_origin[1]}, "cellM": 2.0,
        "easement": {"kind": "editable", "source": source_note, "marginM": 0, "osmWays": [int(park[1])] if park else [], "ramp": [],
                     "outlines": [ring(o) for o in outlines], "outline": ring(outline), "areaM2": round(editable.area, 0)},
        "neighbourhood": {"outlines": [ring(rect_ring)], "outlinesLonLat": [ll], "bounds": [round(x0, 1), round(y0, 1), round(x1, 1), round(y1, 1)],
                          "bboxLonLat": [board["west"], board["south"], board["east"], board["north"]], "areaKm2": round(rect.area / 1e6, 3),
                          "pieces": [{"name": area.name, "source": "the area's scanBox: the clipped ground box", "cells": int(rect.area / 4.0), "touchesOthers": False}],
                          "southEdge": {"name": "south edge of the box", "through": [0.0, round(y0, 1)], "direction": [1.0, 0.0]},
                          "northEdge": {"name": "north edge of the box", "through": [0.0, round(y1, 1)], "direction": [1.0, 0.0]}},
        "landmarks": landmarks,
        "sources": {"parks": "OpenStreetMap leisure=park way, kept whole and clipped to the box", "cuts": "none", "ramp": "none (a park area has no ramp)",
                    "read": {"parks": "cached"}},
    }


def in_the_park(osm: Osm, origin, park, rect: Polygon) -> dict:
    """in-the-park.json: the pitches, courts and playgrounds, and the buildings inside the park, from OpenStreetMap alone."""
    from find_what_is_in_the_park import building_use, centroid, merge_facilities, osm_candidates, report_of
    cands, _ = osm_candidates(osm.overpass_elements(), origin)
    cands = [c for c in cands if rect.contains(Point(*centroid(c.ring)))]
    facilities = merge_facilities(cands)
    buildings = []
    for typ, ident, tags, geom in osm.areas(origin, lambda t: "building" in t):
        for k, ring in enumerate(rings_of(geom)):
            c = Polygon(ring[0]).representative_point()
            if park and park[3].contains(c):
                h, how = building_height(tags)
                buildings.append({"id": f"{typ}/{ident}" + (f"-{k}" if k else ""), "name": tags.get("name"), "use": building_use(tags),
                                  "heightM": round(h, 1) if how != "default" else None, "builtYear": None, "ring": [[x, y] for x, y in ring[0]],
                                  "sources": [{"source": "osm", "ref": f"{typ}/{ident}", "detail": "OpenStreetMap footprint; height from its tags when it has one"}]})
    return {"origin": {"lat": origin[0], "lon": origin[1]}, "answered": {"osm": "cached", "parks": "not used (New York only)", "planimetrics": "not used (New York only)"},
            "facilities": facilities, "buildings": sorted(buildings, key=lambda b: b["id"]), "report": report_of(facilities, cands)}


def surfaces_raster(out: Path, origin, board_rect: tuple, lawn: list, water: list) -> dict:
    """surfaces.json and a paletted class raster (2 m cells, row 0 north) of the lawns and any water: the lawn field
    70-lay-the-streets.py reads."""
    from paint_the_surfaces import CLASSES, PALETTE_STEP, SurfacesFile, encode_png
    x0, y0, x1, y1 = board_rect
    cell = 2.0
    w, h = int(round((x1 - x0) / cell)), int(round((y1 - y0) / cell))
    X, Y = np.meshgrid(x0 + (np.arange(w) + 0.5) * cell, y1 - (np.arange(h) + 0.5) * cell)
    c = np.zeros((h, w), np.uint8)
    for geoms, name in ((lawn, "grass"), (water, "water")):
        if geoms:
            c[contains_xy(unary_union(geoms), X, Y)] = CLASSES.index(name)
    png = encode_png(c)
    write_binary(out / "surfaces-middle.png", png)
    raster = {"file": "surfaces-middle.png", "gzFile": "surfaces-middle.png.gz", "cellM": cell, "width": w, "height": h, "bounds": [x0, y0, x1, y1],
              "shares": {name: round(float((c == k).mean()), 4) for k, name in enumerate(CLASSES)}}
    data = {"origin": {"lat": origin[0], "lon": origin[1]}, "classes": CLASSES, "paletteStep": PALETTE_STEP, "rasters": [raster],
            "sources": {"grass, water": "OpenStreetMap parks, gardens, pitches, grass and water polygons in 10-fetch-the-ground/data/<key>/site.json",
                        "asphalt, concrete": "not painted here (no LiDAR to carry); 70-lay-the-streets.py draws the roads and sidewalks from planimetrics.json"}}
    SurfacesFile.model_validate(data)
    (out / "surfaces.json").write_text(json.dumps(data, indent=1))
    return data


# ── the step ─────────────────────────────────────────────────────────────

def gather(area: Area, osm_file: Path | None = None, lay: bool = True) -> dict:
    origin, board = area.origin, area.definition["scanBox"]
    ground = data_folder(HERE, area)
    scan = data_folder(HERE.parent / "15-scan-the-structures", area)
    ground.mkdir(parents=True, exist_ok=True)
    scan.mkdir(parents=True, exist_ok=True)
    osm, osm_date = load_osm(ground, board, osm_file)
    rows, trees_date = load_trees(ground, board)
    x0, y0 = local_xy(board["south"], board["west"], origin)
    x1, y1 = local_xy(board["north"], board["east"], origin)
    rect = sbox(x0, y0, x1, y1)
    o = {"lat": origin[0], "lon": origin[1]}

    # features, buildings, the park
    feats = osm.areas(origin, lambda t: any(t.get(k) in PARK_KINDS for k in FEATURE_KEYS))
    park = max((f for f in feats if f[2].get("leisure") == "park" and f[3].intersects(rect)), key=lambda f: f[3].intersection(rect).area, default=None)
    blds = [(f"{typ}/{ident}", g, building_height(t), t) for typ, ident, t, g in osm.areas(origin, lambda t: "building" in t and t.get("building") != "no") if g.intersects(rect)]
    foots = [(ident, g.intersection(rect.buffer(20)), h[0]) for ident, g, h, _ in blds]
    how = [h[1] for _, _, h, _ in blds]

    site_buildings = [{"rings": [[[round(x, 1), round(y, 1)] for x, y in r] for r in rs], "heightM": round(max(h[0], 3.0), 1)}
                      for _, g, h, _ in blds for rs in rings_of(g)]
    site_features = [{"kind": next(t[k] for k in FEATURE_KEYS if t.get(k) in PARK_KINDS), "name": t.get("name"),
                      "ring": [[round(x, 1), round(y, 1)] for x, y in rs[0]]} for _, _, t, g in feats for rs in rings_of(g)]
    census = census_trees(rows, origin, board)
    extra = osm_trees(osm, origin, board, census)
    streets = street_ways(osm, origin, (x0 - 30, y0 - 30, x1 + 30, y1 + 30))
    reach = (x0, y0, x1, y1)
    bridges = [{"id": w["id"], "name": w["name"], "kind": w["kind"], "layer": int(osm.ways[w["id"]][1].get("layer") or 1),
                "widthM": road_width(osm.ways[w["id"]][1]), "pts": w["pts"]} for w in streets if w["bridge"]]
    rails = []
    for wid, (refs, t) in sorted(osm.ways.items()):
        if t.get("railway") == "rail":
            pts = [[round(v, 1) for v in p] for p in osm.way_xy(wid, origin)]
            if any(x0 <= p[0] <= x1 and y0 <= p[1] <= y1 for p in pts):
                cover = "tunnel" if t.get("tunnel") not in (None, "no") else "bridge" if t.get("bridge") not in (None, "no") else "open"
                rails.append({"id": wid, "name": t.get("name"), "operator": t.get("operator"), "cover": cover, "tunnel": t.get("tunnel"),
                              "bridge": t.get("bridge"), "cutting": t.get("cutting"), "pts": pts})

    site = {"origin": o, "easementBufferM": 0.0, "ramp": [], "rampSource": "none (a park area has no ramp)",
            "trees": [[t["x"], t["y"], round((t["dbhCm"] or 15.0) / 2.54, 1)] for t in census + extra],
            "buildings": site_buildings, "bridges": bridges, "features": site_features, "rails": rails,
            "sources": {"trees": "Ville de Montréal, Arbres publics (donnees.montreal.ca, CC BY 4.0), DHP in cm shown here in inches; OpenStreetMap natural=tree for the rest",
                        "buildings": f"OpenStreetMap building footprints; heights from OSM height ({how.count('height')}) or levels ({how.count('levels')}), else {HEIGHT_DEFAULT_M:g} m assumed ({how.count('default')}): inferred",
                        "bridges": "OpenStreetMap", "features": "OpenStreetMap", "rails": "OpenStreetMap"}}
    write_site(ground / "site.json", site)

    streets_file = {"origin": o, "bboxLonLat": [board["west"], board["south"], board["east"], board["north"]], "source": "OpenStreetMap",
                    "ways": streets, "crossings": street_points(osm, origin, reach, "crossing"), "signals": street_points(osm, origin, reach, "traffic_signals")}
    (ground / "streets.json").write_text(json.dumps(streets_file, separators=(",", ":")))

    # the corridor: the area's own street block, when its file names one (a "corridor" way id), else just the park
    corridor, cw = street_at_origin(osm, streets)
    note = f"{park[2].get('name', 'park')} (OpenStreetMap {park[0]}/{park[1]}), clipped to the box" + (f", with the street block at the origin (way {cw}) 12 m either side" if corridor else "") if park else "the whole box"
    region = region_of(osm, area, board, origin, park, corridor, note)
    write_region(ground / "region.json", region)

    grids = {"inner": flat_ground(ground, "heights", board, 1.0, origin, "inner", ["heights-middle.json"]),
             "middle": flat_ground(ground, "heights-middle", board, 4.0, origin, "middle", None)}
    inpark = in_the_park(osm, origin, park, rect)
    (ground / "in-the-park.json").write_text(json.dumps(inpark, separators=(",", ":")))
    plan = planimetrics(osm, origin, streets, [g for _, g, _, _ in blds], rect.buffer(4))
    (ground / "planimetrics.json").write_text(json.dumps(plan, separators=(",", ":")))

    # step 15's files
    from write_the_structures import (BuildingsFile, DecksFile, PiersFile, ScanSummary, TreesFile, pack_buildings, pack_trees, write_json)
    rows15 = []
    for t in census + extra:
        h, r = tree_size(t["dbhCm"])
        rows15.append([t["x"], t["y"], 0.0, h, r, round(t["dbhCm"] / 2.54, 1) if t["dbhCm"] else None, t["species"]])
    trees_source = "Ville de Montréal Arbres publics (CC BY 4.0) positions, DHP and species; heights and crowns inferred from DHP; ground 0 m (flat)"
    TreesFile.model_validate({"origin": o, "source": trees_source, "flownOn": None, "count": len(rows15), "fields": ["x", "y", "groundZ", "heightM", "crownRadiusM", "dbhIn", "species"], "trees": [tuple(r) for r in rows15]})
    (scan / "trees.json").write_text(json.dumps({"origin": o, "source": trees_source, "flownOn": None, "count": len(rows15),
                                                  "fields": ["x", "y", "groundZ", "heightM", "crownRadiusM", "dbhIn", "species"], "trees": rows15}, separators=(",", ":")))
    pack_trees(scan, rows15)
    xyz, bindex = build_buildings(foots)
    bsource = "OpenStreetMap footprints extruded flat-roofed from z = 0; heights from tags where mapped, else assumed (inferred)"
    bfile = {"origin": o, "source": bsource, "units": "metres, local frame", "offsetsIn": "vertices", "roofFirst": "each building's roof triangles come first",
             "count": len(bindex), "vertexCount": len(xyz), "buildings": bindex}
    BuildingsFile.model_validate(bfile)
    (scan / "buildings.json").write_text(json.dumps(bfile, separators=(",", ":")))
    xyz.astype("<f4").tofile(scan / "buildings.f32")
    pack_buildings(scan, xyz, bindex)
    write_json(scan / "decks.json", DecksFile, {"origin": o, "source": "none in this area", "decks": [], "portals": []})
    write_json(scan / "piers.json", PiersFile, {"origin": o, "source": "none in this area", "piers": [], "lines": []})
    counts = {"trees": len(rows15), "treesMatched": len(census), "inventoryTrees": len(census), "buildings": len(bindex), "buildingTriangles": len(xyz) // 3,
              "buildingsHeightTagged": how.count("height"), "buildingsLevelsTagged": how.count("levels"), "buildingsHeightAssumed": how.count("default"),
              "footprints": len(foots), "decks": 0, "portals": 0, "piers": 0, "seawalls": 0, "shoreLines": 0, "bridgeElevationPoints": 0}
    scan_file = {"origin": o, "box": board, "counts": counts, "source": "clipped OpenStreetMap and Montréal open data; flat ground (see provenance.json)"}
    ScanSummary.model_validate(scan_file)
    (scan / "scan.json").write_text(json.dumps(scan_file, indent=1))

    # play areas and the lawns, then the streets
    from lay_the_streets import PlayAreasFile, play_areas_from_elements, lay_streets
    frame = Frame(origin)
    play = play_areas_from_elements(osm.overpass_elements(), frame)
    play_file = {"origin": o, "source": "OpenStreetMap", "areas": play}
    PlayAreasFile.model_validate(play_file)
    (scan / "play-areas.json").write_text(json.dumps(play_file, separators=(",", ":")))
    lawn = [g.intersection(rect.buffer(4)) for _, _, t, g in feats if any(t.get(k) in {"park", "garden", "grass", "meadow", "village_green", "recreation_ground"} for k in FEATURE_KEYS)]
    water = [g for _, _, t, g in feats if t.get("natural") == "water"]
    surfaces_raster(scan, origin, (x0 - 4, y0 - 4, x1 + 4, y1 + 4), lawn, water)
    laid = lay_streets(scan, ground, frame) if lay else {}

    provenance = {
        "area": area.key, "generated": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), "board": board,
        "sources": {"osm": {"what": "streets, parks, building footprints, pitches, crossings, signals", "call": f"{OSM_API}?bbox=<board>", "fetched": osm_date,
                            "licence": "ODbL 1.0, © OpenStreetMap contributors", "file": "osm-raw.xml"},
                    "trees": {"what": "public-tree inventory rows inside the board", "resource": TREES_RESOURCE, "dataset": "https://donnees.montreal.ca/dataset/arbres",
                              "fetched": trees_date, "licence": "CC BY 4.0, Ville de Montréal", "file": "trees-raw.json"}},
        "counts": {**counts, "streetWays": len(streets), "crossings": len(streets_file["crossings"]), "signals": len(streets_file["signals"]),
                   "features": len(site_features), "playAreas": len(play), "facilities": len(inpark["facilities"]), "parkBuildings": len(inpark["buildings"]), "easementM2": region["easement"]["areaM2"]},
        "inferred": ["ground height (flat 0 m, no DEM)", "building heights without a height or levels tag", "tree heights and crown radii (from DHP)",
                     "road widths and sidewalks", "no aerial photo: a neutral colour tile"],
        "notLoaded": "the City's sidewalk, roadway and building layers are whole-city downloads; none is used here",
        "grids": grids, "streets": {k: (v["triangleCount"] if v else 0) for k, v in laid.items()},
    }
    (ground / "provenance.json").write_text(json.dumps(provenance, indent=1, ensure_ascii=False))
    return provenance


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--osm", type=Path, help="reuse this OpenStreetMap XML instead of fetching (copied to osm-raw.xml)")
    ap.add_argument("--no-streets", action="store_true", help="skip 70-lay-the-streets.py (the surfaces meshes)")
    args = ap.parse_args(argv)
    area = current_area()
    if area is None:
        raise SystemExit("set EXIT12N_AREA to a Montréal area's file in 10-fetch-the-ground/areas")
    p = gather(area, args.osm, lay=not args.no_streets)
    print(json.dumps(p["counts"], indent=1))


if __name__ == "__main__":
    main()
