"""Draw the three study areas. The easement (tier 0) is the part of Exit 12N that would be returned to
the public: `easement.geojson` here (its "returned" features) when the research has drawn it, else the
off-ramp's own footprint (`ramp_footprint`: the planimetric roadbed under OSM way 5669370 with the
medians and retaining walls that touch it, a margin round it, cut off where it meets the parkway's
mainline and Riverside Drive). The neighbourhood (tier 1) is one polygon, the union of Riverside Park north of W 96th St,
the NTAs Morningside Heights and Manhattanville-West Harlem and the Hudson out to the state line,
between the W 96th St line and MN0902's north edge carried west. Everything else is the fog (tier 2).

The union is built on a 2 m raster in local metres (PIL fills the polygons; numpy does the rest): the
river strip runs on each row from the state line to the first NTA, the park from the shore to its
easternmost cell, a 4 m closing seals the seams, and the outline is traced along the cell edges and
simplified to 3 m. No GIS library.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Callable

import numpy as np

import json
from pathlib import Path

from clean_the_bare_earth import minmax_filter
from measure_in_local_metres import M_PER_DEG_LAT, distance_to_lines, local_xy, point_in_polygons, signed_area, simplify_ring
from read_the_sources import FENCE_NTAS, LANDMARK_WAYS, NEIGHBOURHOOD_NTAS, STATE_LINE_RELATION, W96_EAST, W96_WEST

#: the closed off-ramp to W 125th St whose footprint is the easement (the on-ramp back, 5669328, is not in it)
OFF_RAMP = 5669370
#: the research's drawing of the returned land, preferred when it is there (its features of kind "returned")
RESEARCH_FILE = Path(__file__).resolve().parent / "easement.geojson"


@dataclass(frozen=True)
class Raster:
    """A grid of square cells in local metres; row 0 is the SOUTH row (y up)."""
    x0: float
    y0: float
    cell: float
    width: int
    height: int

    def centres(self) -> tuple[np.ndarray, np.ndarray]:
        xs = self.x0 + (np.arange(self.width) + 0.5) * self.cell
        ys = self.y0 + (np.arange(self.height) + 0.5) * self.cell
        return np.meshgrid(xs, ys)

    def fill(self, polygons: list[list[list[tuple[float, float]]]]) -> np.ndarray:
        """Cells whose centre is inside any polygon (rings of local (x, y); inner rings are holes)."""
        from PIL import Image, ImageDraw
        img = Image.new("1", (self.width, self.height), 0)
        draw = ImageDraw.Draw(img)
        for poly in polygons:
            for i, ring in enumerate(poly):
                pts = [((x - self.x0) / self.cell - 0.5, (y - self.y0) / self.cell - 0.5) for x, y in ring]
                if len(pts) >= 3:
                    draw.polygon(pts, fill=0 if i else 1)
        return np.array(img, dtype=bool)


def _dilate(m: np.ndarray, cells: int) -> np.ndarray:
    return minmax_filter(m.astype(np.uint8), 2 * cells + 1, np.max).astype(bool) if cells else m


def _erode(m: np.ndarray, cells: int) -> np.ndarray:
    return minmax_filter(m.astype(np.uint8), 2 * cells + 1, np.min).astype(bool) if cells else m


def trace_outlines(mask: np.ndarray) -> list[np.ndarray]:
    """Closed outlines of a mask along its cell edges, as (n, 2) arrays of corner coordinates
    (col, row), counter-clockwise around filled cells (row up) and clockwise around holes.
    Where two cells touch only at a corner the outlines keep them apart."""
    m = np.pad(mask.astype(bool), 1)
    inner = m[1:-1, 1:-1]
    W = mask.shape[1] + 1
    starts, ends = [], []
    for sel, (sx, sy, ex, ey) in (
        (inner & ~m[:-2, 1:-1], (0, 0, 1, 0)),   # south side, heading east
        (inner & ~m[1:-1, 2:], (1, 0, 1, 1)),    # east side, heading north
        (inner & ~m[2:, 1:-1], (1, 1, 0, 1)),    # north side, heading west
        (inner & ~m[1:-1, :-2], (0, 1, 0, 0)),   # west side, heading south
    ):
        r, c = np.nonzero(sel)
        starts.append((r + sy) * W + c + sx)
        ends.append((r + ey) * W + c + ex)
    out_of: dict[int, list[int]] = {}
    for s, e in zip(np.concatenate(starts).tolist(), np.concatenate(ends).tolist()):
        out_of.setdefault(s, []).append(e)
    loops = []
    for start in list(out_of):
        while out_of.get(start):
            loop, here, nxt = [start], start, out_of[start].pop()
            while True:
                prev, here = here, nxt
                if here == start:
                    break
                loop.append(here)
                dx, dy = here % W - prev % W, here // W - prev // W
                options = out_of[here]
                # at a corner touch, turn left (keep to the cell we are walking around), else go on
                pick = max(options, key=lambda e: (dx * (e // W - here // W) - dy * (e % W - here % W), -abs(e % W - here % W - dx) - abs(e // W - here // W - dy)))
                options.remove(pick)
                nxt = pick
            pts = np.array([(v % W, v // W) for v in loop], dtype=float)
            loops.append(pts)
    return loops


def tier_at(region: dict, x: float, y: float) -> int:
    """0 = the easement, 1 = the neighbourhood, 2 = outside (the rule the viewer's Region.tierAt uses)."""
    if point_in_polygons((x, y), region["easement"]["outlines"]):
        return 0
    return 1 if point_in_polygons((x, y), region["neighbourhood"]["outlines"]) else 2


def even_odd(R: Raster, rings: list) -> np.ndarray:
    """The cells inside the rings by the even-odd rule (a hole's ring takes its cells back out)."""
    m = np.zeros((R.height, R.width), bool)
    for ring in rings:
        m ^= R.fill([[ring]])
    return m


def even_odd_area(rings: list) -> float:
    """The area the rings hold by the even-odd rule (nested rings alternate in and out)."""
    total = 0.0
    for i, ring in enumerate(rings):
        depth = sum(point_in_polygons(tuple(ring[0]), [other]) for j, other in enumerate(rings) if j != i)
        total += abs(signed_area(np.array(ring))) * (1 if depth % 2 == 0 else -1)
    return total


def _past_the_ends(X: np.ndarray, Y: np.ndarray, line: np.ndarray) -> np.ndarray:
    """Cells beyond either end of a polyline: across the line square to its first or last segment."""
    out = np.zeros(X.shape, bool)
    for end, nxt in ((line[0], line[1]), (line[-1], line[-2])):
        d = (end - nxt) / np.linalg.norm(end - nxt)
        out |= (X - end[0]) * d[0] + (Y - end[1]) * d[1] > 0
    return out


def ramp_footprint(line: list[tuple[float, float]], planimetrics: list[dict], walls: list[list[tuple[float, float]]], margin_m: float,
                   cell_m: float = 0.25) -> list[list[list[float]]]:
    """The off-ramp's own footprint, as outlines in local metres: the planimetric roadbed polygon that holds most of
    the ramp's centreline, the parts of the other roadbeds it crosses that lie within the ramp's own half-width of
    the centreline (the taper where it leaves the parkway, the piece where it meets Riverside Drive), the medians and
    retaining walls that touch it; grown by margin_m, never onto the other roadbeds and never past the ramp's two ends."""
    from scipy import ndimage
    L = np.asarray(line, float)
    lo, hi = L.min(axis=0) - 80, L.max(axis=0) + 80
    R = Raster(float(lo[0]), float(lo[1]), cell_m, int(math.ceil((hi[0] - lo[0]) / cell_m)), int(math.ceil((hi[1] - lo[1]) / cell_m)))
    X, Y = R.centres()
    near = lambda rings: (np.asarray(rings[0])[:, 0].max() > lo[0]) & (np.asarray(rings[0])[:, 0].min() < hi[0]) & \
        (np.asarray(rings[0])[:, 1].max() > lo[1]) & (np.asarray(rings[0])[:, 1].min() < hi[1])
    roads = [p["rings"] for p in planimetrics if p["kind"] == "roadbed" and near(p["rings"])]
    medians = [p["rings"] for p in planimetrics if p["kind"] == "median" and near(p["rings"])]
    samples = [a + (b - a) * t for a, b in zip(L[:-1], L[1:]) for t in np.arange(0, 1, 1 / max(1, int(np.hypot(*(b - a)))))]
    held = [sum(point_in_polygons(tuple(q), [rings]) for q in samples) for rings in roads]
    if not roads or max(held) == 0:
        raise ValueError(f"no planimetric roadbed under OSM way {OFF_RAMP}")
    main = int(np.argmax(held))
    beyond = _past_the_ends(X, Y, L)
    own = R.fill([roads[main]]) & ~beyond
    # the ramp's half-width: how far its centreline is from the edge of its roadbed, at the wide end of typical
    edge = ndimage.distance_transform_edt(own) * cell_m
    at = [edge[min(R.height - 1, int((q[1] - R.y0) / cell_m)), min(R.width - 1, int((q[0] - R.x0) / cell_m))] for q in samples]
    half = 1.15 * float(np.percentile([v for v in at if v > 0], 90))
    corridor = (distance_to_lines(X, Y, [L.tolist()]) <= half) & ~beyond
    others = np.zeros_like(own)
    core = own.copy()
    for i, rings in enumerate(roads):
        if i == main:
            continue
        m = R.fill([rings])
        others |= m
        if held[i]:
            core |= m & corridor
    touching = ndimage.binary_dilation(core, iterations=max(1, int(round(1.0 / cell_m))))
    for rings in medians:
        m = R.fill([rings])
        if (m & touching).any():
            core |= m & ~beyond
    for wall in walls:
        w = np.asarray(wall, float)
        if len(w) > 1 and (distance_to_lines(X[touching], Y[touching], [w.tolist()]) <= 3.0).any():
            core |= (distance_to_lines(X, Y, [w.tolist()]) <= 0.4) & ~beyond
    grown = ndimage.distance_transform_edt(~core) * cell_m <= margin_m
    easement = grown & ~(others & ~core) & ~beyond
    easement = ndimage.binary_opening(easement, iterations=2)
    return outlines(R, easement, 50.0, tol=1.5 * cell_m)


def easement_from_research(path: Path, origin: tuple[float, float], kind: str = "returned") -> list[list[list[float]]] | None:
    """The research's returned land (GeoJSON in lon/lat, features whose kind is "returned"), as rings in local metres,
    outer rings and holes alike (every reader takes them even-odd); None when the file is not there or holds none."""
    if not path.exists():
        return None
    rings = []
    for f in json.loads(path.read_text()).get("features", []):
        g, props = f.get("geometry") or {}, f.get("properties") or {}
        if props.get("kind") != kind or g.get("type") not in ("Polygon", "MultiPolygon"):
            continue
        for poly in g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]:
            for ring in poly:
                pts = ring[:-1] if ring[0] == ring[-1] else ring
                rings.append([[round(v, 2) for v in local_xy(lat, lon, origin)] for lon, lat, *_ in pts])
    return rings or None


