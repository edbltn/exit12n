"""Clean the bare earth. USGS's 3DEP bare-earth DEM keeps roof and courtyard fragments inside
building footprints and thin rims along their edges, and leaves the Hudson as NoData or near 0 m.
So: the river is set flat at its shore's level and small gaps filled from their neighbours; the
ground under each NYC building footprint is relaxed from the ring around it (the slope between its
sides, since no ground was measured there); then ridges and pits narrower than 7 cells and compact
plateaus more than 3 m above a 31-cell median are removed. Retaining walls are steps, not ridges,
and survive.
"""
from __future__ import annotations

from collections import deque
from typing import Callable

import numpy as np
from numpy.lib.stride_tricks import sliding_window_view

from measure_in_local_metres import Box
from read_the_sources import polygons_of


def fill_water(a: np.ndarray, min_width_cells: int = 9) -> tuple[np.ndarray, float, int]:
    """Make the river flat before the small-gap fill: NoData regions at least
    min_width_cells across (the Hudson, which 3DEP leaves empty or near 0 m) are set to
    one water level, the median of the valid cells on their shore, clamped to ±1 m;
    narrower gaps are filled from their neighbours. Returns (filled, level, water cells)."""
    out = a.astype(np.float32).copy()
    nan = np.isnan(out)
    if not nan.any():
        return out, 0.0, 0
    if nan.all():
        raise ValueError("DEM has no valid cells (wrong bbox or the service returned NoData)")
    k = min_width_cells
    wide = minmax_filter(minmax_filter(nan.astype(np.uint8), k, np.min), k, np.max).astype(bool) & nan
    level = 0.0
    if wide.any():
        shore = minmax_filter(wide.astype(np.uint8), 3, np.max).astype(bool) & ~nan
        level = float(np.clip(np.median(out[shore]) if shore.any() else 0.0, -1.0, 1.0))
        out[wide] = level
    return fill_nodata(out), level, int(wide.sum())


def fill_nodata(a: np.ndarray, max_gap_cells: int = 64) -> np.ndarray:
    """Replace NaN by the mean of valid neighbours (iterative 3×3 dilation; small gaps only).
    Raises when a gap is wider than max_gap_cells, e.g. an all-NoData tile from a bad bbox."""
    out = a.copy()
    if np.isnan(out).all():
        raise ValueError("DEM has no valid cells (wrong bbox or the service returned NoData)")
    for _ in range(max_gap_cells):
        nan = np.isnan(out)
        if not nan.any():
            break
        padded = np.pad(out, 1, mode="edge")
        stack = np.stack([padded[dy:dy + a.shape[0], dx:dx + a.shape[1]] for dy in range(3) for dx in range(3)])
        with np.errstate(all="ignore"):
            mean = np.nanmean(stack, axis=0)
        out[nan] = mean[nan]
    if np.isnan(out).any():
        raise ValueError(f"DEM NoData gap wider than {max_gap_cells} cells; refusing to invent ground")
    return out


def minmax_filter(a: np.ndarray, k: int, fn: Callable[..., np.ndarray]) -> np.ndarray:
    """Separable k×k min or max filter (edge-padded)."""
    r = k // 2
    pad = np.pad(a, r, mode="edge")
    rows = fn(sliding_window_view(pad, k, axis=1), axis=-1)
    out = fn(sliding_window_view(rows, k, axis=0), axis=-1)
    return out[: a.shape[0], : a.shape[1]]


def despike(a: np.ndarray, ridge_k: int = 7, ridge_m: float = 2.0, plateau_k: int = 31, plateau_m: float = 3.0,
            min_side: int = 4) -> tuple[np.ndarray, dict]:
    """Remove what a bare-earth DEM should not contain: thin ridges and pits narrower than
    ridge_k cells (building-edge rims and seams left by interpolating across voids) and
    compact plateaus at least min_side cells wide sitting plateau_m above the surrounding
    plateau_k-cell median (building fragments). A retaining wall is a STEP, not a ridge,
    so a morphological opening keeps it; a wide hilltop is wider than plateau_k, so the
    median follows it. Returns (cleaned, counts)."""
    out = a.astype(np.float32).copy()
    opened = minmax_filter(minmax_filter(out, ridge_k, np.min), ridge_k, np.max)
    ridge = (out - opened) > ridge_m
    out[ridge] = opened[ridge]
    closed = minmax_filter(minmax_filter(out, ridge_k, np.max), ridge_k, np.min)
    pit = (closed - out) > ridge_m
    out[pit] = closed[pit]
    med = _median_filter(out, plateau_k)
    high = (out - med) > plateau_m
    plateau_cells = 0
    labels = _label(high)
    for lab in range(1, labels.max() + 1):
        ys, xs = np.where(labels == lab)
        if (ys.max() - ys.min() + 1) >= min_side and (xs.max() - xs.min() + 1) >= min_side:
            out[ys, xs] = med[ys, xs]
            plateau_cells += len(ys)
    return out, {"ridge": int(ridge.sum()), "pit": int(pit.sum()), "plateau": plateau_cells}


