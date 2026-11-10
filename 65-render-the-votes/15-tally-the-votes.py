"""Tally the votes the renders draw from: read the live submissions (GET only) or a saved copy, count each drawing's up
and down votes, and sort them into what is voted in, what is voted down, and what is voted away.

A drawing is voted in when it has more up votes than down, and voted down when it has more down than up; one with
no lead is left out. A vote on something already there is stored on its remove-<kind> drawing, where + means
remove it and − keep it (30-draw-proposals/40-keep-the-drawing-state.ts, voteOnThing), so a removal that leads is
something voted away: for the Exit 12N ramp, a piece of its roadbed closed to cars. Drawings of one type that stand
on the same spot (two stages, two trails, two fitness stations, the four footbridge circles) are one item.
"""
from __future__ import annotations

import json
import math
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np

API = "https://exit12n-api-katze52zaq-uc.a.run.app/api"


def fetch_submissions(api: str = API, timeout: float = 20.0) -> list[dict]:
    req = urllib.request.Request(api + "/submissions", headers={"User-Agent": "exit12n-renders", "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:   # read only: the renders never write votes
        return json.loads(r.read())


def load_submissions(path: str | Path) -> list[dict]:
    return json.loads(Path(path).read_text())


def turned(x: float, y: float, deg: float, cx: float, cy: float) -> tuple[float, float]:
    """The app's turned(): a local offset rotated clockwise by deg about (cx, cy)."""
    a = math.radians(deg)
    c, s = math.cos(a), math.sin(a)
    return cx + x * c + y * s, cy - x * s + y * c


def circle(cx: float, cy: float, r: float, n: int = 48) -> list[tuple[float, float]]:
    return [(cx + r * math.cos(t), cy + r * math.sin(t)) for t in np.linspace(0, 2 * math.pi, n, endpoint=False)]


def resample(pts, step: float = 1.0) -> np.ndarray:
    """A polyline at even spacing, duplicate points dropped."""
    pts = np.asarray(pts, float)[:, :2]
    seg = np.hypot(*np.diff(pts, axis=0).T)
    pts = pts[np.r_[True, seg > 1e-6]]
    if len(pts) < 2:
        return pts
    seg = np.hypot(*np.diff(pts, axis=0).T)
    s = np.r_[0, np.cumsum(seg)]
    t = np.r_[np.arange(0, s[-1], step), s[-1]]
    return np.column_stack([np.interp(t, s, pts[:, 0]), np.interp(t, s, pts[:, 1])])


def smooth(pts, win: int = 9) -> np.ndarray:
    """A moving average that keeps both ends: a hand-drawn line without its pixel wobble."""
    pts = np.asarray(pts, float)
    if len(pts) <= win:
        return pts
    k = np.ones(win) / win
    out = np.column_stack([np.convolve(np.pad(pts[:, i], win // 2, mode="edge"), k, mode="valid") for i in (0, 1)])
    out[0], out[-1] = pts[0], pts[-1]
    return out


def footprint(s: dict) -> list[tuple[float, float]]:
    """The drawing's footprint ring in local metres, like the app's outlineOf() (a line as its centre stroke)."""
    c = s["coords"]
    if s["kind"] == "line":
        return [tuple(p) for p in smooth(resample(c))]
    x, y = c[0][0], c[0][1]
    r = s["widthM"] / 2
    l = (s.get("lengthM") or s["widthM"]) / 2
    if s.get("shape") == "square":
        return [turned(px, py, s.get("rotationDeg") or 0, x, y) for px, py in [(-r, l), (r, l), (r, -l), (-r, -l)]]
    return circle(x, y, r)


@dataclass
class Item:
    """One thing the votes ask for (or against): the drawings that make it, and their votes."""
    type_id: str
    ids: list[str]
    kind: str                      # point | line
    up: int
    down: int
    drawings: list[dict] = field(repr=False, default_factory=list)

    @property
    def net(self) -> int:
        return self.up - self.down

    @property
    def main(self) -> dict:
        return max(self.drawings, key=lambda s: (s["votes"] and len(s["votes"]), -s["createdAt"]))

    @property
    def is_removal(self) -> bool:
        return self.type_id.startswith("remove-")

    @property
    def notes(self) -> list[str]:
        return sorted({s["note"] for s in self.drawings if s.get("note")})

    @property
    def label(self) -> str | None:
        return next((s["label"] for s in self.drawings if s.get("label")), None)

    @property
    def centre(self) -> tuple[float, float]:
        pts = np.asarray([p[:2] for s in self.drawings for p in s["coords"]], float)
        return float(pts[:, 0].mean()), float(pts[:, 1].mean())


def counts(s: dict) -> tuple[int, int]:
    dirs = [v.get("dir", v.get("value")) for v in s["votes"]]
    return sum(1 for d in dirs if d == 1), sum(1 for d in dirs if d == -1)


def same_spot(a: dict, b: dict, tol: float = 8.0) -> bool:
    if a["typeId"] != b["typeId"] or a["kind"] != b["kind"] or (a.get("existing") or {}).get("id") != (b.get("existing") or {}).get("id"):
        return False
    if a["kind"] == "point":
        if a["typeId"] == "add-pedestrian-bridge":   # one bridge is drawn as a row of circles across the road
            tol = 40.0
        return math.dist(a["coords"][0][:2], b["coords"][0][:2]) < tol
    pa, pb = resample(a["coords"], 1.0), resample(b["coords"], 1.0)
    d = np.hypot(pa[:, None, 0] - pb[None, :, 0], pa[:, None, 1] - pb[None, :, 1])
    # the same line both ways: most of each lies within a few metres of the other (two parallel boardwalks 5 m apart do not)
    return bool(np.median(d.min(1)) < tol / 2 and np.median(d.min(0)) < tol / 2)


def group(subs: list[dict]) -> list[Item]:
    """Each drawing with its votes, drawings of one type on the same spot joined into one item."""
    items: list[Item] = []
    for s in sorted(subs, key=lambda s: s["createdAt"]):
        up, down = counts(s)
        for it in items:
            if any(same_spot(s, o) for o in it.drawings):
                it.ids.append(s["id"])
                it.drawings.append(s)
                it.up = max(it.up, up)          # the same voters back each copy: the item's support is its best copy's
                it.down = max(it.down, down)
                break
        else:
            items.append(Item(s["typeId"], [s["id"]], s["kind"], up, down, [s]))
    return items


@dataclass
class Tally:
    voted_in: list[Item]           # proposals with more up than down
    voted_down: list[Item]         # proposals with more down than up: never drawn
    voted_away: list[Item]         # things there today whose removal leads (more votes to remove than to keep)
    kept: list[Item]               # things there today people voted to keep
    no_lead: list[Item]            # level or unvoted: left out

    def of_type(self, type_id: str) -> list[Item]:
        return [i for i in self.voted_in if i.type_id == type_id]

    def ramp_pieces_closed(self, way_id: int) -> list[int]:
        out = []
        for it in self.voted_away:
            ex = it.main.get("existing") or {}
            parts = ex.get("id", "").split(":")
            if it.type_id == "remove-road" and len(parts) >= 2 and parts[1] == str(way_id):
                out.append(int(parts[2]) if len(parts) > 2 else 0)
        return sorted(out)


def tally(subs: list[dict]) -> Tally:
    t = Tally([], [], [], [], [])
    for it in group(subs):
        if it.is_removal:
            (t.voted_away if it.up > it.down else t.kept if it.down > it.up else t.no_lead).append(it)
        else:
            (t.voted_in if it.net > 0 else t.voted_down if it.net < 0 else t.no_lead).append(it)
    return t


def summary(t: Tally) -> str:
    def line(it: Item) -> str:
        x, y = it.centre
        extra = (" '" + it.label + "'") if it.label else ""
        return f"  {it.type_id}{extra} +{it.up} -{it.down} at ({x:.0f}, {y:.0f}) [{', '.join(i[:8] for i in it.ids)}]"
    out = []
    for name in ("voted_in", "voted_away", "voted_down", "kept", "no_lead"):
        its = getattr(t, name)
        out.append(f"{name.replace('_', ' ')}: {len(its)}")
        out += [line(i) for i in its]
    return "\n".join(out)
