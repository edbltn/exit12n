"""Read the site the renders stand on: the 1 m bare-earth DEM, the orthophoto, the site's features and streets, in the
project's local metres (x east, y north of the origin, through measure_in_local_metres).

Only files git tracks are needed (heights.json with heights.i16.gz, ortho-web.jpg, site.json, streets.json), so a
fresh checkout renders the same sketches a laptop does; the full-resolution heights.f32 and ortho.jpg are used when
the fetch step has left them in the data folder.
"""
from __future__ import annotations

import gzip
import json
import os
from functools import lru_cache
from pathlib import Path

import numpy as np
from measure_in_local_metres import ORIGIN, local_xy, lon_lat_of
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
DATA = Path(os.environ.get("EXIT12N_GROUND_DATA", ROOT / "10-fetch-the-ground" / "data"))
OFF_RAMP_WAY = 5669370      # the Exit 12N off-ramp in OpenStreetMap: Henry Hudson Pkwy northbound -> W 125th St
SEGMENT_M = 200.0           # a road longer than this is voted on in pieces (30-draw-proposals/65-pick-what-is-there.ts)


def xy(lat: float, lon: float) -> tuple[float, float]:
    return local_xy(lat, lon, ORIGIN)


def latlon(x: float, y: float) -> tuple[float, float]:
    lon, lat = lon_lat_of(x, y, ORIGIN)
    return lat, lon


class DEM:
    """Bilinear heights (metres, NAVD88) at local points; north-first rows of 1 m cells over heights.json's bbox."""

    def __init__(self, z: np.ndarray | None = None, meta: dict | None = None):
        self.meta = meta or json.loads((DATA / "heights.json").read_text())
        self.w, self.h = self.meta["width"], self.meta["height"]
        self.west, self.south, self.east, self.north = self.meta["bbox"]
        self.dlat, self.dlon = self.meta["cellLatDeg"], self.meta["cellLonDeg"]
        self.z = self._load() if z is None else z

    def _load(self) -> np.ndarray:
        f32 = DATA / self.meta.get("heightsFile", "heights.f32")
        if f32.exists():
            return np.fromfile(f32, dtype="<f4").reshape(self.h, self.w)
        q = self.meta["int16"]
        raw = np.frombuffer(gzip.decompress((DATA / (q["file"] + ".gz")).read_bytes()), dtype="<i2").reshape(self.h, self.w)
        z = raw.astype(np.float32) * q["scale"] + q["offset"]
        return np.where(raw == q["noData"], np.nan, z).astype(np.float32)

    def at(self, x, y):
        x = np.asarray(x, float)
        y = np.asarray(y, float)
        lon = ORIGIN[1] + x / (111_320.0 * np.cos(np.radians(ORIGIN[0])))
        lat = ORIGIN[0] + y / 111_320.0
        r = (self.north - lat) / self.dlat - 0.5
        c = (lon - self.west) / self.dlon - 0.5
        r0 = np.clip(np.floor(r).astype(int), 0, self.h - 2)
        c0 = np.clip(np.floor(c).astype(int), 0, self.w - 2)
        fr = np.clip(r - r0, 0, 1)
        fc = np.clip(c - c0, 0, 1)
        z = self.z
        return (z[r0, c0] * (1 - fr) * (1 - fc) + z[r0, c0 + 1] * (1 - fr) * fc
                + z[r0 + 1, c0] * fr * (1 - fc) + z[r0 + 1, c0 + 1] * fr * fc)


class FlatDEM:
    """A stand-in DEM for tests: a function of (x, y)."""

    def __init__(self, fn=lambda x, y: np.zeros_like(np.asarray(x, float))):
        self.fn = fn

    def at(self, x, y):
        return self.fn(np.asarray(x, float), np.asarray(y, float))


@lru_cache(maxsize=1)
def ortho() -> tuple[Image.Image, list[float]]:
    meta = json.loads((DATA / "heights.json").read_text())
    full = DATA / meta.get("orthoFile", "ortho.jpg")
    path = full if full.exists() else DATA / meta.get("orthoWebFile", "ortho-web.jpg")
    return Image.open(path).convert("RGB"), meta["bbox"]


