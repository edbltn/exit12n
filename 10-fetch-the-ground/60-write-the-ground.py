"""Write the ground: the grids' metadata, heights and orthos, region.json and site.json, each checked
against its pydantic model first (the viewer parses the same shapes with zod, in
20-show-the-ground/15-read-the-data-files.ts). Beside the float32 heights it writes the web's copy,
int16 centimetres with a scale and offset in the metadata, and every binary gets a `.gz` sibling for
hosts that do not compress (GitHub Pages). Orthos too large for what their grid draws get a smaller
web copy.
"""
from __future__ import annotations

import gzip
import io
import json
import math
from pathlib import Path
from typing import Literal

import numpy as np
from pydantic import BaseModel, ConfigDict

from measure_in_local_metres import M_PER_DEG_LAT, Box

XY = tuple[float, float]
NODATA16 = -32768


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class LatLon(Strict):
    lat: float
    lon: float


class Int16Encoding(Strict):
    """value = raw · scale + offset; raw == noData is a missing cell."""
    file: str
    scale: float
    offset: float
    noData: int


class GroundMeta(Strict):
    """heights.json, heights-middle.json, heights-context.json."""
    bbox: tuple[float, float, float, float]
    width: int
    height: int
    cellLatDeg: float
    cellLonDeg: float
    cellNorthM: float
    cellEastM: float
    origin: LatLon
    rowOrder: Literal["north-first"]
    minHeight: float
    maxHeight: float
    heightsFile: str
    int16: Int16Encoding | None = None
    orthoFile: str
    orthoPx: tuple[int, int]
    orthoWebFile: str | None = None
    despiked: bool
    sources: dict[str, str]
    role: Literal["inner", "middle", "context"] | None = None
    regionFile: str | None = None
    coarserFiles: list[str] | None = None


class Piece(Strict):
    name: str
    source: str
    cells: int
    touchesOthers: bool


class Edge(Strict):
    name: str
    through: XY
    direction: XY


class Easement(Strict):
    #: "returned" (the research's easement.geojson) or "ramp-footprint" (the off-ramp's own roadbed, the default)
    kind: Literal["editable", "returned", "ramp-footprint"]
    source: str
    #: the margin grown round the ramp's footprint (m)
    marginM: float
    osmWays: list[int]
    ramp: list[list[XY]]
    #: the easement's outer rings (local metres); outline is the largest
    outlines: list[list[XY]]
    outline: list[XY]
    areaM2: float


class Neighbourhood(Strict):
    outlines: list[list[XY]]
    outlinesLonLat: list[list[XY]]
    bounds: tuple[float, float, float, float]
    bboxLonLat: tuple[float, float, float, float]
    areaKm2: float
    pieces: list[Piece]
    southEdge: Edge
    northEdge: Edge


class Landmark(Strict):
    name: str
    osmWay: int
    x: float
    y: float
    tier: Literal[0, 1, 2]


class RegionFile(Strict):
    """region.json: the easement and the neighbourhood (local metres and lon/lat) and the landmarks."""
    origin: LatLon
    cellM: float
    easement: Easement
    neighbourhood: Neighbourhood
    landmarks: list[Landmark]
    sources: dict[str, str | dict[str, str]]


class SiteBuilding(Strict):
    rings: list[list[XY]]
    heightM: float


class SiteBridge(Strict):
    id: int
    name: str | None
    kind: str
    layer: int
    widthM: float
    pts: list[XY]


class SiteFeature(Strict):
    kind: str
    name: str | None
    ring: list[XY] | None = None
    pts: list[XY] | None = None
    underground: bool | None = None


class SiteRail(Strict):
    """One railway=rail way (OpenStreetMap): its course in local metres, its tags, and how it is covered."""
    id: int
    name: str | None
    operator: str | None
    cover: Literal["open", "tunnel", "bridge"]
    tunnel: str | None
    bridge: str | None
    cutting: str | None
    pts: list[XY]


class SiteFile(Strict):
    """site.json: what the viewer raises where the scan has nothing, local metres."""
    origin: LatLon
    #: the margin (m) round the off-ramp's footprint the easement was drawn with (it was the 100 m buffer round both
    #: ramps until 2026-10-24); the easement itself is region.json's
    easementBufferM: float
    ramp: list[list[XY]]
    rampSource: str
    trees: list[tuple[float, float, float]]
    buildings: list[SiteBuilding]
    bridges: list[SiteBridge]
    features: list[SiteFeature]
    #: the railways (Amtrak's West Side Line, in its tunnel, its open cut and on its viaduct), since 2026-11-01
    rails: list[SiteRail] = []
    sources: dict[str, str]


# ── binaries ────────────────────────────────────────────────────────────

def write_binary(path: Path, data: bytes) -> int:
    """The file and its `.gz` sibling (reproducible: no timestamp). Returns the gzipped size."""
    path.write_bytes(data)
    packed = gzip.compress(data, compresslevel=9, mtime=0)
    path.with_name(path.name + ".gz").write_bytes(packed)
    return len(packed)


def to_int16(arr: np.ndarray, scale: float = 0.01) -> tuple[np.ndarray, float]:
    """Heights as int16 steps of `scale` metres about an offset (0 when they fit, else their middle);
    NaN becomes NODATA16. Fails rather than clip a height that does not fit."""
    finite = arr[np.isfinite(arr)]
    lo, hi = (float(finite.min()), float(finite.max())) if finite.size else (0.0, 0.0)
    limit = 32767 * scale
    offset = 0.0 if -limit < lo and hi < limit else round((lo + hi) / 2)
    raw = np.round((np.nan_to_num(arr, nan=offset) - offset) / scale)
    if raw.min() < -32767 or raw.max() > 32767:
        raise ValueError(f"heights {lo:.2f}..{hi:.2f} m do not fit int16 steps of {scale} m")
    out = raw.astype("<i2")
    out[~np.isfinite(arr)] = NODATA16
    return out, offset


