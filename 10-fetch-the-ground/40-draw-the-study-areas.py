"""Draw the three study areas. The easement (tier 0) is the Exit 12N ramps buffered (default
100 m). The neighbourhood (tier 1) is one polygon, the union of Riverside Park north of W 96th St,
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

from clean_the_bare_earth import minmax_filter
from measure_in_local_metres import M_PER_DEG_LAT, distance_to_lines, local_xy, point_in_polygons, signed_area, simplify_ring
from read_the_sources import FENCE_NTAS, LANDMARK_WAYS, NEIGHBOURHOOD_NTAS, STATE_LINE_RELATION, W96_EAST, W96_WEST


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
    e = region["easement"]
    if float(distance_to_lines(np.array(x), np.array(y), e["ramp"])) <= e["bufferM"]:
        return 0
    return 1 if point_in_polygons((x, y), region["neighbourhood"]["outlines"]) else 2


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


def outlines(R: Raster, mask: np.ndarray, min_area_m2: float) -> list[list[list[float]]]:
    """A mask's outlines in local metres, simplified; an island inside a hole of a kept outline belongs to it."""
    to_local = lambda ring: np.column_stack([R.x0 + ring[:, 0] * R.cell, R.y0 + ring[:, 1] * R.cell])
    outers = [to_local(r) for r in trace_outlines(mask) if signed_area(r) * R.cell ** 2 >= min_area_m2]
    outers.sort(key=signed_area, reverse=True)
    kept: list[np.ndarray] = []
    for ring in outers:
        if not any(point_in_polygons(tuple(ring[0]), [k.tolist()]) for k in kept):
            kept.append(ring)
    return [[[round(float(x), 1), round(float(y), 1)] for x, y in simplify_ring(r, 1.5 * R.cell)] for r in kept]


def piece_masks_of(R: Raster, X: np.ndarray, Y: np.ndarray, band: np.ndarray, pieces: dict, ramp: dict, ramp_xy: list, buffer_m: float,
                   xy: XYFn, frame: StreetFrame) -> tuple[dict[str, tuple[str, np.ndarray]], np.ndarray]:
    """Every piece of the neighbourhood as a mask with its source, and the distance to the ramps."""
    rings_of = lambda polys: [[[xy(*c) for c in ring] for ring in poly] for poly in polys]
    ntas = {n["code"]: n for n in pieces["ntas"]}
    parks = {p["id"]: p for p in pieces["parks"]}
    state = [[xy(*c) for c in w["line"]] for w in pieces["stateLine"]]
    fence = np.zeros_like(band)
    for code in FENCE_NTAS:
        fence |= R.fill(rings_of(ntas[code]["polygons"]))
    river, first = waterfront(R, X, Y, band, state, fence)
    park = park_span(R, R.fill(rings_of(parks["M071"]["polygons"])) & band, band, first)
    dist_ramp = distance_to_lines(X, Y, ramp_xy)
    masks: dict[str, tuple[str, np.ndarray]] = {
        "Riverside Park north of W 96th St": ("NYC Parks Properties enfh-gkve, M071", park),
        "Morningside Heights": ("NTA 2020 9nt8-h7nd, MN0901", R.fill(rings_of(ntas["MN0901"]["polygons"]))),
        "Manhattanville-West Harlem": ("NTA 2020 9nt8-h7nd, MN0902", R.fill(rings_of(ntas["MN0902"]["polygons"]))),
        "The Hudson to the state line, with the waterfront west of the NTAs": (f"OSM relation {STATE_LINE_RELATION}", river),
        "The Exit 12N easement": (f"OSM ways {', '.join(map(str, ramp))} buffered {buffer_m:g} m", dist_ramp <= buffer_m),
    }
    for pid in ("M376", "M087"):
        if pid in parks:
            masks[f"{parks[pid]['name']} ({pid})"] = (f"NYC Parks Properties enfh-gkve, {pid}", R.fill(rings_of(parks[pid]["polygons"])) & band)
    for lm in pieces["landmarks"]:
        name = LANDMARK_WAYS.get(lm["osmWay"], lm["name"])
        masks[f"{name} (OSM way {lm['osmWay']})"] = (f"OSM way {lm['osmWay']}", R.fill([[[xy(*c) for c in lm["ring"]]]]) & band)
    return masks, dist_ramp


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


def build_study_area(ramp: dict[int, list[list[float]]], pieces: dict, origin: tuple[float, float], buffer_m: float,
                     cell_m: float = 2.0) -> dict:
    """The easement (A) and the neighbourhood (B) in local metres, plus what the viewer needs to draw them."""
    xy: XYFn = lambda lon, lat: local_xy(lat, lon, origin)
    ramp_xy = [[xy(lon, lat) for lat, lon in pts] for pts in ramp.values()]
    mn0902 = next(n for n in pieces["ntas"] if n["code"] == "MN0902")
    frame = street_frame(xy, np.array([xy(*c) for poly in mn0902["polygons"] for ring in poly for c in ring]))
    R = raster_over(pieces, xy, frame, cell_m)
    X, Y = R.centres()
    V = frame.n[0] * X + frame.n[1] * Y
    band = (V >= frame.v_south) & (V <= frame.v_north)
    masks, dist_ramp = piece_masks_of(R, X, Y, band, pieces, ramp, ramp_xy, buffer_m, xy, frame)
    union, pieces_out = union_of(masks, band)
    hood = outlines(R, union, 10_000)
    easement = outlines(R, dist_ramp <= buffer_m, 1_000)
    allpts = np.array([p for ring in hood for p in ring])
    (w, s), (e, nn) = allpts.min(axis=0), allpts.max(axis=0)
    to_ll = lambda x, y: [round(float(origin[1] + x / (M_PER_DEG_LAT * math.cos(math.radians(origin[0])))), 7), round(float(origin[0] + y / M_PER_DEG_LAT), 7)]
    sw, ne = to_ll(w, s), to_ll(e, nn)
    edge = lambda name, p: {"name": name, "through": [round(float(v), 1) for v in p], "direction": [round(float(v), 5) for v in frame.d]}
    region = {
        "origin": {"lat": origin[0], "lon": origin[1]},
        "cellM": cell_m,
        "easement": {"bufferM": buffer_m, "osmWays": list(ramp), "ramp": [[[round(x, 2), round(y, 2)] for x, y in line] for line in ramp_xy],
                     "outline": easement[0] if easement else []},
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
