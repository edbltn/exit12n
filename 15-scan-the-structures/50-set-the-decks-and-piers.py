"""Set the decks and the piers. Bridge, rail-bridge and pedestrian-bridge decks (planimetrics r9cu-9r7b)
and elevated stations (dwer-xbgx) get a deck height per vertex from the city's bridge elevation points
along them (9uxf-ng6q), else the first-return surface's median inside them less 0.3 m; tunnel portals
are kept as rings. Piers and seawalls (6hbv-tek4) get their surveyed elevation, and the pierhead and
bulkhead lines (usmc-hn5p) come along. A few known structures are reported as sanity numbers.
"""
from __future__ import annotations

import json
import math

import httpx

import numpy as np
from numpy.typing import ArrayLike

from lay_the_scan_grid import Grid, log, median_in, r2, rings_of
from measure_in_local_metres import Frame, distance_to_ring, distance_to_segments, ft_to_m, point_in_ring
from read_the_city_data import DATASETS, socrata

DECK_KINDS = {"2300": ("bridge", 1.5), "2320": ("rail-bridge", 2.5), "2330": ("pedestrian-bridge", 1.5),
              "2140": ("elevated-station", 2.5)}
STATION_REACH_M = 40.0  # elevation points this close to an elevated station give its track deck
# the Exit 12N off-ramp (OSM way 5669370) at its ends and middle, lat/lon, to find the portal beside it
RAMP_SAMPLE = [(40.810562, -73.967223), (40.813904, -73.964394), (40.8163, -73.962665), (40.817659, -73.961018)]


def deck_heights(ring: ArrayLike, elevation_pts: ArrayLike, dsm_median: float | None) -> tuple[np.ndarray, str]:
    """Per-vertex deck-surface height for a structure ring: along its long axis from the elevation points
    (x, y, z) inside it when there are at least two at different places along it, else the DSM median - 0.3 m."""
    r = np.asarray(ring, float)
    pts = np.asarray(elevation_pts, float).reshape(-1, 3)
    if len(pts) >= 2:
        c = r.mean(axis=0)
        if len(r) >= 2 and np.ptp(r, axis=0).max() > 0:
            _, _, vt = np.linalg.svd(np.r_[r, pts[:, :2]] - c, full_matrices=False)
            axis = vt[0]
        else:
            axis = np.array([1.0, 0.0])
        t = (pts[:, :2] - c) @ axis
        if np.ptp(t) > 1.0:
            o = np.argsort(t)
            return np.interp((r - c) @ axis, t[o], pts[o, 2]), "elevation-points"
        return np.full(len(r), float(np.median(pts[:, 2]))), "elevation-points"
    if dsm_median is None or not np.isfinite(dsm_median):
        return np.full(len(r), np.nan), "none"
    return np.full(len(r), dsm_median - 0.3), "dsm-median"


def deck_clearance(g: Grid, dtm: np.ndarray, rings: list, pts: np.ndarray, z_ring: ArrayLike) -> list[float] | None:
    """Median and 90th-percentile height of the deck surface above the DTM over the cells inside the ring."""
    w = g.window_of(rings[0])
    if not w:
        return None
    m = g.mask(rings, w)
    if not m.any():
        return None
    rr, cc = np.nonzero(m)
    x, y = g.centre(rr + w[0], cc + w[1])
    if len(pts) >= 2:
        zc, _ = deck_heights(np.c_[x, y], pts, None)
    else:
        zc = np.full(len(x), float(np.nanmedian(z_ring)))
    gap = zc - dtm[rr + w[0], cc + w[1]]
    return [round(float(np.median(gap)), 1), round(float(np.percentile(gap, 90)), 1)]


def _deck(f: dict, frame: Frame, g: Grid, dtm: np.ndarray, dsm: np.ndarray, ep: np.ndarray, decks: list, portals: list) -> None:
    """One planimetric structure: a portal, or a deck with its heights and clearance."""
    props = f["properties"]
    code = str(props.get("feat_code"))
    name = props.get("name")
    name = None if not name or name.upper() == "NO NAME" else name
    for rings in rings_of(f["geometry"], frame):
        outer = rings[0]
        if code == "2310":
            portals.append({"kind": "tunnel-portal", "name": name, "ring": r2(outer),
                            "_ground": median_in(g, dtm, rings), "_dsm": median_in(g, dsm, rings)})
            continue
        if code not in DECK_KINDS:
            continue
        kind, thick = DECK_KINDS[code]
        inside = point_in_ring(ep[:, 0], ep[:, 1], outer) if len(ep) else np.zeros(0, bool)
        if kind == "elevated-station" and inside.sum() < 2 and len(ep):
            # the DSM over a station is its roof; the track deck is the viaduct's, measured just beside it
            inside = distance_to_ring(ep[:, 0], ep[:, 1], outer) <= STATION_REACH_M
        z, zsrc = deck_heights(outer, ep[inside], median_in(g, dsm, rings))
        ground = median_in(g, dtm, rings)
        under = deck_clearance(g, dtm, rings, ep[inside], z)
        decks.append({"kind": kind, "name": name, "ring": r2(outer), "z": [round(float(v), 2) for v in z],
                      "thicknessM": thick, "zSource": zsrc, "elevationPoints": int(inside.sum()),
                      "groundZ": round(ground, 2) if np.isfinite(ground) else None,
                      "_clearance": under})


def drop_unheighted(decks: list[dict]) -> tuple[list[dict], int]:
    """The decks that have a height, and how many had none (no elevation point inside or beside them and no first-return
    surface over them: a deck whose height is NaN cannot be raised, and NaN is not JSON, so decks.json would not parse)."""
    kept = [d for d in decks if d["zSource"] != "none" and all(math.isfinite(v) for v in d["z"])]
    return kept, len(decks) - len(kept)


