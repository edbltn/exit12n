"""Pick the area the pipelines work on: EXIT12N_AREA names one of the JSON files in areas/ (its origin, the park to
edit, the streets that cut it, the margin round it, the box the structures scan covers). With it unset there is no
area and Exit 12N is what it always was: its origin, its data folders, its off-ramp.

An area keeps its files in its own folder beside Exit 12N's (`data/<key>/` in steps 10 and 15), and the viewer reads
them from the same place (20-show-the-ground/12-know-the-area.ts, VITE_AREA, which vite.config.ts takes from
EXIT12N_AREA; it bundles the area's file too: its views and its menu). Both steps import this module, so the origin and the folders cannot disagree.
"""
from __future__ import annotations

import json
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Mapping

HERE = Path(__file__).resolve().parent
AREAS = HERE / "areas"
#: Exit 12N's own origin: the frame every Exit 12N file is written in
EXIT12N_ORIGIN = (40.81765, -73.961037)


@dataclass(frozen=True)
class Area:
    key: str
    name: str
    origin: tuple[float, float]
    #: the whole file, for the steps that read the rest of it (the park, the cut streets, the scan box)
    definition: dict


def area_named(key: str, folder: Path = AREAS) -> Area:
    """The area whose file is areas/<key>.json; a name with no file is an error that names the ones there are."""
    path = folder / f"{key}.json"
    if "/" in key or not path.is_file():
        known = sorted(p.stem for p in folder.glob("*.json")) if folder.is_dir() else []
        raise SystemExit(f"EXIT12N_AREA={key!r}: no area of that name in {folder} (there are: {', '.join(known) or 'none'})")
    d = json.loads(path.read_text())
    if d["key"] != key:
        raise SystemExit(f"{path} says its key is {d['key']!r}, not {key!r}")
    return Area(key, d["name"], (float(d["origin"]["lat"]), float(d["origin"]["lon"])), d)


def current_area(env: Mapping[str, str] | None = None, folder: Path = AREAS) -> Area | None:
    """The area EXIT12N_AREA names, or None when it is unset or empty (Exit 12N)."""
    key = (os.environ if env is None else env).get("EXIT12N_AREA", "").strip()
    return area_named(key, folder) if key else None


def origin_of(area: Area | None) -> tuple[float, float]:
    return area.origin if area else EXIT12N_ORIGIN


def data_folder(step_folder: Path, area: Area | None) -> Path:
    """A step's data folder: data/ for Exit 12N, data/<key>/ for an area (so an area never touches Exit 12N's files)."""
    return step_folder / "data" / area.key if area else step_folder / "data"

