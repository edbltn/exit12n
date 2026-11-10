"""Shape each item as a solid the sketch can draw: triangles in local metres with a kind per triangle (floor, wall, lid).

Three shapes cover the votes. A pad is an area: draped on the ground (a meadow, a garden, a barbecue clearing) or set
level at one elevation (a court, a stage, a platform: things that must be flat), with walls to its height (a fence,
a canopy) and, when it is a mass, a lid. A level pad on a slope gets the cut or fill face down to the ground, so a
court on the embankment reads as a terrace on a retaining wall rather than a box tilted with the hill. A strip is a
line with a width: a path or boardwalk on the ground, or a deck, stair or ramp with its own heights along it. Floors
are triangulated (earcut) and split until no edge is longer than the step, so a draped floor follows the terrain
between its edges as well as along them.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

import mapbox_earcut as earcut
import numpy as np
from tally_the_votes import resample, smooth

FLOOR, WALL, LID = 0, 1, 2


@dataclass
class Solid:
    label: str
    color: tuple[int, int, int]
    tris: np.ndarray                         # (N, 3, 3) local metres
    kinds: np.ndarray                        # (N,) FLOOR | WALL | LID
    outline: np.ndarray                      # (M, 2) plan outline, for maps and labels
    anchor: np.ndarray | None = None         # where its label points, in local metres (x, y, z)
    notes: dict = field(default_factory=dict)
    see_through: bool = True                 # walls are a fence or guard (seen through) unless the solid is a mass

    def __add__(self, other: "Solid") -> "Solid":
        return Solid(self.label, self.color, np.concatenate([self.tris, other.tris]), np.concatenate([self.kinds, other.kinds]),
                     np.concatenate([self.outline, other.outline]), self.anchor, {**self.notes, "parts": [self.notes, other.notes]},
                     self.see_through and other.see_through)


def _split(tris2: np.ndarray, step: float) -> np.ndarray:
    """Split 2-D triangles at the midpoint of their longest edge until every edge is at most step long."""
    out, todo = [], list(tris2)
    while todo:
        t = todo.pop()
        e = [np.hypot(*(t[(i + 1) % 3] - t[i])) for i in range(3)]
        i = int(np.argmax(e))
        if e[i] <= step:
            out.append(t)
            continue
        a, b, c = t[i], t[(i + 1) % 3], t[(i + 2) % 3]
        m = (a + b) / 2
        todo += [np.array([a, m, c]), np.array([m, b, c])]
    return np.array(out) if out else np.zeros((0, 3, 2))


def triangulate(ring, step: float = 2.0) -> np.ndarray:
    ring = np.asarray(ring, float)[:, :2]
    if np.allclose(ring[0], ring[-1]):
        ring = ring[:-1]
    idx = earcut.triangulate_float64(ring, np.array([len(ring)], dtype=np.uint32))
    return _split(ring[np.asarray(idx).reshape(-1, 3)], step)


def ring_points(ring, step: float = 1.0) -> np.ndarray:
    """The ring's outline at even spacing, closed."""
    ring = np.asarray(ring, float)[:, :2]
    return resample(np.vstack([ring, ring[:1]]), step)


def _walls(xy: np.ndarray, z0: np.ndarray, z1: np.ndarray) -> np.ndarray:
    """Vertical quads along a polyline xy from heights z0 to z1 (per point), as triangles."""
    a0 = np.column_stack([xy[:-1], z0[:-1]]); b0 = np.column_stack([xy[1:], z0[1:]])
    a1 = np.column_stack([xy[:-1], z1[:-1]]); b1 = np.column_stack([xy[1:], z1[1:]])
    return np.concatenate([np.stack([a0, b0, b1], 1), np.stack([a0, b1, a1], 1)])


def pad(ring, dem, label: str, color, height: float = 0.0, level: float | str | None = None, lift: float = 0.05,
        lid: bool = False, step: float = 2.0) -> Solid:
    """An area: draped (level=None) or flat at an elevation ('median', 'max', 'min' of the ground under it, or metres)."""
    ring = np.asarray(ring, float)[:, :2]
    t2 = triangulate(ring, step)
    edge = ring_points(ring, 1.0)
    g_edge = dem.at(edge[:, 0], edge[:, 1])
    if level is None:
        zf = dem.at(t2[..., 0], t2[..., 1]) + lift
        floor = np.concatenate([t2, zf[..., None]], -1)
        z_floor_edge = g_edge + lift
        z0 = z_floor_edge
        level_z = None
    else:
        inside = t2.reshape(-1, 2)
        g = np.concatenate([dem.at(inside[:, 0], inside[:, 1]), g_edge])
        level_z = float({"median": np.median, "max": np.max, "min": np.min}[level](g)) if isinstance(level, str) else float(level)
        floor = np.concatenate([t2, np.full(t2.shape[:2] + (1,), level_z + lift)], -1)
        z_floor_edge = np.full(len(edge), level_z + lift)
        z0 = np.minimum(g_edge, z_floor_edge)                     # fill face down to lower ground (cut face shows as ground)
    z1 = z_floor_edge + height
    tris = [floor]
    kinds = [np.full(len(floor), FLOOR)]
    if height > 0 or level is not None:
        w = _walls(edge, z0, np.maximum(z1, z_floor_edge))
        w = w[np.ptp(w[..., 2], axis=1) > 0.02]
        tris.append(w)
        kinds.append(np.full(len(w), WALL))
    if lid and height > 0:
        top = floor.copy()
        top[..., 2] += height
        tris.append(top)
        kinds.append(np.full(len(top), LID))
    c = ring.mean(0)
    anchor = np.array([c[0], c[1], (level_z if level_z is not None else float(dem.at(c[0], c[1]))) + max(height, 0.5)])
    return Solid(label, color, np.concatenate(tris), np.concatenate(kinds), ring, anchor, {"level": level_z, "height": height},
                 see_through=not lid)