XYFn = Callable[[float, float], tuple[float, float]]


@dataclass(frozen=True)
class StreetFrame:
    """W 96th St as an axis: d runs west along it, n points north across it; v = n·p. The south edge is
    the street's line; the north edge is the parallel through MN0902's north-west corner."""
    d: np.ndarray
    n: np.ndarray
    south_point: np.ndarray
    nw_corner: np.ndarray

    @property
    def v_south(self) -> float:
        return float(self.n @ self.south_point)

    @property
    def v_north(self) -> float:
        return float(self.n @ self.nw_corner)


def street_frame(xy: XYFn, mn0902: np.ndarray) -> StreetFrame:
    pw, pe = np.array(xy(W96_WEST[1], W96_WEST[0])), np.array(xy(W96_EAST[1], W96_EAST[0]))
    d = (pw - pe) / np.linalg.norm(pw - pe)
    n = np.array([d[1], -d[0]])
    nw_corner = mn0902[np.argmax(mn0902 @ n + mn0902 @ d)]   # its north-west corner, on W 133rd-134th St
    return StreetFrame(d, n, pe, nw_corner)


def waterfront(R: Raster, X: np.ndarray, Y: np.ndarray, band: np.ndarray, state: list[list[tuple[float, float]]], fence: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """The river and the waterfront: on each row, from the state line east to the first NTA. Returns the
    mask and each row's first NTA column."""
    x_state = np.full(R.height, np.inf)
    ys = Y[:, 0]
    for line in state:
        for (ax, ay), (bx, by) in zip(line[:-1], line[1:]):
            if ay == by:
                continue
            rows = (ys >= min(ay, by)) & (ys < max(ay, by)) & np.isinf(x_state)
            x_state[rows] = ax + (ys[rows] - ay) * (bx - ax) / (by - ay)
    east = X > x_state[:, None]
    cols = np.arange(R.width)[None, :]
    after = fence & east
    first = np.where(after.any(axis=1), after.argmax(axis=1), R.width)
    return east & band & (cols < first[:, None]), first


def park_span(R: Raster, park: np.ndarray, band: np.ndarray, first: np.ndarray) -> np.ndarray:
    """The park is many pieces with the parkway and Riverside Drive's lanes between them (those belong to
    the NTAs): on each row take it from the shore to its easternmost cell."""
    cols = np.arange(R.width)[None, :]
    last = np.where(park.any(axis=1), R.width - 1 - park[:, ::-1].argmax(axis=1), -1)
    return band & (cols >= first[:, None]) & (cols <= last[:, None])


def union_of(piece_masks: dict[str, tuple[str, np.ndarray]], band: np.ndarray) -> tuple[np.ndarray, list[dict]]:
    """The pieces' union with the slivers between neighbouring boundaries closed, and each piece's record."""
    union = np.zeros_like(band)
    for _, m in piece_masks.values():
        union |= m
    union = _erode(_dilate(union, 2), 2)
    pieces_out = []
    for name, (source, m) in piece_masks.items():
        others = np.zeros_like(band)
        for other, (_, om) in piece_masks.items():
            if other != name:
                others |= om
        pieces_out.append({"name": name, "source": source, "cells": int(m.sum()), "touchesOthers": bool((_dilate(m, 1) & others).any())})
    return union, pieces_out


def outlines(R: Raster, mask: np.ndarray, min_area_m2: float, tol: float | None = None) -> list[list[list[float]]]:
    """A mask's outlines in local metres, simplified; an island inside a hole of a kept outline belongs to it."""
    to_local = lambda ring: np.column_stack([R.x0 + ring[:, 0] * R.cell, R.y0 + ring[:, 1] * R.cell])
    outers = [to_local(r) for r in trace_outlines(mask) if signed_area(r) * R.cell ** 2 >= min_area_m2]
    outers.sort(key=signed_area, reverse=True)
    kept: list[np.ndarray] = []
    for ring in outers:
        if not any(point_in_polygons(tuple(ring[0]), [k.tolist()]) for k in kept):
            kept.append(ring)
    return [[[round(float(x), 2), round(float(y), 2)] for x, y in simplify_ring(r, tol or 1.5 * R.cell)] for r in kept]


def piece_masks_of(R: Raster, X: np.ndarray, Y: np.ndarray, band: np.ndarray, pieces: dict, easement: list, easement_source: str,
                   xy: XYFn, frame: StreetFrame) -> dict[str, tuple[str, np.ndarray]]:
    """Every piece of the neighbourhood as a mask with its source."""
    rings_of = lambda polys: [[[xy(*c) for c in ring] for ring in poly] for poly in polys]
    ntas = {n["code"]: n for n in pieces["ntas"]}
    parks = {p["id"]: p for p in pieces["parks"]}
    state = [[xy(*c) for c in w["line"]] for w in pieces["stateLine"]]
    fence = np.zeros_like(band)
    for code in FENCE_NTAS:
        fence |= R.fill(rings_of(ntas[code]["polygons"]))
    river, first = waterfront(R, X, Y, band, state, fence)
    park = park_span(R, R.fill(rings_of(parks["M071"]["polygons"])) & band, band, first)
    masks: dict[str, tuple[str, np.ndarray]] = {
        "Riverside Park north of W 96th St": ("NYC Parks Properties enfh-gkve, M071", park),
        "Morningside Heights": ("NTA 2020 9nt8-h7nd, MN0901", R.fill(rings_of(ntas["MN0901"]["polygons"]))),
        "Manhattanville-West Harlem": ("NTA 2020 9nt8-h7nd, MN0902", R.fill(rings_of(ntas["MN0902"]["polygons"]))),
        "The Hudson to the state line, with the waterfront west of the NTAs": (f"OSM relation {STATE_LINE_RELATION}", river),
        "The Exit 12N easement": (easement_source, even_odd(R, easement)),
    }
    for pid in ("M376", "M087"):
        if pid in parks:
            masks[f"{parks[pid]['name']} ({pid})"] = (f"NYC Parks Properties enfh-gkve, {pid}", R.fill(rings_of(parks[pid]["polygons"])) & band)
    for lm in pieces["landmarks"]:
        name = LANDMARK_WAYS.get(lm["osmWay"], lm["name"])
        masks[f"{name} (OSM way {lm['osmWay']})"] = (f"OSM way {lm['osmWay']}", R.fill([[[xy(*c) for c in lm["ring"]]]]) & band)
    return masks


def raster_over(pieces: dict, xy: XYFn, frame: StreetFrame, cell_m: float) -> Raster:
    """A raster over the NTAs and the park and state line between the edges, 60 m margin."""
    rings_of = lambda polys: [[[xy(*c) for c in ring] for ring in poly] for poly in polys]
    ntas = {n["code"]: n for n in pieces["ntas"]}
    parks = {p["id"]: p for p in pieces["parks"]}
    n = frame.n
    in_band = lambda p: (p @ n >= frame.v_south - 300) & (p @ n <= frame.v_north + 300)
    state_pts = np.array([xy(*c) for w in pieces["stateLine"] for c in w["line"]])
    nta_pts = np.array([c for code in NEIGHBOURHOOD_NTAS for poly in rings_of(ntas[code]["polygons"]) for ring in poly for c in ring])
    park_pts = np.array([c for poly in rings_of(parks["M071"]["polygons"]) for ring in poly for c in ring])
    ext = np.vstack([nta_pts, park_pts[in_band(park_pts)], state_pts[in_band(state_pts)]])
    lo, hi = ext.min(axis=0) - 60, ext.max(axis=0) + 60
    return Raster(float(lo[0]), float(lo[1]), cell_m, int(math.ceil((hi[0] - lo[0]) / cell_m)), int(math.ceil((hi[1] - lo[1]) / cell_m)))


def build_study_area(ramp: dict[int, list[list[float]]], pieces: dict, origin: tuple[float, float], margin_m: float,
                     planimetrics: list[dict], streets: dict | None = None, cell_m: float = 2.0, research: Path | None = RESEARCH_FILE,
                     rough: bool = False) -> dict:
    """The easement (A) and the neighbourhood (B) in local metres, plus what the viewer needs to draw them. The easement
    is the research's returned land when `research` holds it, else the off-ramp's footprint from the planimetrics
    and the retaining walls in streets.json. `rough`: no easement, only the neighbourhood (whose box the grids and the
    planimetrics are fetched over, before the easement can be drawn from them)."""
    xy: XYFn = lambda lon, lat: local_xy(lat, lon, origin)
    ramp_xy = [[xy(lon, lat) for lat, lon in pts] for pts in ramp.values()]
    # Eric (2026-10-24): the editable area is wider than the pavement: the wedge between the parkway, Riverside
    # Drive, W 125th St and the pollinator meadow ("editable" features); the returned pavement is the fallback.
    returned = (easement_from_research(research, origin, "editable") or easement_from_research(research, origin)) if research else None
    if rough:
        easement, kind, easement_source = [], "ramp-footprint", "not drawn (rough pass)"
    elif returned:
        easement, kind, easement_source = returned, "editable", f"{research.name if research else ''} (the editable wedge, else the returned pavement)"
    else:
        walls = [w["pts"] for w in (streets or {}).get("ways", []) if w["kind"] == "retaining_wall"]
        off = [xy(lon, lat) for lat, lon in ramp[OFF_RAMP]]
        easement = ramp_footprint(off, planimetrics, walls, margin_m)
        kind, easement_source = "ramp-footprint", (f"NYC Planimetrics roadbed under OSM way {OFF_RAMP} with the medians and OSM retaining walls "
                                                   f"that touch it, grown {margin_m:g} m, cut at the parkway mainline and Riverside Drive")
    mn0902 = next(n for n in pieces["ntas"] if n["code"] == "MN0902")
    frame = street_frame(xy, np.array([xy(*c) for poly in mn0902["polygons"] for ring in poly for c in ring]))
    R = raster_over(pieces, xy, frame, cell_m)
    X, Y = R.centres()
    V = frame.n[0] * X + frame.n[1] * Y
    band = (V >= frame.v_south) & (V <= frame.v_north)
    masks = piece_masks_of(R, X, Y, band, pieces, easement, easement_source, xy, frame)
    union, pieces_out = union_of(masks, band)
    hood = outlines(R, union, 10_000)
    allpts = np.array([p for ring in hood for p in ring])
    (w, s), (e, nn) = allpts.min(axis=0), allpts.max(axis=0)
    to_ll = lambda x, y: [round(float(origin[1] + x / (M_PER_DEG_LAT * math.cos(math.radians(origin[0])))), 7), round(float(origin[0] + y / M_PER_DEG_LAT), 7)]
    sw, ne = to_ll(w, s), to_ll(e, nn)
    edge = lambda name, p: {"name": name, "through": [round(float(v), 1) for v in p], "direction": [round(float(v), 5) for v in frame.d]}
    region = {
        "origin": {"lat": origin[0], "lon": origin[1]},
        "cellM": cell_m,
        "easement": {"kind": kind, "source": easement_source, "marginM": margin_m, "osmWays": list(ramp),
                     "ramp": [[[round(x, 2), round(y, 2)] for x, y in line] for line in ramp_xy],
                     "outlines": easement, "outline": max(easement, key=lambda r: abs(signed_area(np.array(r)))) if easement else [],
                     "areaM2": round(even_odd_area(easement), 1)},
        "neighbourhood": {
            "outlines": hood,
            "outlinesLonLat": [[to_ll(x, y) for x, y in ring] for ring in hood],
            "bounds": [round(float(v), 1) for v in (w, s, e, nn)],
            "bboxLonLat": [sw[0], sw[1], ne[0], ne[1]],
            "areaKm2": round(sum(signed_area(np.array(r)) for r in hood) / 1e6, 3),
            "pieces": pieces_out,
            "southEdge": edge("W 96th St extended to the river", frame.south_point),
            "northEdge": edge("MN0902's north edge extended west to the state line", frame.nw_corner),
        },
        "landmarks": [],
        "sources": {"ntas": "NYC NTA 2020 (Socrata 9nt8-h7nd)", "parks": "NYC Parks Properties (Socrata enfh-gkve)",
                    "stateLine": f"OpenStreetMap relation {STATE_LINE_RELATION}", "landmarks": "OpenStreetMap ways", "ramp": "OpenStreetMap ways"},
    }
    for lm in pieces["landmarks"]:
        c = np.array([xy(*p) for p in lm["ring"]]).mean(axis=0)
        region["landmarks"].append({"name": LANDMARK_WAYS.get(lm["osmWay"], lm["name"]), "osmWay": lm["osmWay"], "x": round(float(c[0]), 1), "y": round(float(c[1]), 1),
                                    "tier": tier_at(region, float(c[0]), float(c[1]))})
    return region