def write_heights(out: Path, stem: str, arr: np.ndarray) -> tuple[str, Int16Encoding]:
    """`<stem>.f32` (float32, the pipelines' copy) and `<stem>.i16` (+ .gz, the web's copy)."""
    arr.astype("<f4").tofile(out / f"{stem}.f32")
    raw, offset = to_int16(arr)
    write_binary(out / f"{stem}.i16", raw.tobytes())
    return f"{stem}.f32", Int16Encoding(file=f"{stem}.i16", scale=0.01, offset=offset, noData=NODATA16)


# ── orthos ──────────────────────────────────────────────────────────────

# The web copy of each grid's ortho, at half its resolution: since 2026-10-24 the orthos are only a 15 % detail
# over the viewer's own surfaces (the inner grid's 2048 px, about 0.5 m a pixel; the neighbourhood's 860 px, about
# 4 m). The context's (1024 px) is no longer fetched by the viewer.
WEB_ORTHO = {"inner": (2048, 82), "middle": (860, 82), "context": (1024, 85)}


def web_ortho(jpg: bytes, max_px: int, quality: int) -> bytes:
    """A JPEG no side longer than max_px, progressive, at `quality`."""
    from PIL import Image
    im = Image.open(io.BytesIO(jpg)).convert("RGB")
    s = min(1.0, max_px / max(im.size))
    if s < 1:
        im = im.resize((max(1, round(im.size[0] * s)), max(1, round(im.size[1] * s))), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=quality, optimize=True, progressive=True)
    return buf.getvalue()


def write_web_ortho(out: Path, ortho_file: str, role: str) -> str | None:
    """The web copy of an ortho beside it (`<name>-web.jpg`), or None when the ortho is fine as it is."""
    spec = WEB_ORTHO.get(role)
    if not spec:
        return None
    name = ortho_file.replace(".jpg", "-web.jpg")
    (out / name).write_bytes(web_ortho((out / ortho_file).read_bytes(), *spec))
    return name


# ── metadata, region, site ──────────────────────────────────────────────

SOURCES = {
    "dem": "USGS 3DEP 1 m bare earth via 3DEPElevation ImageServer exportImage",
    "ortho": "NYS ITS statewide orthoimagery 'Latest' WMS (2022-2025, leaf-off spring flights)",
}


def grid_meta(box: Box, arr: np.ndarray, origin: tuple[float, float], ortho_px: tuple[int, int],
              heights_file: str, int16: Int16Encoding, ortho_file: str, ortho_web: str | None, **extra) -> GroundMeta:
    h, w = arr.shape
    lat_mid = (box.north + box.south) / 2
    cell_lat, cell_lon = box.lat_range / h, box.lon_range / w
    return GroundMeta(
        bbox=(box.west, box.south, box.east, box.north), width=w, height=h,
        cellLatDeg=cell_lat, cellLonDeg=cell_lon, cellNorthM=cell_lat * M_PER_DEG_LAT,
        cellEastM=cell_lon * M_PER_DEG_LAT * math.cos(math.radians(lat_mid)),
        origin=LatLon(lat=origin[0], lon=origin[1]), rowOrder="north-first",
        minHeight=float(np.nanmin(arr)), maxHeight=float(np.nanmax(arr)),
        heightsFile=heights_file, int16=int16, orthoFile=ortho_file, orthoPx=ortho_px, orthoWebFile=ortho_web,
        despiked=True, sources=SOURCES, **extra)


def write_meta(path: Path, meta: GroundMeta) -> dict:
    d = meta.model_dump(exclude_none=True)
    path.write_text(json.dumps(d, indent=1))
    return d


def write_region(path: Path, region: dict) -> None:
    RegionFile.model_validate(region)
    path.write_text(json.dumps(region, separators=(",", ":")))


def write_site(path: Path, site: dict) -> None:
    SiteFile.model_validate(site)
    path.write_text(json.dumps(site, separators=(",", ":")))


def pack_existing(out: Path) -> dict[str, int]:
    """The web copies of an existing data folder, from its float32 heights and full orthos (no download):
    what `00-fetch-the-ground.py --pack-only` does. Checks region.json and site.json on the way."""
    sizes: dict[str, int] = {}
    for meta_file in ("heights.json", "heights-middle.json", "heights-context.json"):
        meta = GroundMeta.model_validate_json((out / meta_file).read_text())
        arr = np.fromfile(out / meta.heightsFile, "<f4").reshape(meta.height, meta.width)
        stem = meta.heightsFile.removesuffix(".f32")
        _, meta.int16 = write_heights(out, stem, arr)
        meta.orthoWebFile = write_web_ortho(out, meta.orthoFile, meta.role or "inner")
        if meta.coarserFiles:  # the viewer loads the inner and the neighbourhood's grids, not the context
            meta.coarserFiles = [f for f in meta.coarserFiles if f != "heights-context.json"]
        write_meta(out / meta_file, meta)
        sizes[f"{stem}.i16.gz"] = (out / f"{stem}.i16.gz").stat().st_size
        web = meta.orthoWebFile or meta.orthoFile
        sizes[web] = (out / web).stat().st_size
    for name, model in (("region.json", RegionFile), ("site.json", SiteFile)):
        if (out / name).exists():
            model.model_validate_json((out / name).read_text())
    return sizes
