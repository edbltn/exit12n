"""Aim a Street View camera: a pinhole at a Google car pano, eye 2.5 m above the DEM, heading h clockwise from north,
tilt t (90 = level), and the vertical field of view y, as a Google Maps pano link spells them (…,3a,{y}y,{h}h,{t}t).

The link's y is the vertical field of view (calibrated 2026-11-06 by turning the view 10° and matching a far object's
shift: at 90y in an 839 px high frame f = 419.5 px = (839 / 2) / tan(45°), and the 1456 px width spans 120°). Points
project as u = W/2 + f·x/z, v = H/2 − f·y/z in camera axes (right, up, forward). Frames are centre-cropped to 3:2
(1258 × 839) to match GPT Image's 1536 × 1024, which changes W, never f.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
from read_the_site import DEM, latlon, xy

PANOS = json.loads((Path(__file__).with_name("panos.json")).read_text())
EYE_M = 2.5
FRAME = (1456, 839)        # the Street View viewport the frames were captured in
CROP_W = 1258              # 3:2 at 839 px high


class Cam:
    def __init__(self, x: float, y: float, heading: float, vfov: float = 90, tilt: float = 90, W: int = FRAME[0], H: int = FRAME[1],
                 eye: float = EYE_M, dem=None, z: float | None = None, pano: str | None = None):
        self.dem = dem if dem is not None else DEM()
        self.x, self.y = float(x), float(y)
        self.z = (float(self.dem.at(x, y)) if z is None else z) + eye
        self.W, self.H = W, H
        self.f = (H / 2) / math.tan(math.radians(vfov / 2))
        self.heading, self.vfov, self.tilt, self.pano = heading, vfov, tilt, pano
        h, p = math.radians(heading), math.radians(tilt - 90)
        fwd = np.array([math.sin(h) * math.cos(p), math.cos(h) * math.cos(p), math.sin(p)])
        right = np.array([math.cos(h), -math.sin(h), 0.0])
        up = np.cross(right, fwd)
        self.R = np.stack([right, up, fwd])

    @classmethod
    def at_pano(cls, pano: str, heading: float, vfov: float = 90, tilt: float = 90, dem=None, crop: bool = True) -> "Cam":
        p = PANOS[pano]
        x, y = xy(p["lat"], p["lon"])
        # the pose fit's correction of the car's GPS fix (35-check-the-camera.py), when there is one
        c = cls(x + p.get("dx", 0.0), y + p.get("dy", 0.0), heading, vfov, tilt, eye=p.get("eye", EYE_M), dem=dem, pano=pano)
        if crop:
            c.W = CROP_W
        return c

    @property
    def origin(self) -> np.ndarray:
        return np.array([self.x, self.y, self.z])

    @property
    def hfov(self) -> float:
        return math.degrees(2 * math.atan(self.W / 2 / self.f))

    def to_cam(self, pts) -> np.ndarray:
        """Local metres (N, 3) to camera axes (right, up, forward)."""
        return (np.asarray(pts, float) - self.origin) @ self.R.T

    def project(self, pts) -> tuple[np.ndarray, np.ndarray]:
        """(N, 3) local metres -> (N, 2) pixels and (N,) depth along the view axis (≤ 0 behind the camera)."""
        c = self.to_cam(pts)
        d = c[:, 2]
        with np.errstate(divide="ignore", invalid="ignore"):
            return np.stack([self.W / 2 + self.f * c[:, 0] / d, self.H / 2 - self.f * c[:, 1] / d], 1), d

    def rays(self, W: int | None = None, H: int | None = None) -> np.ndarray:
        """Unit world directions through pixel centres of a W×H image of this view: (H, W, 3)."""
        W, H = W or self.W, H or self.H
        s = W / self.W
        u = (np.arange(W) + 0.5) / s
        v = (np.arange(H) + 0.5) / s
        uu, vv = np.meshgrid(u, v)
        d = np.stack([(uu - self.W / 2) / self.f, -(vv - self.H / 2) / self.f, np.ones_like(uu)], -1) @ self.R
        return d / np.linalg.norm(d, axis=-1, keepdims=True)

    def ground(self, pts, lift: float = 0.0) -> np.ndarray:
        pts = np.asarray(pts, float)[:, :2]
        return np.column_stack([pts, self.dem.at(pts[:, 0], pts[:, 1]) + lift])

    def url(self) -> str:
        la, lo = latlon(self.x, self.y)
        return "https://www.google.com/maps/@%.7f,%.7f,3a,%gy,%gh,%gt/data=!3m4!1e1!3m2!1s%s!2e0" % (la, lo, self.vfov, self.heading, self.tilt, self.pano)


def densify(ring, step: float = 1.0, closed: bool = True) -> np.ndarray:
    ring = [tuple(p[:2]) for p in np.asarray(ring, float)]
    if closed:
        ring = ring + [ring[0]]
    out = []
    for a, b in zip(ring[:-1], ring[1:]):
        n = max(1, int(math.hypot(b[0] - a[0], b[1] - a[1]) / step))
        for t in np.linspace(0, 1, n, endpoint=False):
            out.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
    out.append(ring[-1])
    return np.array(out)


def clip_line(cam: Cam, pts3, near: float = 1.0) -> list[list[tuple[float, float]]]:
    """Project a 3-D polyline, cut where it passes behind the near plane (cut exactly at the plane, not at a vertex)."""
    c = cam.to_cam(pts3)
    segs, cur = [], []
    to_px = lambda p: (cam.W / 2 + cam.f * p[0] / p[2], cam.H / 2 - cam.f * p[1] / p[2])
    for i in range(len(c)):
        a = c[i]
        if a[2] > near:
            if not cur and i > 0 and c[i - 1][2] <= near:
                b = c[i - 1]
                cur.append(to_px(b + (a - b) * (near - b[2]) / (a[2] - b[2])))
            cur.append(to_px(a))
        elif cur:
            b = c[i - 1]
            cur.append(to_px(b + (a - b) * (near - b[2]) / (a[2] - b[2])))
            segs.append(cur)
            cur = []
    if len(cur) > 1:
        segs.append(cur)
    return [s for s in segs if len(s) > 1]
