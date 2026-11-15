"""Measure in local metres: the geometry both pipelines share (10-fetch-the-ground and
15-scan-the-structures import it as `measure_in_local_metres`).

The project's frame is flat: metres east (x) and north (y) of the origin (Exit 12N's 40.81765, -73.961037, or the area's when EXIT12N_AREA is set),
x = (lon - lon0)·111320·cos(lat0), y = (lat - lat0)·111320, the same numbers as the viewer's
20-show-the-ground/10-measure-in-metres.ts. Here are that frame, lat/lon boxes, the state-plane
projection the city's data comes in (EPSG:6539 feet to WGS 84, through pyproj), and the plane
geometry both steps need: point in polygon, distance to polylines and rings, ring area,
simplification and rounding.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Callable, Sequence

import numpy as np
from numpy.typing import ArrayLike

from pick_the_area import current_area, origin_of

M_PER_DEG_LAT = 111_320.0
FEET = 0.3048            # the international foot (NYC footprints' height_roof)
US_FT_M = 1200 / 3937    # the US survey foot, used by EPSG:2263 and by NAVD88 heights in feet
#: the origin of the area the run works on (EXIT12N_AREA, 05-pick-the-area.py): Exit 12N's (40.81765, -73.961037) when none is set
ORIGIN = origin_of(current_area())

LatLon = tuple[float, float]
XY = tuple[float, float]


def local_xy(lat: float, lon: float, origin: LatLon) -> XY:
    """East/north metres from the origin (the same flat-earth frame as 20-show-the-ground)."""
    return ((lon - origin[1]) * M_PER_DEG_LAT * math.cos(math.radians(origin[0])), (lat - origin[0]) * M_PER_DEG_LAT)


def lon_lat_of(x: float, y: float, origin: LatLon) -> tuple[float, float]:
    """The inverse of local_xy: (lon, lat) of a local point."""
    return origin[1] + x / (M_PER_DEG_LAT * math.cos(math.radians(origin[0]))), origin[0] + y / M_PER_DEG_LAT


def ft_to_m(v: float | np.ndarray) -> float | np.ndarray:
    """US survey feet to metres, for a number or an array."""
    return v * US_FT_M if not isinstance(v, (int, float)) else float(v) * 1200 / 3937


# ── lat/lon boxes ───────────────────────────────────────────────────────

@dataclass(frozen=True)
class Box:
    west: float
    south: float
    east: float
    north: float

    @property
    def lon_range(self) -> float:
        return self.east - self.west

    @property
    def lat_range(self) -> float:
        return self.north - self.south

    def expanded(self, metres: float) -> "Box":
        lat_mid = (self.north + self.south) / 2
        dlat = metres / M_PER_DEG_LAT
        dlon = metres / (M_PER_DEG_LAT * math.cos(math.radians(lat_mid)))
        return Box(self.west - dlon, self.south - dlat, self.east + dlon, self.north + dlat)


def box_around(lat: float, lon: float, half_size_m: float) -> Box:
    """A box half_size_m metres each way from (lat, lon), in EPSG:4326 degrees."""
    return Box(lon, lat, lon, lat).expanded(half_size_m)


def box_of(points: Sequence[Sequence[float]]) -> Box:
    """Bounding box of [lat, lon] points."""
    lats = [p[0] for p in points]
    lons = [p[1] for p in points]
    return Box(min(lons), min(lats), max(lons), max(lats))


def grid_size_for(box: Box, cell_m: float = 1.0) -> tuple[int, int]:
    """(width, height) in cells for DEGREE-square cells whose N-S side is cell_m.

    The ArcGIS ImageServer keeps pixels square in the output SR (degrees here),
    so the E-W side comes out cell_m·cos(lat) ≈ 0.76 m at this latitude."""
    cell_deg = cell_m / M_PER_DEG_LAT
    return round(box.lon_range / cell_deg), round(box.lat_range / cell_deg)


# ── the city's state-plane feet ─────────────────────────────────────────

FRAME_CRS = ("EPSG:6539", "EPSG:9057")  # NAD83(2011) / NY Long Island ftUS -> WGS 84 (G2139)


class Frame:
    """State-plane feet (EPSG:2263 numbers, NAD83(2011) as the LiDAR header says, EPSG:6539) <-> WGS84 lon/lat
    <-> local metres about the origin (the flat frame of local_xy).

    The datum step matters: NYC Open Data, OpenStreetMap and the other steps are in WGS84, and NAD83(2011) sits
    about 0.9 m south and 0.1 m east of it here; pyproj's default EPSG:2263 -> EPSG:4326 ignores that."""

    def __init__(self, origin: LatLon = ORIGIN) -> None:
        from pyproj import Transformer
        self.origin = origin
        self.kx = M_PER_DEG_LAT * math.cos(math.radians(origin[0]))
        self._to_ll = Transformer.from_crs(*FRAME_CRS, always_xy=True)
        self._to_ft = Transformer.from_crs(*FRAME_CRS[::-1], always_xy=True)

    def from_lonlat(self, lon: ArrayLike, lat: ArrayLike) -> tuple[np.ndarray, np.ndarray]:
        return (np.asarray(lon) - self.origin[1]) * self.kx, (np.asarray(lat) - self.origin[0]) * M_PER_DEG_LAT

    def to_lonlat(self, x: ArrayLike, y: ArrayLike) -> tuple[np.ndarray, np.ndarray]:
        return np.asarray(x) / self.kx + self.origin[1], np.asarray(y) / M_PER_DEG_LAT + self.origin[0]

    def ft_to_lonlat(self, X: ArrayLike, Y: ArrayLike) -> tuple[np.ndarray, np.ndarray]:
        return self._to_ll.transform(np.asarray(X, float), np.asarray(Y, float))

    def from_2263(self, X: ArrayLike, Y: ArrayLike) -> tuple[np.ndarray, np.ndarray]:
        lon, lat = self.ft_to_lonlat(X, Y)
        return self.from_lonlat(lon, lat)

    def to_2263(self, lon: ArrayLike, lat: ArrayLike) -> tuple[np.ndarray, np.ndarray]:
        return self._to_ft.transform(np.asarray(lon, float), np.asarray(lat, float))

    def tile_fit_2263(self, xmin: float, ymin: float, xmax: float, ymax: float, n: int = 9, tol_m: float = 0.01) -> Callable:
        """A quadratic map fitted to pyproj over one tile (millions of points project in milliseconds)."""
        gx, gy = np.meshgrid(np.linspace(xmin, xmax, n), np.linspace(ymin, ymax, n))
        gx, gy = gx.ravel(), gy.ravel()
        lx, ly = self.from_2263(gx, gy)
        terms = lambda X, Y: np.c_[np.ones_like(X), X, Y, X * X, X * Y, Y * Y]
        A = terms((gx - xmin) / 1000, (gy - ymin) / 1000)
        cx, *_ = np.linalg.lstsq(A, lx, rcond=None)
        cy, *_ = np.linalg.lstsq(A, ly, rcond=None)
        res = max(np.abs(A @ cx - lx).max(), np.abs(A @ cy - ly).max())
        if res > tol_m:
            raise RuntimeError(f"tile fit off by {res:.3f} m over tile {xmin},{ymin}")

        def fit(X: ArrayLike, Y: ArrayLike) -> tuple[np.ndarray, np.ndarray]:
            X = (np.asarray(X, float) - xmin) / 1000
            Y = (np.asarray(Y, float) - ymin) / 1000
            return (cx[0] + X * (cx[1] + cx[3] * X + cx[4] * Y) + Y * (cx[2] + cx[5] * Y),
                    cy[0] + X * (cy[1] + cy[3] * X + cy[4] * Y) + Y * (cy[2] + cy[5] * Y))
        return fit