def deck_sanity(decks: list[dict], portals: list[dict], frame: Frame) -> list[dict]:
    """The Riverside Drive viaduct, the IRT 125th St station and the Amtrak portal at the ramp, as measured."""
    sanity_decks: list[dict] = []

    def centroid_ll(d: dict) -> tuple[float, float]:
        lon_, lat_ = frame.to_lonlat(*np.asarray(d["ring"]).mean(axis=0))
        return round(float(lat_), 5), round(float(lon_), 5)

    def report(label: str, d: dict) -> None:
        z = np.asarray(d["z"])
        sanity_decks.append({"label": label, "kind": d["kind"], "at": centroid_ll(d), "deckZ": [float(z.min()), float(z.max())],
                             "groundZ": d["groundZ"], "clearanceM": d["_clearance"], "zSource": d["zSource"],
                             "elevationPoints": d["elevationPoints"]})

    # the Riverside Drive viaduct: bridge pieces along Riverside Drive from W 125th to W 135th St
    vx0, vy0 = frame.from_lonlat(-73.9598, 40.8180)
    vx1, vy1 = frame.from_lonlat(-73.9548, 40.8250)
    for d in decks:
        if d["kind"] == "bridge":
            c = np.asarray(d["ring"]).mean(axis=0)
            if distance_to_segments(c[0], c[1], [(vx0, vy0), (vx1, vy1)]) < 80:
                report("Riverside Drive viaduct", d)
    sx, sy = frame.from_lonlat(-73.9585, 40.8155)  # Broadway at W 125th St
    for d in decks:
        if d["kind"] == "elevated-station" and math.hypot(*(np.asarray(d["ring"]).mean(axis=0) - [sx, sy])) < 60:
            report("IRT 125th St station", d)
    ramp = np.array([frame.from_lonlat(lo, la) for la, lo in RAMP_SAMPLE])
    if portals:
        pt = min(portals, key=lambda q: np.hypot(*(ramp - np.asarray(q["ring"]).mean(axis=0)).T).min())
        sanity_decks.append({"label": "Amtrak portal at the ramp", "kind": "tunnel-portal", "at": centroid_ll(pt),
                             "groundZ": round(pt["_ground"], 2), "dsmZ": round(pt["_dsm"], 2),
                             "distanceFromRampM": round(float(np.hypot(*(ramp - np.asarray(pt["ring"]).mean(axis=0)).T).min()), 1)})
    return sanity_decks


def scan_decks(client: httpx.Client, frame: Frame, g: Grid, dtm: np.ndarray, dsm: np.ndarray, where_box: str) -> tuple[list[dict], list[dict], list[dict], np.ndarray]:
    """The decks and portals (their working fields dropped), the deck sanity numbers, and the bridge elevation points."""
    elev = socrata(client, DATASETS["elevation"], f"{where_box} AND sub_code=300020")
    ep = np.array([[*frame.from_lonlat(*f["geometry"]["coordinates"][:2]), ft_to_m(float(f["properties"]["elevation"]))]
                   for f in elev if f.get("geometry") and f["properties"].get("elevation")]).reshape(-1, 3)
    decks: list[dict] = []
    portals: list[dict] = []
    structures = socrata(client, DATASETS["transport"], where_box) + socrata(client, DATASETS["railroad"], f"{where_box} AND feat_code=2140")
    for f in structures:
        _deck(f, frame, g, dtm, dsm, ep, decks, portals)
    decks, unheighted = drop_unheighted(decks)
    if unheighted:
        log(f"decks: {unheighted} deck(s) with no measured height left out")
    sanity_decks = deck_sanity(decks, portals, frame)
    for s in sanity_decks:
        log("decks:", json.dumps(s))
    for pt_ in portals:
        pt_.pop("_ground"), pt_.pop("_dsm")
    for d in decks:
        d.pop("_clearance")
    log(f"decks: {len(decks)} decks ({', '.join(sorted({d['kind'] for d in decks}))}), {len(portals)} portals, "
        f"{len(ep)} bridge elevation points")
    return decks, portals, sanity_decks, ep


def scan_piers(client: httpx.Client, frame: Frame, g: Grid, dsm: np.ndarray, where_box: str) -> tuple[list[dict], list[dict]]:
    """Piers and seawalls with their deck heights, and the pierhead and bulkhead lines."""
    piers = []
    for f in socrata(client, DATASETS["hydro"], f"{where_box} AND feat_code in(2800,2820)"):
        props = f["properties"]
        kind = "pier" if str(props.get("feat_code")) == "2800" else "seawall"
        for rings in rings_of(f["geometry"], frame):
            e = props.get("elevation")
            z, zsrc = (ft_to_m(float(e)), "elevation") if e not in (None, "") else (median_in(g, dsm, rings) - 0.3, "dsm-median")
            piers.append({"kind": kind, "ring": r2(rings[0]), "z": round(float(z), 2), "zSource": zsrc})
    lines = []
    for f in socrata(client, DATASETS["dcm"], f"{where_box} AND feat_type in('Pierhead_line','Bulkhead_line')"):
        geom = f["geometry"]
        parts = geom["coordinates"] if geom["type"] == "MultiLineString" else [geom["coordinates"]]
        for part in parts:
            a = np.array(part, float)[:, :2]
            x, y = frame.from_lonlat(a[:, 0], a[:, 1])
            lines.append({"kind": f["properties"]["feat_type"].split("_")[0].lower(), "pts": r2(np.c_[x, y])})
    npier = sum(p["kind"] == "pier" for p in piers)
    log(f"piers: {npier} piers, {len(piers) - npier} seawalls, {len(lines)} pierhead/bulkhead lines")
    return piers, lines
