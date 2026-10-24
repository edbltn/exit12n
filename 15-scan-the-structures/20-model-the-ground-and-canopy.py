"""Model the ground and the canopy from the merged rasters: the terrain (class-2 mean, class-9 water where
there is no ground, gaps filled from the nearest measured cell and smoothed) and the canopy height
(high vegetation minus the ground where class-5 returns are dense, not on a roof the tree does not
overtop, and not inside a building footprint widened 1 m). The canopy is also written at 1 m with a
grey preview (darker is taller).
"""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np

from lay_the_scan_grid import Grid
from measure_in_local_metres import Frame

BUILT_MARGIN_CELLS = 2  # footprints are widened 1 m before they mask the canopy


def fill_nearest(a: np.ndarray) -> np.ndarray:
    from scipy.ndimage import distance_transform_edt
    bad = ~np.isfinite(a)
    if not bad.any():
        return a
    idx = distance_transform_edt(bad, return_distances=False, return_indices=True)
    return a[tuple(idx)]


def make_dtm(r: dict) -> np.ndarray:
    """Ground (class 2) mean, water (class 9) where there is no ground, the rest filled from the nearest cell,
    then a light smoothing of the filled cells only."""
    from scipy.ndimage import uniform_filter
    dtm = np.where(r["ground_n"] > 0, r["ground"], np.where(np.isfinite(r["water"]), r["water"], np.nan))
    measured = np.isfinite(dtm)
    filled = fill_nearest(dtm.astype(np.float32))
    smooth = uniform_filter(filled, 9)
    return np.where(measured, filled, smooth).astype(np.float32)


def make_chm(r: dict, dtm: np.ndarray, built: np.ndarray | None = None) -> np.ndarray:
    """High vegetation above the ground where class-5 returns are dense enough to be a canopy, not a stray hit:
    at least 3 class-5 returns in the 3x3 cells around (12 per m²), not on a roof the tree does not overtop, and
    not inside a building footprint (the automated class 6 leaves towers, spires and roof gardens as class 5)."""
    from scipy.ndimage import uniform_filter
    dense = uniform_filter(r["veg_n"].astype(np.float32), 3) * 9 >= 3
    chm = r["veg"] - dtm
    on_roof = np.isfinite(r["bld"]) & ~(r["veg"] > r["bld"] + 1.0)
    keep = dense & np.isfinite(chm) & ~on_roof
    if built is not None:
        from scipy.ndimage import binary_dilation
        keep &= ~binary_dilation(built, iterations=BUILT_MARGIN_CELLS)  # facades lean past the outline
    chm = np.where(keep, chm, 0.0)
    return np.clip(chm, 0, 60).astype(np.float32)


def write_grid_meta(path: Path, g: Grid, frame: Frame, arr: np.ndarray, file: str, extra: dict) -> None:
    west, south = frame.to_lonlat(g.x0, g.y0)
    east, north = frame.to_lonlat(g.x1, g.y1)
    h, w = arr.shape
    meta = {"bbox": [float(west), float(south), float(east), float(north)], "width": w, "height": h,
            "cellLatDeg": float((north - south) / h), "cellLonDeg": float((east - west) / w),
            "cellNorthM": g.cell, "cellEastM": g.cell, "localBounds": [g.x0, g.y0, g.x1, g.y1],
            "origin": {"lat": frame.origin[0], "lon": frame.origin[1]}, "rowOrder": "north-first",
            "minHeight": float(np.nanmin(arr)), "maxHeight": float(np.nanmax(arr)), "heightsFile": file}
    meta.update(extra)
    path.write_text(json.dumps(meta, indent=1))


def write_chm(out: Path, chm: np.ndarray, g: Grid, frame: Frame, lidar_url: str) -> None:
    """The canopy at 1 m (max of 2x2), north row first, its metadata and a preview."""
    from PIL import Image
    H2, W2 = g.height // 2, g.width // 2
    chm1 = chm[:H2 * 2, :W2 * 2].reshape(H2, 2, W2, 2).max(axis=(1, 3)).astype("<f4")
    chm1.tofile(out / "chm.f32")
    g1 = Grid(g.x0, g.y1, 1.0, W2, H2)
    write_grid_meta(out / "chm.json", g1, frame, chm1, "chm.f32", {
        "meaning": "canopy height above the ground (class-5 max minus the class-2 DTM), metres; 0 where no canopy",
        "sources": {"lidar": f"NYC 2021 LiDAR, {lidar_url}"}, "previewFile": "chm.png"})
    Image.fromarray((255 - np.clip(chm1 / 35 * 255, 0, 255)).astype(np.uint8)).save(out / "chm.png")
