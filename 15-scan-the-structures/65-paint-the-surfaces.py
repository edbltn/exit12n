"""Paint the ground's surfaces: a class per cell for the viewer to texture the ground with near the
camera, instead of the blurry ortho. 0.5 m cells over the inner grid (the easement and its margin) and
1 m cells over the neighbourhood's grid, kept to the easement and the neighbourhood (none beyond).

  asphalt      the planimetrics' roadbed (fetched by step 10 into planimetrics.json)
  concrete     their sidewalks and medians
  grass        OpenStreetMap's lawns, parks, gardens, pitches and meadows (site.json)
  leaf-litter  woods and scrub, and the park floor under the 2021 LiDAR's high vegetation (leaf-off)
  water        the LiDAR's water returns where no ground was measured, OSM's water, and the river the
               fetch step flattened in the DEM (its most common height, within 2 cm)
  none         everything else, and under the LiDAR's buildings: the ortho shows there

Later classes win: water over asphalt over concrete over leaf litter over grass; buildings clear all.
Each raster is a paletted PNG (palette grey 40 k for class k, so a decoded pixel's red / 40 is its class)
with a .gz sibling, described by surfaces.json.
"""
from __future__ import annotations

import gzip
import io
import json
import math
from pathlib import Path

import numpy as np
from pydantic import BaseModel, ConfigDict
from scipy import ndimage

from lay_the_scan_grid import Grid, log
from measure_in_local_metres import Frame

