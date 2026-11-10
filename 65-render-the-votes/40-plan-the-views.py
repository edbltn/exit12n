"""Plan the views: for each, the camera (a pano, heading and field of view), the numbered zones the votes give it as
solids, what to keep and what is voted away, matching the written site plan in site-plans.md.

A zone is the voted footprint, shaped as what it holds: a court is a level terrace with its fence (6 m on a side that
faces a drop or traffic), a stage a level deck under its canopy, a meadow or garden draped on the ground, a boardwalk
a raised strip, the footbridge a deck at 5.33 m over the parkway with its stair down to the river side, and the
composting yard a corridor beside its boardwalks. The sketch draws these zones; the plan says how to arrange them.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
from aim_the_camera import Cam
from read_the_site import DEM, OFF_RAMP_WAY, existing_meadow, features_near, ramp_roadbed, way
from shape_the_items import Solid, deck, pad, roadbed_removed, stair_or_ramp, strip
from tally_the_votes import Tally, footprint

HERE = Path(__file__).resolve().parent
PALETTE = [(230, 25, 75), (0, 130, 200), (60, 180, 75), (245, 130, 48), (145, 30, 180), (0, 170, 170), (240, 50, 230),
           (128, 0, 0), (0, 0, 160), (110, 110, 0)]
CLEARANCE_M = 5.33          # 17 ft 6 in under a new pedestrian structure (NYS Thruway Orange Pages, 2022)
DECK_DEPTH_M = 0.9


@dataclass
class View:
    name: str
    title: str
    pano: str
    heading: float
    vfov: float
    zones: list[Solid] = field(default_factory=list)
    keep: list[dict] = field(default_factory=list)
    removed: list[Solid] = field(default_factory=list)
    voted_away: str = ""

    def cam(self, dem) -> Cam:
        return Cam.at_pano(self.pano, self.heading, self.vfov, dem=dem)


def _item(t: Tally, prefix: str) -> dict:
    for it in t.voted_in:
        if any(i.startswith(prefix) for i in it.ids):
            return it.main
    raise KeyError(prefix)


def _corridor(line, y0: float, y1: float, left: float, right: float) -> np.ndarray:
    """A ground area beside a north–south line between two northings: left/right metres west/east of it."""
    L = np.asarray(footprint({"kind": "line", "coords": line}))
    L = L[(L[:, 1] <= y1) & (L[:, 1] >= y0)]
    d = np.gradient(L, axis=0)
    d /= np.linalg.norm(d, axis=1)[:, None]
    n = np.column_stack([d[:, 1], -d[:, 0]])
    if np.mean(n[:, 0]) < 0:
        n = -n
    return np.vstack([L - n * left, (L + n * right)[::-1]])


def footbridge(t: Tally, dem, color, label: str) -> tuple[Solid, dict]:
    """The deck over the parkway at the voted clearance, landing at grade on the slope (east) and with a stair down to
    the river path (west), as the V5 plan has it."""
    pts = np.array([c[:2] for s in next(i for i in t.voted_in if i.type_id == "add-pedestrian-bridge").drawings for c in s["coords"]])
    west, east = pts[np.argmin(pts[:, 0])], pts[np.argmax(pts[:, 0])]
    span = [west + (east - west) * f for f in np.linspace(0.2, 1.0, 9)]
    road_z = float(np.max(dem.at(*np.array(span).T)))
    z_top = road_z + CLEARANCE_M + DECK_DEPTH_M
    d = (east - west) / np.linalg.norm(east - west)
    s = np.arange(0, 120, 0.5)
    run = east + s[:, None] * d
    g = dem.at(run[:, 0], run[:, 1])
    land = run[np.argmax(g >= z_top)] if np.any(g >= z_top) else run[-1]            # where the slope reaches the deck
    sol = deck(west, land, dem, label, color, z_top, width=4.0)
    sol += stair_or_ramp(west, west + np.array([-12.0, 30.0]), dem, label, color, z_top, width=2.4, kind="stair")
    return sol, {"deck_z": round(z_top, 2), "road_z": round(road_z, 2), "deck_len": round(float(np.linalg.norm(land - west)), 1)}


def views(t: Tally, dem=None) -> dict[str, View]:
    dem = dem if dem is not None else DEM()
    P = PALETTE
    ramp = way(OFF_RAMP_WAY)
    pieces = t.ramp_pieces_closed(OFF_RAMP_WAY)
    removed = [roadbed_removed(dem, ramp, pieces, ramp_roadbed(), label="roadbed voted away")] if pieces else []
    away = f"pieces {', '.join(map(str, pieces))} of the off-ramp voted closed to cars" if pieces else ""
    meadow = {"ring": existing_meadow(), "label": "KEEP: existing meadow"}
    fp = lambda prefix: footprint(_item(t, prefix))
    line = lambda prefix: _item(t, prefix)["coords"]
    out: dict[str, View] = {}

    courts = [{"ring": f["ring"], "label": "KEEP: existing courts" if i == 0 else ""} for i, f in enumerate(features_near("pitch", -355, -585, 40, named=False))]
    bw = line("83a341ea")
    out["v1"] = View("v1", "South stretch: cart path, bike parking, composting boardwalks", "ljgReboujWxM2npnQrYBdw", 199, 36, [
        strip(line("cc80dd0c"), dem, "1 cart path", P[0], 3.0, lift=0.06),
        pad(fp("16da6f40"), dem, "2 bike parking", P[1], height=1.0, level="median"),
        pad(_corridor(bw, -712, -575, 5, 9), dem, "3 composting yard", P[4], height=1.2),
        strip(bw, dem, "4 boardwalk", P[2], 3.0, lift=0.45),
        strip(line("dc065d17"), dem, "4 boardwalk", P[2], 3.0, lift=0.45),
        strip(line("6e4cb3e5"), dem, "5 long boardwalk", P[3], 3.0, lift=0.45),
        strip(line("028ef097"), dem, "6 greenway", P[5], 3.4, lift=0.05),
    ], [meadow] + courts, removed, away)

    out["v2"] = View("v2", "Meadows, tables and hoop, courts", "ljgReboujWxM2npnQrYBdw", 40, 55, [
        pad(fp("a63a5b43"), dem, "1 tables", P[0], height=0.8, level="median"),
        pad(fp("a3c86ad9"), dem, "2 hoop", P[6], height=3.05, level="median"),
        pad(fp("6a536daa"), dem, "3 new meadow", P[2], height=1.0, lid=True),
        pad(fp("874bdac4"), dem, "4 tennis court", P[1], height=3.7, level="median"),
        pad(fp("fcfde320"), dem, "5 tennis court", P[7], height=3.7, level="median"),
        pad(fp("677c21af"), dem, "6 fitness", P[3], height=2.4, level="median"),
        strip(line("6e4cb3e5"), dem, "7 long boardwalk", P[4], 3.0, lift=0.45),
        strip(line("028ef097"), dem, "8 greenway", P[5], 3.4, lift=0.05),
    ], [meadow], removed, away)

    out["v3"] = View("v3", "Basketball, amphitheatre and stage at the crest", "XG0f8HYGO8ivUyxoGUWU4g", 25, 50, [
        pad(fp("ed0aa781"), dem, "1 basketball court", P[0], height=6.0, level="median"),
        pad(fp("acb2f7e8"), dem, "2 amphitheatre", P[1], height=1.5, level="max"),
        pad(fp("6d0feed9"), dem, "3 stage", P[2], height=5.5, level="median", lid=True),
        pad(fp("fa20e560"), dem, "4 benches", P[3], height=0.5, level="median"),
        strip(line("b89e31b9"), dem, "5 hiking trail", P[4], 1.5, lift=0.1),
        strip(line("028ef097"), dem, "6 greenway", P[5], 3.4, lift=0.05),
    ], [], removed, away)

    rail = next(r for r in __import__("read_the_site").site()["rails"] if r["cover"] == "open" and r["pts"][-1] == [-36.0, 8.6])
    a, b = np.array(rail["pts"][-1]), np.array(rail["pts"][0])
    d = (b - a) / np.linalg.norm(b - a)
    e = np.array([-d[1], d[0]])
    e = e if e[0] > 0 else -e
    start = a + d * 6 + e * 4.7
    end = start + d * 259.1                                                 # 850 ft
    plat = [start - e * 3, end - e * 3, end + e * 3, start + e * 3]
    rail_z = float(np.median(dem.at(*np.array([a + (b - a) * f for f in np.linspace(0, 1, 30)]).T)))
    out["v4"] = View("v4", "North end: community garden, station entrance and platform", "qdLcPfeoDJjI5efeJRr23g", 33, 50, [
        pad(fp("f9275f1f"), dem, "1 community garden", P[0], height=1.4, lid=True),
        pad(fp("5bcd4ddd"), dem, "2 station entrance", P[1], height=6.0, level="max", lid=True),
        pad(plat, dem, "3 platform, 850 ft", P[2], height=4.0, level=rail_z + 1.1, lid=True),
        strip(line("028ef097"), dem, "4 greenway", P[3], 3.4, lift=0.05),
    ], [], [], "")

    br, notes = footbridge(t, dem, P[0], "1 footbridge")
    br.notes.update(notes)
    out["v5"] = View("v5", "South end: footbridge, stairs, barbecue", "W6ggbVLrB8SiAUHZmR3AUw", 210, 34, [
        br,
        strip(line("ef6fbee6"), dem, "2 stairs up the slope", P[6], 2.5, height=1.07, lift=0.1),
        pad(fp("f4405ae2"), dem, "3 barbecue", P[1], height=1.5, lid=False),
        strip(line("6e4cb3e5"), dem, "4 long boardwalk", P[2], 3.0, lift=0.45),
        pad(_corridor(bw, -712, -640, 1.8, 7), dem, "5 composting", P[4], height=1.2),
    ], [], [], "")

    out["v6"] = View("v6", "The old roadbed gone: greenway and Amtrak's gravel lane", "NYxBNHCxZutT6vZN03qNqA", 192, 48, [
        strip(line("d4ffae75"), dem, "1 Amtrak gravel lane", P[3], 4.0, height=2.4, lift=0.05),
        strip(line("028ef097"), dem, "2 greenway", P[5], 3.4, lift=0.05),
    ], [], removed, away)
    return out


def plan_text(name: str) -> str:
    """The view's section of site-plans.md, without its heading."""
    text = (HERE / "site-plans.md").read_text()
    m = re.search(rf"^## {name.upper()}: .*?\n(.*?)(?=^## |\Z)", text, re.S | re.M)
    if not m:
        raise KeyError(name)
    return m.group(1).strip()


def rules_text() -> str:
    text = (HERE / "site-plans.md").read_text()
    m = re.search(r"^Rules for every view:\n(.*?)(?=^## )", text, re.S | re.M)
    return m.group(1).strip()
