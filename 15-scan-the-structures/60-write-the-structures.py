"""Write the structures: trees.json, buildings.f32 with buildings.json, buildings-missing.json, decks.json,
piers.json and scan.json, each checked against its pydantic model first (the viewer parses the same shapes
with zod, in 20-show-the-ground/15-read-the-data-files.ts). For the web it adds compact copies: the trees
as a binary table (trees.i16 with trees-web.json) and the LOD2 vertices as int16 steps from each
building's origin (buildings.i16 with buildings-web.json), each binary with a `.gz` sibling.
"""
from __future__ import annotations

import json
import math
from pathlib import Path
from typing import Literal

import numpy as np
from pydantic import BaseModel

# The gzip siblings, the no-data value and the strict model base are step 10's, so the viewer's one
# reader (fetchBinary, decodeInt16) fits both steps' binaries.
from write_the_ground import NODATA16, LatLon, Strict, write_binary

XY = tuple[float, float]
TREE_FIELDS = ["x", "y", "groundZ", "heightM", "crownRadiusM", "dbhIn", "species"]
TREE_SCALES = [0.1, 0.1, 0.01, 0.01, 0.01, 0.1, 1]   # decimetres across, centimetres up, tenths of an inch
BUILDING_FIELDS = ["offset", "count", "roofCount", "originX", "originY", "originZ", "scale"]


class TreesFile(Strict):
    origin: LatLon
    source: str
    flownOn: list[str] | None
    count: int
    fields: list[str]
    trees: list[tuple[float, float, float | None, float, float, float | None, str | None]]


class BuildingEntry(Strict):
    bin: str | None
    doittId: str | None
    offset: int
    count: int
    roofCount: int
    roofZ: float
    groundZ: float


class BuildingsFile(Strict):
    origin: LatLon
    source: str
    units: str
    offsetsIn: Literal["vertices"]
    roofFirst: str
    count: int
    vertexCount: int
    buildings: list[BuildingEntry]


class MissingBuilding(Strict):
    bin: str | None
    name: str | None
    constructionYear: str | None
    roofHeightM: float | None
    areaM2: float
    class6Fraction: float
    lod2Overlap: float


class MissingFile(Strict):
    origin: LatLon
    source: str
    count: int
    bins: list[str | None]
    buildings: list[MissingBuilding]


class Deck(Strict):
    kind: Literal["bridge", "rail-bridge", "pedestrian-bridge", "elevated-station"]
    name: str | None
    ring: list[XY]
    z: list[float]
    thicknessM: float
    zSource: str
    elevationPoints: int
    groundZ: float | None


class Portal(Strict):
    kind: Literal["tunnel-portal"]
    name: str | None
    ring: list[XY]


class DecksFile(Strict):
    origin: LatLon
    source: str
    decks: list[Deck]
    portals: list[Portal]


class Pier(Strict):
    kind: Literal["pier", "seawall"]
    ring: list[XY]
    z: float
    zSource: str


class ShoreLine(Strict):
    kind: str
    pts: list[XY]


class PiersFile(Strict):
    origin: LatLon
    source: str
    piers: list[Pier]
    lines: list[ShoreLine]


class ScanBox(Strict):
    south: float
    north: float
    west: float
    east: float


class ScanSummary(BaseModel):
    """scan.json: the box is what the viewer reads; the rest (counts, tiles, timings, sanity) is a record."""
    origin: LatLon
    box: ScanBox
    counts: dict[str, int]


class TreesWeb(Strict):
    count: int
    file: str
    fields: list[str]
    scales: list[float]
    noData: int
    species: list[str | None]


class BuildingsWeb(Strict):
    file: str
    vertexCount: int
    fields: list[str]
    spans: list[tuple[int, int, int, float, float, float, float]]


def write_json(path: Path, model: type[BaseModel], data: dict, indent: int | None = None) -> None:
    """Check `data` against its model, then write it as it is (the readable files keep their layout)."""
    model.model_validate(data)
    path.write_text(json.dumps(data, indent=indent) if indent else json.dumps(data, separators=(",", ":")))


