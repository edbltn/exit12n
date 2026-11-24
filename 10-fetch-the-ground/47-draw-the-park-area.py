"""Draw a park area: the edit area (tier 0) is the park itself, NYC Parks' own polygons of it between two cross
streets (the property's file runs the whole length of Riverside Park, so each cut is a street's centreline extended);
the board (tier 1) is that park with a modest margin round it, the river, Riverside Drive and the first row of
buildings. Beyond the board nothing is drawn, as in Exit 12N.

The same region.json shape as 40-draw-the-study-areas.py writes for Exit 12N (the viewer reads one shape), with
no ramp: `easement.kind` is "editable", `easement.outlines` the park, `neighbourhood.outlines` the board. The park's
pieces leave out the parkway and Riverside Drive's lanes, so those stay in the board's grey, and the park is what
people can edit. Built on a 2 m raster in local metres like the Exit 12N study area, the outlines traced along the
cell edges and simplified to 3 m; the margin is a distance transform, so the board's corners are round.
"""
from __future__ import annotations

import math
from typing import Callable

import numpy as np
from scipy import ndimage

from draw_the_study_areas import Raster, _dilate, _erode, even_odd_area, outlines
from measure_in_local_metres import M_PER_DEG_LAT, local_xy, signed_area
from pick_the_area import Area

XYFn = Callable[[float, float], tuple[float, float]]


def cut_line(cut: dict, xy: XYFn) -> tuple[np.ndarray, np.ndarray]:
    """A cross street's line in local metres: a point on it and its unit direction (from `from` to `to`)."""
    a, b = np.array(xy(*cut["from"])), np.array(xy(*cut["to"]))
    return a, (b - a) / np.linalg.norm(b - a)


def between_the_cuts(X: np.ndarray, Y: np.ndarray, south: tuple[np.ndarray, np.ndarray], north: tuple[np.ndarray, np.ndarray]) -> np.ndarray:
    """The cells between the two lines (the lines are streets, so almost parallel): north of the south line and south
    of the north one, each side told by where the other line's midpoint lies."""
    def side(line: tuple[np.ndarray, np.ndarray], toward: np.ndarray) -> np.ndarray:
        p, d = line
        n = np.array([-d[1], d[0]])
        sign = 1.0 if (toward - p) @ n > 0 else -1.0
        return sign * ((X - p[0]) * n[0] + (Y - p[1]) * n[1]) >= 0
    return side(south, north[0]) & side(north, south[0])


def clip_ring(ring: list[tuple[float, float]], through: np.ndarray, normal: np.ndarray) -> list[tuple[float, float]]:
    """A ring cut to the half-plane on `normal`'s side of the line through `through` (Sutherland-Hodgman: for a concave
    ring the cut may leave zero-width slivers along the line, which fill nothing)."""
    out: list[tuple[float, float]] = []
    inside = lambda p: (p[0] - through[0]) * normal[0] + (p[1] - through[1]) * normal[1] >= 0
    for a, b in zip(ring, ring[1:] + ring[:1]):
        ia, ib = inside(a), inside(b)
        if ia:
            out.append(a)
        if ia != ib:
            da = (a[0] - through[0]) * normal[0] + (a[1] - through[1]) * normal[1]
            db = (b[0] - through[0]) * normal[0] + (b[1] - through[1]) * normal[1]
            t = da / (da - db)
            out.append((a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])))
    return out


def clip_to_the_cuts(rings: list[list[list[tuple[float, float]]]], south: tuple[np.ndarray, np.ndarray], north: tuple[np.ndarray, np.ndarray]) -> list[list[list[tuple[float, float]]]]:
    """The polygons (lists of rings) cut between the two street lines; polygons nothing of which is left are dropped."""
    def normal(line: tuple[np.ndarray, np.ndarray], toward: np.ndarray) -> np.ndarray:
        n = np.array([-line[1][1], line[1][0]])
        return n if (toward - line[0]) @ n > 0 else -n
    ns, nn = normal(south, north[0]), normal(north, south[0])
    out = []
    for poly in rings:
        cut = [clip_ring(clip_ring(r, south[0], ns), north[0], nn) for r in poly]
        if cut and len(cut[0]) >= 3:
            out.append([r for r in cut if len(r) >= 3])
    return out


def the_park(d: dict, pieces: dict) -> dict:
    """The park's one record: the property `id` names and, where the park is more than one property (Harlem River Park is a
    strip and pieces beside it), the ones `alsoIds` names, their polygons together, under the first one's name."""
    ids = [d["id"], *d.get("alsoIds", [])]
    found = {p["id"]: p for p in pieces["parks"]}
    for i in ids:
        if i not in found:
            raise ValueError(f"the park pieces have no property {i}")
    first = found[ids[0]]
    if len(ids) == 1:
        return first
    return {"id": first["id"], "name": first["name"], "ids": ids, "polygons": [poly for i in ids for poly in found[i]["polygons"]]}


