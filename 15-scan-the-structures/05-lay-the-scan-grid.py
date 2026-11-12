"""Lay the scan grid: the 0.5 m raster in local metres (row 0 the NORTH row) over the scan box,
lat 40.7920 to 40.8260, lon -73.9790 to -73.9450 (the study area's land and a margin; an area's file has its own), and what every
part of the scan shares: the log, polygons in local metres, the median of a raster inside a polygon.
Everything is in the project's local frame (measure_in_local_metres, shared with 10-fetch-the-ground);
heights are absolute NAVD88 metres.
"""
from __future__ import annotations

import math
import time
from dataclasses import dataclass
from pathlib import Path
from typing import TextIO

import numpy as np
from numpy.typing import ArrayLike

from measure_in_local_metres import ORIGIN, Frame
from pick_the_area import current_area

CELL = 0.5
AREA = current_area()
#: the scan box: Exit 12N's, or the area's own (its file's `scanBox`: the board's box and a little more)
BOX = AREA.definition["scanBox"] if AREA else {"south": 40.7920, "north": 40.8260, "west": -73.9790, "east": -73.9450}
USER_AGENT = "exit12n-scan/0.1 (local dev; structures scan)"

_log_file: TextIO | None = None


def open_log(path: Path) -> None:
    """Also append every log line to this file (data/scan.log)."""
    global _log_file
    _log_file = open(path, "a")


def log(*parts: object) -> None:
    line = f"{time.strftime('%H:%M:%S')} " + " ".join(str(p) for p in parts)
    print(line, flush=True)
    if _log_file:
        _log_file.write(line + "\n")
        _log_file.flush()


@dataclass(frozen=True)
class Grid:
    """Square cells in local metres; row 0 is the NORTH row."""
    x0: float
    y1: float
    cell: float
    width: int
    height: int

    @staticmethod
    def over(frame: Frame, box: dict, cell: float = CELL) -> "Grid":
        x0, y0 = frame.from_lonlat(box["west"], box["south"])
        x1, y1 = frame.from_lonlat(box["east"], box["north"])
        return Grid(float(x0), float(y1), cell, int(math.ceil((x1 - x0) / cell)), int(math.ceil((y1 - y0) / cell)))

    @property
    def y0(self) -> float:
        return self.y1 - self.height * self.cell

    @property
    def x1(self) -> float:
        return self.x0 + self.width * self.cell

    def cell_of(self, x: ArrayLike, y: ArrayLike) -> tuple[np.ndarray, np.ndarray]:
        return np.floor((np.asarray(x) - self.x0) / self.cell).astype(np.int64), \
            np.floor((self.y1 - np.asarray(y)) / self.cell).astype(np.int64)

    def centre(self, row: ArrayLike, col: ArrayLike) -> tuple[np.ndarray, np.ndarray]:
        return self.x0 + (np.asarray(col) + 0.5) * self.cell, self.y1 - (np.asarray(row) + 0.5) * self.cell

    def mask(self, rings: list, window: tuple[int, int, int, int] | None = None) -> np.ndarray:
        """Cells whose centre is inside the polygon (first ring outer, the rest holes), over window (r0, c0, r1, c1)."""
        from PIL import Image, ImageDraw
        r0, c0, r1, c1 = window or (0, 0, self.height, self.width)
        img = Image.new("1", (c1 - c0, r1 - r0), 0)
        d = ImageDraw.Draw(img)
        for i, ring in enumerate(rings):
            pts = [((x - self.x0) / self.cell - 0.5 - c0, (self.y1 - y) / self.cell - 0.5 - r0) for x, y in ring]
            if len(pts) >= 3:
                d.polygon(pts, fill=0 if i else 1)
        return np.array(img, dtype=bool)

    def window_of(self, ring: ArrayLike, pad: int = 2) -> tuple[int, int, int, int] | None:
        xs = np.array([p[0] for p in ring])
        ys = np.array([p[1] for p in ring])
        c0, r0 = self.cell_of(xs.min(), ys.max())
        c1, r1 = self.cell_of(xs.max(), ys.min())
        r0, c0 = max(int(r0) - pad, 0), max(int(c0) - pad, 0)
        r1, c1 = min(int(r1) + pad + 1, self.height), min(int(c1) + pad + 1, self.width)
        return (r0, c0, r1, c1) if r1 > r0 and c1 > c0 else None



def rings_of(geom: dict, frame: Frame) -> list[list[np.ndarray]]:
    """GeoJSON (Multi)Polygon -> polygons as lists of local-metre rings (outer first, closing vertex dropped)."""
    polys = geom["coordinates"] if geom["type"] == "MultiPolygon" else [geom["coordinates"]]
    out = []
    for poly in polys:
        rings = []
        for ring in poly:
            a = np.array(ring, float)[:, :2]
            if len(a) > 1 and np.allclose(a[0], a[-1]):
                a = a[:-1]
            x, y = frame.from_lonlat(a[:, 0], a[:, 1])
            rings.append(np.c_[x, y])
        out.append(rings)
    return out


def median_in(g: Grid, arr: np.ndarray, rings: list) -> float:
    w = g.window_of(rings[0])
    if not w:
        return float("nan")
    m = g.mask(rings, w)
    v = arr[w[0]:w[2], w[1]:w[3]][m]
    v = v[np.isfinite(v)]
    return float(np.median(v)) if len(v) else float("nan")


def norm_bin(v: object) -> str | None:
    try:
        return str(int(float(v)))
    except (TypeError, ValueError):
        return None


def r2(ring: ArrayLike) -> list[list[float]]:
    return [[round(float(x), 2), round(float(y), 2)] for x, y in np.asarray(ring)[:, :2]]