def _median_filter(a: np.ndarray, k: int, max_elements: int = 60_000_000) -> np.ndarray:
    """k×k median (edge-padded), a band of rows at a time so a 4 M-cell grid fits in memory."""
    r = k // 2
    pad = np.pad(a, r, mode="edge")
    out = np.empty_like(a)
    rows = max(1, max_elements // (a.shape[1] * k * k))
    for y0 in range(0, a.shape[0], rows):
        y1 = min(a.shape[0], y0 + rows)
        out[y0:y1] = np.median(sliding_window_view(pad[y0:y1 + 2 * r], (k, k)), axis=(2, 3))
    return out


def _label(mask: np.ndarray) -> np.ndarray:
    """8-connected component labels (small masks; plain BFS)."""
    labels = np.zeros(mask.shape, dtype=np.int32)
    n = 0
    H, W = mask.shape
    for y, x in zip(*np.where(mask)):
        if labels[y, x]:
            continue
        n += 1
        q = deque([(y, x)])
        labels[y, x] = n
        while q:
            cy, cx = q.popleft()
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    ny, nx = cy + dy, cx + dx
                    if 0 <= ny < H and 0 <= nx < W and mask[ny, nx] and not labels[ny, nx]:
                        labels[ny, nx] = n
                        q.append((ny, nx))
    return labels


def footprint_mask(features: list[dict], box: Box, width: int, height: int) -> np.ndarray:
    """Rasterize (Multi)Polygon footprints onto the grid: True inside a building."""
    from PIL import Image, ImageDraw
    img = Image.new("1", (width, height), 0)
    draw = ImageDraw.Draw(img)
    for f in features:
        for poly in polygons_of(f):
            for i, ring in enumerate(poly):
                pts = [((lon - box.west) / box.lon_range * width, (box.north - lat) / box.lat_range * height) for lon, lat in ring]
                if len(pts) >= 3:
                    draw.polygon(pts, fill=0 if i else 1)  # holes (inner rings) are cut back out
    return np.array(img, dtype=bool)


def relax_under(a: np.ndarray, mask: np.ndarray, iterations: int = 400) -> np.ndarray:
    """Replace masked cells by a smooth surface relaxed from the unmasked ring around them
    (Jacobi iterations of the 4-neighbour mean, boundary cells fixed). A bare-earth DEM has
    no measured ground under a building; this is the honest estimate: the slope between
    its sides, with no roof or courtyard fragments."""
    out = a.astype(np.float32).copy()
    if not mask.any():
        return out
    seed = out.copy(); seed[mask] = np.nan
    seed = fill_nodata(seed, max_gap_cells=max(64, int(mask.sum() ** 0.5) + 8))
    out[mask] = seed[mask]
    for _ in range(iterations):
        nb = (np.roll(out, 1, 0) + np.roll(out, -1, 0) + np.roll(out, 1, 1) + np.roll(out, -1, 1)) / 4
        out[mask] = nb[mask]
    return out


def clean_dem(arr: np.ndarray, box: Box, footprints: list[dict] | None = None) -> np.ndarray:
    """The raw DEM made bare earth: the river flat, gaps filled, the ground under `footprints` relaxed
    (when given), despiked. Prints what it changed."""
    arr, level, water = fill_water(arr)
    if water:
        print(f"DEM  {water} NoData cells over the river set flat at {level:.2f} m", flush=True)
    if footprints is not None:
        mask = footprint_mask(footprints, box, arr.shape[1], arr.shape[0])
        arr = relax_under(arr, mask)
        print(f"DEM  {len(footprints)} building footprints, {int(mask.sum())} cells relaxed to the surrounding ground", flush=True)
    arr, counts = despike(arr)
    print(f"DEM  despiked: {counts['ridge']} ridge cells, {counts['pit']} pit cells, {counts['plateau']} plateau cells replaced", flush=True)
    return arr