def strip(line, dem, label: str, color, width: float, height: float = 0.0, lift: float = 0.05, z=None, step: float = 1.0,
          win: int = 9) -> Solid:
    """A line with a width: draped on the ground plus lift, or at given absolute heights z (one per point, or a function
    of the distance along it); walls to height along both edges, and end caps."""
    c = smooth(resample(line, step), win)
    seg = np.hypot(*np.diff(c, axis=0).T)
    s = np.r_[0, np.cumsum(seg)]
    d = np.gradient(c, axis=0) if len(c) > 1 else np.array([[1.0, 0.0]])
    norm = np.linalg.norm(d, axis=1, keepdims=True)
    d = np.where(norm > 1e-9, d / np.maximum(norm, 1e-9), np.array([[1.0, 0.0]]))
    n = np.column_stack([-d[:, 1], d[:, 0]]) * width / 2
    left, right = c + n, c - n
    if z is None:
        zl = dem.at(left[:, 0], left[:, 1]) + lift
        zr = dem.at(right[:, 0], right[:, 1]) + lift
    else:
        zc = np.asarray(z(s) if callable(z) else np.interp(s, np.linspace(0, s[-1], len(z)), z), float)
        zl = zr = zc
    L = np.column_stack([left, zl]); R = np.column_stack([right, zr])
    floor = np.concatenate([np.stack([L[:-1], R[:-1], R[1:]], 1), np.stack([L[:-1], R[1:], L[1:]], 1)])
    tris, kinds = [floor], [np.full(len(floor), FLOOR)]
    if height > 0:
        for side, zs in ((left, zl), (right, zr)):
            w = _walls(side, zs, zs + height)
            tris.append(w); kinds.append(np.full(len(w), WALL))
        for i in (0, -1):
            cap = _walls(np.array([left[i], right[i]]), np.array([zl[i], zr[i]]), np.array([zl[i], zr[i]]) + height)
            tris.append(cap); kinds.append(np.full(len(cap), WALL))
    outline = np.vstack([left, right[::-1]])
    mid = len(c) // 2
    anchor = np.array([c[mid, 0], c[mid, 1], (zl[mid] + zr[mid]) / 2 + max(height, 0.3)])
    return Solid(label, color, np.concatenate(tris), np.concatenate(kinds), outline, anchor,
                 {"length": float(s[-1]), "width": width, "centre": c, "z": (zl + zr) / 2})


def stair_or_ramp(top_xy, toward_xy, dem, label: str, color, z_top: float, width: float = 2.4, kind: str = "stair") -> Solid:
    """A stair (rise/run 7/11 in, about 1:1.6) or an ADA ramp (1:12, a 1.5 m landing every 0.76 m of rise, NYC and
    ADA 2010 §405) from a deck at z_top down toward a point, ending where it meets the ground."""
    top = np.asarray(top_xy, float)
    d = np.asarray(toward_xy, float) - top
    d /= np.linalg.norm(d)
    grade = 11 / 7 if kind == "stair" else 12.0
    s = np.arange(0, 400, 0.5)
    pts = top + s[:, None] * d
    g = dem.at(pts[:, 0], pts[:, 1])
    run = s.copy()
    if kind == "ramp":                                    # landings: flat 1.5 m after every 9.1 m of slope
        flights = np.floor(s / (9.1 + 1.5))
        run = np.minimum(s - flights * (9.1 + 1.5), 9.1) + flights * 9.1
    zc = z_top - run / grade
    hit = np.argmax(zc <= g + 0.05) if np.any(zc <= g + 0.05) else len(s) - 1
    line = pts[: hit + 1]
    zs = np.maximum(zc[: hit + 1], g[: hit + 1])
    sol = strip(line, dem, label, color, width, height=1.07, z=zs, step=0.5, win=1)   # 42 in guards
    sol.notes.update({"kind": kind, "rise": float(z_top - zs[-1]), "run": float(s[hit])})
    return sol


def deck(a_xy, b_xy, dem, label: str, color, z_deck: float, width: float = 4.0) -> Solid:
    """A level bridge deck from a to b at z_deck, with 1.07 m guards (a pedestrian bridge's floor and rails)."""
    line = np.array([a_xy, b_xy], float)
    return strip(line, dem, label, color, width, height=1.07, z=np.array([z_deck, z_deck]), step=0.5, win=1)


def roadbed_removed(dem, way_pts: np.ndarray, pieces: list[int], ring: np.ndarray | None = None, segment_m: float = 200.0,
                    label: str = "roadbed removed", width: float = 8.0) -> Solid:
    """The voted-away pieces of a road: its roadbed ring (or a strip of width along its way) kept where the nearest point
    of the way falls in a closed piece, draped 3 cm above the ground."""
    from read_the_site import along
    seg = np.hypot(*np.diff(way_pts, axis=0).T)
    total = float(seg.sum())
    n = max(1, int(np.ceil(total / segment_m)))
    if ring is None:
        ring = np.vstack([strip(way_pts, dem, "", (0, 0, 0), width).outline])
    t2 = triangulate(ring, 4.0)
    s, _ = along(way_pts, t2.mean(1))
    piece = np.minimum((s / total * n).astype(int), n - 1)
    t2 = t2[np.isin(piece, pieces)]
    z = dem.at(t2[..., 0], t2[..., 1]) + 0.03
    tris = np.concatenate([t2, z[..., None]], -1)
    keep_pts = t2.reshape(-1, 2)
    return Solid(label, (128, 128, 128), tris, np.full(len(tris), FLOOR), keep_pts, None, {"pieces": pieces, "of": n})