# ── plane geometry ──────────────────────────────────────────────────────

def point_in_polygons(p: XY, polygons: list) -> bool:
    """Even-odd test of one point against rings ([[x, y], ...]); a list of rings or of lists of rings."""
    x, y = p
    inside = False
    rings = [r for poly in polygons for r in (poly if np.ndim(poly[0][0]) else [poly])] if polygons else []
    for ring in rings:
        a = np.asarray(ring, dtype=float)
        b = np.roll(a, -1, axis=0)
        cross = (a[:, 1] > y) != (b[:, 1] > y)
        with np.errstate(divide="ignore", invalid="ignore"):
            xs = a[:, 0] + (y - a[:, 1]) * (b[:, 0] - a[:, 0]) / (b[:, 1] - a[:, 1])
        inside ^= bool(np.count_nonzero(cross & (x < xs)) % 2)
    return inside


def point_in_ring(px: np.ndarray, py: np.ndarray, ring: ArrayLike) -> np.ndarray:
    """Even-odd test of many points against one ring (vectorised over the points)."""
    r = np.asarray(ring, float)
    x, y = r[:, 0], r[:, 1]
    x2, y2 = np.roll(x, -1), np.roll(y, -1)
    inside = np.zeros(len(px), bool)
    for a, b, c, d in zip(x, y, x2, y2):
        cross = ((b > py) != (d > py)) & (px < (c - a) * (py - b) / np.where(d == b, 1e-12, d - b) + a)
        inside ^= cross
    return inside