@lru_cache(maxsize=1)
def site() -> dict:
    return json.loads((DATA / "site.json").read_text())


@lru_cache(maxsize=1)
def streets() -> dict:
    return json.loads((DATA / "streets.json").read_text())


def way(way_id: int) -> np.ndarray:
    for w in streets()["ways"]:
        if w["id"] == way_id:
            return np.asarray(w["pts"], float)
    raise KeyError(way_id)


def way_piece(pts: np.ndarray, k: int, segment_m: float = SEGMENT_M) -> np.ndarray:
    """Piece k of a way cut in equal lengths no longer than segment_m, as the app cuts a road for votes."""
    seg = np.hypot(*np.diff(pts, axis=0).T)
    s = np.r_[0, np.cumsum(seg)]
    n = max(1, int(np.ceil(s[-1] / segment_m)))
    a, b = s[-1] * k / n, s[-1] * (k + 1) / n
    inner = [(np.interp(t, s, pts[:, 0]), np.interp(t, s, pts[:, 1])) for t in s if a < t < b]
    ends = [(np.interp(t, s, pts[:, 0]), np.interp(t, s, pts[:, 1])) for t in (a, b)]
    return np.array([ends[0], *inner, ends[1]])


def feature(name: str) -> dict:
    for f in site()["features"]:
        if f.get("name") == name and "ring" in f:
            return f
    raise KeyError(name)


def existing_meadow() -> list[list[float]]:
    """The fenced Pollinator Meadow east of the ramp, which every render keeps (Eric, 2026-11-06)."""
    return feature("Pollinator Meadow")["ring"]


def features_near(kind: str, x: float, y: float, radius: float, named: bool | None = None) -> list[dict]:
    out = []
    for f in site()["features"]:
        if f.get("kind") != kind or "ring" not in f:
            continue
        if named is not None and bool(f.get("name")) != named:
            continue
        m = np.asarray(f["ring"], float).mean(0)
        if np.hypot(m[0] - x, m[1] - y) < radius:
            out.append(f)
    return out


def planimetrics() -> list[dict] | None:
    """The city's roadbed, sidewalk and median polygons, when the fetch step has left them here (they are not tracked)."""
    p = DATA / "planimetrics.json"
    return json.loads(p.read_text())["polygons"] if p.exists() else None


def along(line: np.ndarray, pts: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """For each point, the distance along the polyline of its nearest point there, and its distance to the line."""
    a, b = line[:-1], line[1:]
    ab = b - a
    L = np.hypot(*ab.T)
    s0 = np.r_[0, np.cumsum(L)][:-1]
    rel = pts[:, None, :] - a[None]
    t = np.clip((rel * ab[None]).sum(-1) / np.maximum(L ** 2, 1e-12)[None], 0, 1)
    near = a[None] + t[..., None] * ab[None]
    dist = np.hypot(*(pts[:, None, :] - near).transpose(2, 0, 1))
    i = np.argmin(dist, 1)
    k = np.arange(len(pts))
    return s0[i] + t[k, i] * L[i], dist[k, i]


def ramp_roadbed(way_id: int = OFF_RAMP_WAY) -> np.ndarray | None:
    """The off-ramp's own roadbed ring in the planimetrics: the roadbed ring lying along the ramp's way, or None."""
    pol = planimetrics()
    if pol is None:
        return None
    line = way(way_id)
    best, score = None, 0.0
    for q in pol:
        if q["kind"] != "roadbed":
            continue
        for r in q["rings"]:
            r = np.asarray(r, float)
            if len(r) < 4 or np.min(np.hypot(r[:, 0] - line[:, 0].mean(), r[:, 1] - line[:, 1].mean())) > 600:
                continue
            s, d = along(line, r)
            near = d < 12
            if near.mean() > 0.9 and np.ptp(s[near]) > score:
                best, score = r, float(np.ptp(s[near]))
    return best