CLASSES = ["none", "asphalt", "concrete", "grass", "leaf-litter", "water"]
PALETTE_STEP = 40
GRASS_KINDS = {"grass", "park", "garden", "recreation_ground", "grassland", "meadow", "pitch"}
LITTER_KINDS = {"wood", "scrub", "dog_park"}
WATER_KINDS = {"water"}
#: the rasters: (file, the grid file whose box they cover, cell metres)
RASTERS = [("surfaces.png", "heights.json", 0.5), ("surfaces-middle.png", "heights-middle.json", 1.0)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SurfaceRaster(Strict):
    file: str
    gzFile: str
    cellM: float
    width: int
    height: int
    #: local metres [west, south, east, north]; row 0 is the north row
    bounds: tuple[float, float, float, float]
    #: the share of cells of each class
    shares: dict[str, float]


class SurfacesFile(Strict):
    origin: dict[str, float]
    classes: list[str]
    paletteStep: int
    rasters: list[SurfaceRaster]
    sources: dict[str, str]


def grid_over_bounds(bounds: list[float] | tuple[float, ...], cell: float) -> Grid:
    w, s, e, n = bounds
    return Grid(float(w), float(n), cell, int(math.ceil((e - w) / cell - 1e-9)), int(math.ceil((n - s) / cell - 1e-9)))


def _union(g: Grid, polygons: list[list]) -> np.ndarray:
    """Cells inside any of the polygons (each a list of rings, the first outer)."""
    out = np.zeros((g.height, g.width), bool)
    for rings in polygons:
        if not rings or len(rings[0]) < 3:
            continue
        w = g.window_of(rings[0])
        if w:
            out[w[0]:w[2], w[1]:w[3]] |= g.mask(rings, w)
    return out


def classify(g: Grid, region: list, surfaces: list[dict], site: list[dict], lidar: dict[str, np.ndarray]) -> np.ndarray:
    """The class of every cell of g. region: outer rings of the editable area; surfaces: planimetric polygons
    ({kind, rings}); site: OSM features ({kind, ring}); lidar: presence on g's cells (veg, water, bld)."""
    of = lambda kinds: [[f["ring"]] for f in site if f.get("kind") in kinds]
    planimetric = lambda kind: [p["rings"] for p in surfaces if p["kind"] == kind]
    c = np.zeros((g.height, g.width), np.uint8)
    green = _union(g, of(GRASS_KINDS))
    c[green] = CLASSES.index("grass")
    c[(green & lidar["veg"]) | _union(g, of(LITTER_KINDS))] = CLASSES.index("leaf-litter")
    c[_union(g, planimetric("sidewalk") + planimetric("median"))] = CLASSES.index("concrete")
    c[_union(g, planimetric("roadbed"))] = CLASSES.index("asphalt")
    c[lidar["water"] | _union(g, of(WATER_KINDS))] = CLASSES.index("water")
    c[lidar["bld"]] = 0
    c[~_union(g, [[r] for r in region])] = 0
    return c


def lidar_presence(tile_dir: Path, g: Grid) -> dict[str, np.ndarray]:
    """Where the 2021 LiDAR saw high vegetation, water (and no ground) and buildings, over the scan grid,
    from the per-tile rasters the scan keeps; speckles dropped, crowns closed."""
    veg = np.zeros((g.height, g.width), bool)
    water = np.zeros_like(veg)
    bld = np.zeros_like(veg)
    for f in sorted(tile_dir.glob("*.npz")):
        d = np.load(f)
        r0, c0, r1, c1 = d["window"].tolist()
        if r1 <= r0:
            continue
        s = np.s_[r0:r1, c0:c1]
        veg[s] |= d["veg_n"] > 0
        water[s] |= (d["water_n"] > 0) & (d["ground_n"] == 0)
        bld[s] |= d["bld_n"] > 0
    veg = ndimage.binary_opening(ndimage.binary_closing(veg, iterations=2), iterations=1)
    water = ndimage.binary_closing(water, iterations=2)
    bld = ndimage.binary_opening(bld, iterations=1)
    return {"veg": veg, "water": water, "bld": bld}


def resample(presence: dict[str, np.ndarray], src: Grid, dst: Grid) -> dict[str, np.ndarray]:
    """Each dst cell takes the src cell under its centre (both grids are aligned with local x and y); off src, nothing."""
    xs = dst.x0 + (np.arange(dst.width) + 0.5) * dst.cell
    ys = dst.y1 - (np.arange(dst.height) + 0.5) * dst.cell
    cols = np.floor((xs - src.x0) / src.cell).astype(np.int64)
    rows = np.floor((src.y1 - ys) / src.cell).astype(np.int64)
    ok = ((rows >= 0) & (rows < src.height))[:, None] & ((cols >= 0) & (cols < src.width))[None, :]
    ix = np.ix_(np.clip(rows, 0, src.height - 1), np.clip(cols, 0, src.width - 1))
    return {k: v[ix] & ok for k, v in presence.items()}


def flat_water(heights: np.ndarray) -> np.ndarray:
    """The river the fetch step flattened to one level: cells within 2 cm of the grid's most common height,
    when that height covers at least a twentieth of the grid (else none)."""
    v, n = np.unique(np.round(heights[np.isfinite(heights)], 2), return_counts=True)
    if not len(n) or n.max() < heights.size / 20:
        return np.zeros(heights.shape, bool)
    return np.abs(heights - v[n.argmax()]) < 0.02


def to_cells(mask: np.ndarray, g: Grid) -> np.ndarray:
    """A mask over the same box as g, at another resolution, sampled at g's cell centres (row 0 north in both)."""
    rows = np.minimum((np.arange(g.height) + 0.5) / g.height * mask.shape[0], mask.shape[0] - 1).astype(np.int64)
    cols = np.minimum((np.arange(g.width) + 0.5) / g.width * mask.shape[1], mask.shape[1] - 1).astype(np.int64)
    return mask[np.ix_(rows, cols)]


def encode_png(classes: np.ndarray) -> bytes:
    from PIL import Image
    img = Image.fromarray(classes, mode="P")
    img.putpalette([PALETTE_STEP * k for k in range(len(CLASSES)) for _ in range(3)])
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def decode_png(data: bytes) -> np.ndarray:
    from PIL import Image
    return np.array(Image.open(io.BytesIO(data)))


def paint_surfaces(out: Path, ground: Path, scan_grid: Grid, frame: Frame) -> dict:
    """Write the class rasters and surfaces.json from step 10's grids, region, site and planimetrics and the scan's tiles."""
    region = json.loads((ground / "region.json").read_text())
    site = json.loads((ground / "site.json").read_text())
    planimetrics = json.loads((ground / "planimetrics.json").read_text())
    presence = lidar_presence(out / "tiles", scan_grid)
    outlines = [o for o in region["neighbourhood"]["outlines"]]
    rasters = []
    for file, grid_file, cell in RASTERS:
        meta = json.loads((ground / grid_file).read_text())
        w, s, e, n = meta["bbox"]
        (x0, x1), (y0, y1) = (frame.from_lonlat(np.array([w, e]), np.array([s, n])))
        g = grid_over_bounds([float(x0), float(y0), float(x1), float(y1)], cell)
        lidar = resample(presence, scan_grid, g)
        heights = np.fromfile(ground / meta["heightsFile"], "<f4").reshape(meta["height"], meta["width"])
        lidar["water"] = lidar["water"] | to_cells(flat_water(heights), g)
        c = classify(g, outlines, planimetrics["polygons"], site["features"], lidar)
        png = encode_png(c)
        (out / file).write_bytes(png)
        (out / f"{file}.gz").write_bytes(gzip.compress(png, 9, mtime=0))
        shares = {name: round(float((c == k).mean()), 4) for k, name in enumerate(CLASSES)}
        rasters.append({"file": file, "gzFile": f"{file}.gz", "cellM": cell, "width": g.width, "height": g.height,
                        "bounds": [g.x0, g.y0, g.x1, g.y1], "shares": shares})
        log(f"surfaces: {file} {g.width}x{g.height} at {cell} m, {len(png) / 1e6:.2f} MB; " + ", ".join(f"{k} {v:.1%}" for k, v in shares.items()))
    data = {"origin": {"lat": frame.origin[0], "lon": frame.origin[1]}, "classes": CLASSES, "paletteStep": PALETTE_STEP, "rasters": rasters,
            "sources": {"asphalt, concrete": planimetrics["sources"]["roadbed"] + "; " + planimetrics["sources"]["sidewalk"] + "; " + planimetrics["sources"]["median"],
                        "grass, leaf litter, water": "OpenStreetMap features in 10-fetch-the-ground/data/site.json",
                        "lidar": "NYC 2021 LiDAR classes 5 (high vegetation), 9 (water), 6 (building), from data/tiles/",
                        "river": "the flat water level of 10-fetch-the-ground's cleaned DEM"}}
    SurfacesFile.model_validate(data)
    (out / "surfaces.json").write_text(json.dumps(data, indent=1))
    return data