def distance_to_lines(x: np.ndarray, y: np.ndarray, lines: Sequence[Sequence[XY]]) -> np.ndarray:
    """Plan distance from points to the nearest segment of any polyline (same rule as 25-mark-the-region.ts)."""
    best = np.full(np.shape(x), np.inf)
    for line in lines:
        for (ax, ay), (bx, by) in zip(line[:-1], line[1:]):
            dx, dy = bx - ax, by - ay
            l2 = dx * dx + dy * dy
            t = np.clip(((x - ax) * dx + (y - ay) * dy) / l2, 0, 1) if l2 else 0.0
            best = np.minimum(best, np.hypot(x - (ax + t * dx), y - (ay + t * dy)))
    return best


def distance_to_segments(px: ArrayLike, py: ArrayLike, pts: Sequence[XY]) -> np.ndarray:
    """Distance from points to one polyline (list of (x, y)), as an array even for one point."""
    px, py = np.atleast_1d(np.asarray(px, float)), np.atleast_1d(np.asarray(py, float))
    best = np.full(px.shape, np.inf)
    for (ax, ay), (bx, by) in zip(pts[:-1], pts[1:]):
        dx, dy = bx - ax, by - ay
        t = np.clip(((px - ax) * dx + (py - ay) * dy) / max(dx * dx + dy * dy, 1e-12), 0, 1)
        best = np.minimum(best, np.hypot(px - ax - t * dx, py - ay - t * dy))
    return best


def distance_to_ring(px: ArrayLike, py: ArrayLike, ring: ArrayLike) -> np.ndarray:
    """0 inside the ring, else the distance to its edge."""
    r = [tuple(p) for p in np.asarray(ring, float)]
    d = distance_to_segments(px, py, r + [r[0]])
    return np.where(point_in_ring(np.atleast_1d(px), np.atleast_1d(py), ring), 0.0, d)


def signed_area(ring: np.ndarray) -> float:
    """Shoelace area, positive counter-clockwise (x east, y north)."""
    x, y = ring[:, 0], ring[:, 1]
    return 0.5 * float(np.dot(x, np.roll(y, -1)) - np.dot(np.roll(x, -1), y))


def simplify_ring(ring: np.ndarray, tol: float) -> np.ndarray:
    """Douglas-Peucker on a closed ring (no repeated end point)."""
    n = len(ring)
    if n <= 4:
        return ring
    far = int(np.argmax(np.hypot(*(ring - ring[0]).T)))
    keep = np.zeros(n, dtype=bool)
    keep[[0, far]] = True
    stack = [(0, far), (far, n)]
    while stack:
        a, b = stack.pop()
        if b - a < 2:
            continue
        pa, pb = ring[a], ring[b % n]
        seg = ring[a + 1:b]
        d = pb - pa
        L = math.hypot(*d)
        dist = np.abs(d[0] * (seg[:, 1] - pa[1]) - d[1] * (seg[:, 0] - pa[0])) / L if L else np.hypot(*(seg - pa).T)
        i = int(np.argmax(dist))
        if dist[i] > tol:
            keep[a + 1 + i] = True
            stack += [(a, a + 1 + i), (a + 1 + i, b)]
    return ring[keep]


def round_ring(ring: np.ndarray, passes: int = 2, max_cut: float = math.inf) -> np.ndarray:
    """Chaikin's corner cutting on a closed ring (no repeated end point), every corner the closing one included: each
    pass replaces each corner v by two points on its edges, the same distance t from v on both, t a quarter of the
    shorter edge (Chaikin's 1/4 and 3/4 points where the edges are equal) but never more than max_cut, so a long
    straight edge keeps its line and a corner's meaning, and each turn splits into two halves. The ring doubles each
    pass and stays inside the hull of the old one; a square loses 1/8 of its area to the first pass."""
    r = np.asarray(ring, float)
    for _ in range(passes):
        to_prev, to_next = np.roll(r, 1, axis=0) - r, np.roll(r, -1, axis=0) - r
        lp, ln = np.hypot(*to_prev.T), np.hypot(*to_next.T)
        t = np.minimum(np.minimum(lp, ln) / 4, max_cut)
        safe = lambda L: np.where(L > 0, L, 1.0)
        a, b = r + to_prev * (t / safe(lp))[:, None], r + to_next * (t / safe(ln))[:, None]
        r = np.roll(np.stack([a, b], axis=1).reshape(-1, 2), -1, axis=0)   # start on the first edge, like the ring
    return r