def build_park_area(area: Area, pieces: dict, planimetrics: list[dict] | None = None, cell_m: float = 2.0, margin_m: float | None = None) -> dict:
    """region.json's content for a park area: the park (from `pieces["parks"]`, the property the area names) between its
    two cuts, and the board round it. The property's polygons take in the parkway and Riverside Drive along its edges;
    with `planimetrics` (the city's roadbed polygons, local metres) the roads are taken out of the edit area, so nobody
    places a bench on the parkway, while the board is drawn round the whole property either way. `margin_m` overrides
    the area's own margin (a test's small raster)."""
    d = area.definition["park"]
    margin = float(d["marginM"] if margin_m is None else margin_m)
    origin = area.origin
    xy: XYFn = lambda lon, lat: local_xy(lat, lon, origin)
    park = the_park(d, pieces)
    rings = [[[xy(*c) for c in ring] for ring in poly] for poly in park["polygons"]]
    # ground beyond the property that the area names as editable too (Harlem's greenway link, not NYC Parks property)
    also = d.get("alsoAreas", [])
    rings += [[[xy(*c) for c in ring] for ring in a["rings"]] for a in also]
    south, north = cut_line(d["cuts"]["south"], xy), cut_line(d["cuts"]["north"], xy)

    reach = margin + 120  # the raster reaches past the board's margin by a few cells of slack
    # only the stretch the cuts hold (the property runs on beyond them)
    rings = clip_to_the_cuts(rings, south, north)
    if not rings:
        raise ValueError(f"no part of {park['name']} lies between {d['cuts']['south']['name']} and {d['cuts']['north']['name']}")
    pts = np.array([c for poly in rings for ring in poly for c in ring]).reshape(-1, 2)
    keep = np.ones(len(pts), bool)
    lo, hi = pts[keep].min(axis=0) - reach, pts[keep].max(axis=0) + reach
    R = Raster(float(lo[0]), float(lo[1]), cell_m, int(math.ceil((hi[0] - lo[0]) / cell_m)), int(math.ceil((hi[1] - lo[1]) / cell_m)))
    X, Y = R.centres()
    band = between_the_cuts(X, Y, south, north)
    # the pieces seal their seams (a footpath between two properties is not a gap); a gap wider than 4 m, the parkway's, stays
    property_mask = _erode(_dilate(R.fill(rings), 2), 2) & band
    mask = property_mask
    roads = [p["rings"] for p in planimetrics or [] if p["kind"] == "roadbed"]
    if roads:
        road_mask = np.zeros_like(mask)
        for rr in roads:
            road_mask |= R.fill([rr])
        mask = property_mask & ~_dilate(road_mask, 1)
    park_rings = outlines(R, mask, 400)
    # the board: the whole property and everything within the margin of it (rounded), kept to one polygon's outline
    near = ndimage.distance_transform_edt(~property_mask, sampling=cell_m) <= margin
    hood_rings = outlines(R, near, 10_000, 3.0)
    allpts = np.array([p for ring in hood_rings for p in ring])
    (w, s), (e, nn) = allpts.min(axis=0), allpts.max(axis=0)
    to_ll = lambda x, y: [round(float(origin[1] + x / (M_PER_DEG_LAT * math.cos(math.radians(origin[0])))), 7), round(float(origin[0] + y / M_PER_DEG_LAT), 7)]
    sw, ne = to_ll(w, s), to_ll(e, nn)
    edge = lambda cut, line: {"name": cut["name"], "through": [round(float(v), 1) for v in line[0]], "direction": [round(float(v), 5) for v in line[1]]}
    return {
        "origin": {"lat": origin[0], "lon": origin[1]},
        "cellM": cell_m,
        "easement": {"kind": "editable", "source": f"{park['name']} ({d['id']}{''.join(' with ' + ', '.join(park['ids'][1:]) if 'ids' in park else '')}), NYC Parks Properties enfh-gkve, between {d['cuts']['south']['name']} and {d['cuts']['north']['name']}" +
                               "".join(f"; with {a['name']} ({a['source']})" for a in also),
                     "marginM": 0, "osmWays": [], "ramp": [], "outlines": park_rings,
                     "outline": max(park_rings, key=lambda r: abs(signed_area(np.array(r)))) if park_rings else [],
                     "areaM2": round(even_odd_area(park_rings), 1)},
        "neighbourhood": {
            "outlines": hood_rings,
            "outlinesLonLat": [[to_ll(x, y) for x, y in ring] for ring in hood_rings],
            "bounds": [round(float(v), 1) for v in (w, s, e, nn)],
            "bboxLonLat": [sw[0], sw[1], ne[0], ne[1]],
            "areaKm2": round(sum(signed_area(np.array(r)) for r in hood_rings) / 1e6, 3),
            "pieces": [
                {"name": park["name"], "source": f"NYC Parks Properties enfh-gkve, {d['id']}", "cells": int(mask.sum()), "touchesOthers": False},
                *({"name": a["name"], "source": a["source"], "touchesOthers": True,
                   "cells": int((R.fill(clip_to_the_cuts([[[xy(*c) for c in ring] for ring in a["rings"]]], south, north)) & mask).sum())} for a in also),
                {"name": f"The margin: {margin:g} m round the park", "source": "a distance transform of the park", "cells": int(near.sum() - property_mask.sum()), "touchesOthers": True},
            ],
            "southEdge": edge(d["cuts"]["south"], south),
            "northEdge": edge(d["cuts"]["north"], north),
        },
        "landmarks": [],
        "sources": {"parks": "NYC Parks Properties (Socrata enfh-gkve)", "cuts": "OpenStreetMap ways, kept in the area's file", "ramp": "none (a park area has no ramp)"},
    }
