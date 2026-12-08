"""Gather the site: everything the viewer raises in 3D where the scan has nothing, in local metres
(x east, y north), heights left to the grid: the NYC Parks census trees (OpenStreetMap's mapped trees
when the census is down), the city's building footprints with their roof heights, and OpenStreetMap's
bridge ways (with a width from their tags), rail lines and park, wood, water and campus features, and its
railways as `rails`, with their tags and cover (open, tunnel or bridge).
"""
from __future__ import annotations

import read_the_local_osm as local_osm
from measure_in_local_metres import FEET, local_xy
from read_the_sources import polygons_of, rails_from_osm

BRIDGE_WIDTH_M = {"motorway": 13.0, "motorway_link": 6.0, "trunk": 13.0, "primary": 16.0, "secondary": 16.0, "tertiary": 12.0,
                  "residential": 10.0, "service": 5.0, "pedestrian": 8.0, "footway": 3.0, "cycleway": 3.0, "path": 2.5, "steps": 2.5,
                  "rail": 5.0, "subway": 8.0, "light_rail": 6.0, "platform": 4.0}


def bridge_width(tags: dict) -> float:
    try:
        return float(str(tags["width"]).split()[0])
    except (KeyError, ValueError):
        pass
    kind = tags.get("highway") or tags.get("railway") or ""
    w = BRIDGE_WIDTH_M.get(kind, 4.0)
    if tags.get("lanes", "").isdigit():
        w = max(w, 3.3 * int(tags["lanes"]) + 1.5)
    return w


def build_site(ramp: dict[int, list[list[float]]], ramp_source: str, buffer_m: float, origin: tuple[float, float],
               osm: dict | None, trees: list[dict] | None, footprints: list[dict]) -> dict:
    """Everything the viewer raises in 3D, in local metres (x east, y north), heights left to the grid."""
    xy = lambda lat, lon: [round(v, 1) for v in local_xy(lat, lon, origin)]
    site: dict = {
        "origin": {"lat": origin[0], "lon": origin[1]},
        "easementBufferM": buffer_m,
        "ramp": [[xy(lat, lon) for lat, lon in pts] for pts in ramp.values()],
        "rampSource": ramp_source,
        "trees": [], "buildings": [], "bridges": [], "features": [], "rails": rails_from_osm(osm, origin),
        "sources": {},
    }
    # trees: [x, y, dbh inches]; NYC Parks first, OSM nodes (no size) for whatever it lacks
    if trees:
        unplaced = 0
        for t in trees:
            try:
                lon, lat = t["location"]["coordinates"]
                dbh = float(t.get("dbh") or 6)
            except (KeyError, TypeError, ValueError):
                unplaced += 1
                continue
            if t.get("tpstructure", "").lower().startswith("stump"):
                continue
            site["trees"].append(xy(lat, lon) + [round(dbh, 1)])
        if unplaced:
            print(f"site {unplaced} NYC Parks trees without a location or a readable diameter left out", flush=True)
        site["sources"]["trees"] = "NYC Parks Forestry Tree Points (hn5i-inap)"
    elif osm:
        for e in osm["elements"]:
            if e["type"] == "node" and e.get("tags", {}).get("natural") == "tree":
                site["trees"].append(xy(e["lat"], e["lon"]) + [8.0])
        site["sources"]["trees"] = "OpenStreetMap natural=tree (no sizes; NYC Parks data unavailable)"
    # buildings: outer ring + holes, roof height in metres
    unread = 0
    for f in footprints:
        p = f.get("properties", {})
        try:
            h = float(p.get("height_roof") or 0) * FEET
        except ValueError:
            h, unread = 0.0, unread + 1
        for poly in polygons_of(f):
            rings = [[xy(lat, lon) for lon, lat in ring] for ring in poly]
            if rings and len(rings[0]) >= 3:
                site["buildings"].append({"rings": rings, "heightM": round(max(h, 3.0), 1)})
    if unread:
        print(f"site {unread} footprints with an unreadable roof height raised to the 3 m minimum", flush=True)
    site["sources"]["buildings"] = "NYC Open Data building footprints (5zhs-2jue), height_roof"
    # bridges and features from OSM
    if osm:
        for e in osm["elements"]:
            if e["type"] != "way" or "geometry" not in e:
                continue
            t = e.get("tags", {})
            pts = [xy(p["lat"], p["lon"]) for p in e["geometry"]]
            closed = len(pts) > 3 and pts[0] == pts[-1]
            if t.get("bridge") or t.get("man_made") == "bridge":
                if closed and t.get("man_made") == "bridge":
                    site["features"].append({"kind": "bridge-area", "name": t.get("name"), "ring": pts})
                else:
                    kind = t.get("highway") or t.get("railway") or "bridge"
                    site["bridges"].append({"id": e["id"], "name": t.get("name"), "kind": kind, "layer": int(t.get("layer") or 1),
                                            "widthM": bridge_width(t), "pts": pts})
            elif t.get("railway") in ("rail", "subway", "light_rail"):
                site["features"].append({"kind": "rail", "name": t.get("name"), "pts": pts, "underground": t.get("tunnel") not in (None, "no")})
            elif closed:
                kind = t.get("natural") or t.get("landuse") or t.get("leisure")
                site["features"].append({"kind": kind, "name": t.get("name"), "ring": pts})
        site["sources"]["bridges"] = site["sources"]["features"] = site["sources"]["rails"] = local_osm.source_label()
    return site