def _steps(values: np.ndarray, scale: float, what: str) -> np.ndarray:
    raw = np.round(values / scale)
    if raw.size and (raw.min() < -32767 or raw.max() > 32767):
        raise ValueError(f"{what} does not fit int16 steps of {scale}")
    return raw.astype("<i2")


def pack_trees(out: Path, trees: list[list]) -> int:
    """trees.i16 (+ .gz): one int16 per field per tree; trees-web.json: the scales and the species list."""
    species = [None] + sorted({t[6] for t in trees if t[6]})
    index = {s: i for i, s in enumerate(species)}
    table = np.zeros((len(trees), len(TREE_FIELDS)), "<i2")
    for k, field in enumerate(TREE_FIELDS[:6]):
        col = np.array([np.nan if t[k] is None else t[k] for t in trees], float)
        steps = _steps(np.nan_to_num(col, nan=0.0), TREE_SCALES[k], f"trees' {field}")
        steps[np.isnan(col)] = NODATA16
        table[:, k] = steps
    table[:, 6] = [index[t[6]] if t[6] else 0 for t in trees]
    if len(species) > 32767:
        raise ValueError("too many species for an int16 index")
    web = {"count": len(trees), "file": "trees.i16", "fields": TREE_FIELDS, "scales": TREE_SCALES, "noData": NODATA16, "species": species}
    write_json(out / "trees-web.json", TreesWeb, web)
    return write_binary(out / "trees.i16", table.tobytes())


def pack_buildings(out: Path, xyz: np.ndarray, index: list[dict]) -> int:
    """buildings.i16 (+ .gz): each building's vertices as int16 centimetres from its own centre (coarser
    steps for a building over 655 m across); buildings-web.json: [offset, count, roofCount, origin, scale]."""
    v = xyz.reshape(-1, 3).astype(np.float64)
    raw = np.zeros(v.shape, "<i2")
    spans = []
    for b in index:
        part = v[b["offset"]:b["offset"] + b["count"]]
        if not len(part):
            spans.append((b["offset"], 0, 0, 0.0, 0.0, 0.0, 0.01))
            continue
        origin = np.round((part.min(axis=0) + part.max(axis=0)) / 2, 2)
        reach = float(np.abs(part - origin).max())
        scale = max(0.01, math.ceil(reach / 32767 * 1000) / 1000)
        raw[b["offset"]:b["offset"] + b["count"]] = _steps(part - origin, scale, f"building {b.get('bin')}")
        spans.append((b["offset"], b["count"], b["roofCount"], float(origin[0]), float(origin[1]), float(origin[2]), scale))
    web = {"file": "buildings.i16", "vertexCount": len(v), "fields": BUILDING_FIELDS, "spans": spans}
    write_json(out / "buildings-web.json", BuildingsWeb, web)
    return write_binary(out / "buildings.i16", raw.tobytes())


def pack_existing(out: Path) -> dict[str, int]:
    """The web copies of an existing data folder, from trees.json and buildings.f32 (no download, no LiDAR):
    what `00-scan-the-structures.py --pack-only` does. Checks the other files on the way."""
    trees = json.loads((out / "trees.json").read_text())
    TreesFile.model_validate(trees)
    index = json.loads((out / "buildings.json").read_text())
    BuildingsFile.model_validate(index)
    xyz = np.fromfile(out / "buildings.f32", "<f4")
    if len(xyz) != index["vertexCount"] * 3:
        raise ValueError(f"buildings.f32 holds {len(xyz) // 3} vertices, buildings.json says {index['vertexCount']}")
    for name, model in (("decks.json", DecksFile), ("piers.json", PiersFile), ("scan.json", ScanSummary), ("buildings-missing.json", MissingFile)):
        if (out / name).exists():
            model.model_validate_json((out / name).read_text())
    return {"trees.i16.gz": pack_trees(out, trees["trees"]), "buildings.i16.gz": pack_buildings(out, xyz, index["buildings"])}
