"""Find the crowns in the canopy: local maxima of the smoothed canopy within a window that widens with
height (Popescu and Wynne; at least 3 m tall), a watershed from each over canopy taller than 2 m, and
the crowns too narrow to be trees dropped (under 1 m in radius, or under a twelfth of their height:
facade strips and poles the automated class 5 kept). NYC Parks inventory trees within 3 m of a crown
give it a trunk diameter and a species.
"""
from __future__ import annotations

import math

import numpy as np

from lay_the_scan_grid import Grid
from measure_in_local_metres import Frame

TreeRow = list  # [x, y, groundZ, heightM, crownRadiusM, dbhIn | None, species | None]


def window_radius_m(h: np.ndarray | float) -> np.ndarray | float:
    """Half the local-maximum window for a tree of height h: Popescu & Wynne (2004), deciduous,
    width = 3.09632 + 0.00895 h² metres."""
    return (3.09632 + 0.00895 * np.asarray(h, float) ** 2) / 2


def segment_crowns(chm: np.ndarray, cell: float, min_height: float = 3.0, mask_height: float = 2.0,
                   min_radius: float = 1.0, sigma: float = 1.0, max_slenderness: float = 12.0
                   ) -> list[tuple[int, int, float, float]]:
    """Trees in a canopy-height model: (row, col, height, crown radius) of each crown.

    Gaussian-smooth, keep cells that are the highest within a height-dependent circle and at least min_height,
    grow crowns from them by watershed on -CHM over CHM > mask_height, drop crowns under min_radius and crowns
    narrower than height / max_slenderness (facade strips, poles and cranes the automated class 5 kept: in the
    2021 scan real crowns have height/radius around 3, these around 25)."""
    from scipy.ndimage import gaussian_filter, maximum_filter
    from skimage.segmentation import watershed
    s = gaussian_filter(chm.astype(np.float32), sigma)
    cand = (s >= min_height) & (s == maximum_filter(s, size=3))
    rr, cc = np.nonzero(cand)
    order = np.argsort(-s[rr, cc], kind="stable")
    rr, cc = rr[order], cc[order]
    H, W = s.shape
    disks: dict[int, np.ndarray] = {}
    taken = np.zeros_like(cand)
    markers = np.zeros(s.shape, np.int32)
    n = 0
    for r, c in zip(rr.tolist(), cc.tolist()):
        h = float(s[r, c])
        k = max(1, int(round(window_radius_m(h) / cell)))
        if k not in disks:
            yy, xx = np.mgrid[-k:k + 1, -k:k + 1]
            disks[k] = (yy * yy + xx * xx) <= k * k
        d = disks[k]
        ra, rb, ca, cb = max(r - k, 0), min(r + k + 1, H), max(c - k, 0), min(c + k + 1, W)
        sub = d[ra - r + k:rb - r + k, ca - c + k:cb - c + k]
        if s[ra:rb, ca:cb][sub].max() > h or taken[ra:rb, ca:cb][sub].any():
            continue
        n += 1
        markers[r, c] = n
        taken[r, c] = True
    if n == 0:
        return []
    mask = s > mask_height
    labels = watershed(-s, markers, mask=mask)
    area = np.bincount(labels.ravel(), minlength=n + 1) * cell * cell
    out = []
    mr, mc = np.nonzero(markers)
    for r, c in zip(mr.tolist(), mc.tolist()):
        lab = markers[r, c]
        radius = math.sqrt(area[lab] / math.pi)
        height = float(chm[r, c])
        if radius >= min_radius and height <= max_slenderness * radius:
            out.append((r, c, height, radius))
    return out


def join_inventory(cx: np.ndarray, cy: np.ndarray, inventory: list[dict], frame: Frame) -> tuple[list, list, int]:
    """Give each crown the trunk diameter and species of the nearest inventory tree within 3 m (each
    inventory tree once, nearest pairs first). Returns (dbh per crown, species per crown, matches)."""
    from scipy.spatial import cKDTree
    n = len(cx)
    dbh: list[float | None] = [None] * n
    species: list[str | None] = [None] * n
    matched = 0
    pts = [(row["location"]["coordinates"], row) for row in inventory if row.get("location")]
    if pts and n:
        ix, iy = frame.from_lonlat(np.array([q[0][0] for q in pts]), np.array([q[0][1] for q in pts]))
        dist, nearest = cKDTree(np.c_[cx, cy]).query(np.c_[ix, iy], distance_upper_bound=3.0)
        for k in np.argsort(dist):
            if not np.isfinite(dist[k]) or dbh[nearest[k]] is not None or species[nearest[k]] is not None:
                continue
            row = pts[k][1]
            d = row.get("dbh")
            dbh[nearest[k]] = round(float(d), 1) if d not in (None, "") else None
            sp = row.get("genusspecies")
            species[nearest[k]] = sp or None
            matched += 1
    return dbh, species, matched


def tree_rows(chm: np.ndarray, dtm: np.ndarray, g: Grid, frame: Frame, inventory: list[dict]) -> tuple[list[TreeRow], np.ndarray, np.ndarray, int]:
    """The crowns as rows [x, y, groundZ, heightM, crownRadiusM, dbhIn, species], with their grid cells and the matches."""
    crowns = segment_crowns(chm, g.cell)
    rows = np.array([c[0] for c in crowns])
    cols = np.array([c[1] for c in crowns])
    cx, cy = g.centre(rows, cols)
    dbh, species, matched = join_inventory(cx, cy, inventory, frame)
    trees = [[round(float(x), 2), round(float(y), 2), round(float(dtm[rw, cl]), 2), round(h, 2), round(rad, 2),
              dbh[i], species[i]] for i, ((rw, cl, h, rad), x, y) in enumerate(zip(crowns, cx, cy))]
    return trees, rows, cols, matched
