"""Draw the editable area: the wedge Eric bounded on 2026-10-24 (the Henry Hudson Parkway, Riverside Drive, W 125th St /
St Clair Place, the ramp's gore), less the parkland Riverside Park's own paths already serve (Eric, 2026-11-01: "not
the tennis courts or pollinator meadow or the part of riverside park that is connected to by paths").

What is cut, on a 0.5 m raster over the wedge (PIL fills, numpy and scipy.ndimage do the rest, no GIS library):
  1. the park's managed features inside the wedge (OpenStreetMap's pitches, playgrounds, gardens, lawns and meadows from
     site.json: the W 119th St tennis courts, the Pollinator Meadow, the 117th St playground), grown 1 m;
  2. the tennis courts' fenced enclosure: each terrace of courts grown COURT_FENCE_M and closed, one block per group;
  3. the parkland the paths reach: the OpenStreetMap footways, paths and steps reached from outside the wedge (Riverside
     Drive's sidewalks, the park's own network south of the wedge) without crossing the ramp's returned land, grown
     REACH_M metres through walkable ground (slope at most MAX_SLOPE_DEG on the 1 m DEM), never across the ramp's land,
     its OSM centrelines, a retaining wall or the tennis fence;
  4. the pockets the three leave between them (a CLOSE_M closing of the cut), which hold no path of their own;
  5. Amtrak's corridor (Eric, 2026-11-01: "place the Amtrak rails on the map, and make that area not be highlighted by
     blue"): site.json's railways where they run in the open cut or on the viaduct (not in the tunnel), RAIL_HALF_M
     each side, and the cut's slopes (steeper than MAX_SLOPE_DEG, within RAIL_SLOPE_REACH_M of the tracks) joined to it,
     never across the ramp.
What stays: the returned land (always, the ramp's deck over the tunnel's portal included), and what is left of the
wedge that touches it, opened by OPEN_M so no sliver survives: the cut faces either side of the ramp, the ground
only the ramp reaches.
The outline is traced along the raster's cell edges, simplified to SIMPLIFY_M (the stairs of the 0.5 m cells and the
1 m DEM's slope go, and the reach's small teeth) and rounded by ROUND_PASSES of Chaikin's corner cutting, no corner cut
back more than ROUND_M (Eric, 2026-11-01: "smooth the boundary a bit", the edge along Riverside Drive stair-stepped).

Run:  .venv/bin/python 10-fetch-the-ground/45-draw-the-editable-area.py   (rewrites the "editable" feature of easement.geojson;
      then 00-fetch-the-ground.py --region-only carries it into region.json)
"""
from __future__ import annotations

import json
import math
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from pathlib import Path

import numpy as np
from scipy import ndimage as ndi

from draw_the_study_areas import RESEARCH_FILE, Raster, easement_from_research, even_odd, trace_outlines
from measure_in_local_metres import ORIGIN, local_xy, lon_lat_of, round_ring, signed_area, simplify_ring
from read_the_sources import RAMP_WAYS

DATA = Path(__file__).resolve().parent / "data"

#: the ways people walk on (OpenStreetMap highway=*)
FOOT_KINDS = frozenset({"footway", "path", "steps", "pedestrian", "cycleway"})
#: site.json's kinds of ground the park keeps (OpenStreetMap leisure/landuse)
MANAGED_KINDS = frozenset({"pitch", "playground", "garden", "grass", "meadow", "dog_park", "recreation_ground"})


@dataclass(frozen=True)
class Rules:
    cell_m: float = 0.5
    reach_m: float = 45.0          # how far a path serves the ground beside it
    max_slope_deg: float = 27.0    # steeper is a cut face or a cliff: no lawn, no bed, nobody walks it
    court_fence_m: float = 4.0     # the courts' fence stands this far outside their lines
    close_m: float = 16.0          # pockets narrower than twice this between cut pieces go with them
    open_m: float = 3.0            # slivers of the kept ground narrower than twice this go
    simplify_m: float = 2.0        # the traced outline's teeth and stairs smaller than this go
    round_passes: int = 2          # corner-cutting passes over the simplified outline: every corner cut, twice
    round_m: float = 3.0           # no corner is cut further back than this, so long edges keep their line
    rail_half_m: float = 6.0       # Amtrak's corridor: this far each side of an open or bridged track
    rail_slope_reach_m: float = 20.0   # the cut's slopes beside the tracks go with them up to this far out


@dataclass
class EditableArea:
    rings: list[list[list[float]]]   # outer rings (counter-clockwise) and holes (clockwise), local metres
    areas: dict[str, float]          # m², the wedge, what was cut (by reason) and what is kept


def _line_mask(R: Raster, lines: list, half_width_m: float) -> np.ndarray:
    from PIL import Image, ImageDraw
    img = Image.new("1", (R.width, R.height), 0)
    draw = ImageDraw.Draw(img)
    width = max(1, int(round(2 * half_width_m / R.cell)))
    for pts in lines:
        q = [((x - R.x0) / R.cell - 0.5, (y - R.y0) / R.cell - 0.5) for x, y in pts]
        if len(q) > 1:
            draw.line(q, fill=1, width=width)
    return np.array(img, dtype=bool)


def _cells(m: float, R: Raster) -> int:
    return max(1, int(round(m / R.cell)))


def paths_from_the_park(ways: list[dict], in_wedge, on_ramp) -> tuple[list[list], list[list]]:
    """Split the walkable ways' segments into those reached from outside the wedge without stepping on the ramp's
    land (the park's network, Riverside Drive's sidewalks) and the rest (reached only from the ramp, or not at all).
    in_wedge, on_ramp: (x, y) -> bool."""
    adj: dict[int, set[int]] = defaultdict(set)
    pos: dict[int, tuple[float, float]] = {}
    segs = []
    for w in ways:
        if w["kind"] not in FOOT_KINDS:
            continue
        for a, b, pa, pb in zip(w["nodes"], w["nodes"][1:], w["pts"], w["pts"][1:]):
            pos[a], pos[b] = pa, pb
            ok = not (on_ramp(*pa) or on_ramp(*pb))
            segs.append((a, b, pa, pb, ok))
            if ok:
                adj[a].add(b)
                adj[b].add(a)
    reached = {n for n, p in pos.items() if not in_wedge(*p) and not on_ramp(*p)}
    stack = list(reached)
    while stack:
        for b in adj[stack.pop()]:
            if b not in reached:
                reached.add(b)
                stack.append(b)
    park, rest = [], []
    for a, b, pa, pb, ok in segs:
        (park if ok and a in reached and b in reached else rest).append([pa, pb])
    return park, rest


def rail_corridor(R: Raster, rails: Sequence[dict], steep: np.ndarray, allowed: np.ndarray, rules: Rules = Rules()) -> np.ndarray:
    """The railways' corridor on the raster (Amtrak's West Side Line is the only railway in the wedge): every railway=rail
    track not in the tunnel, whoever runs it, rules.rail_half_m each side, and the steep cells
    (the cut's slopes) within rules.rail_slope_reach_m of them that join it; only where `allowed`."""
    lines = [r["pts"] for r in rails if r["cover"] != "tunnel"]
    if not lines:
        return np.zeros_like(allowed)
    corridor = _line_mask(R, lines, rules.rail_half_m) & allowed
    near = ndi.distance_transform_edt(~_line_mask(R, lines, R.cell / 2)) * R.cell <= rules.rail_slope_reach_m
    pieces, _ = ndi.label(corridor | (steep & near & allowed))
    return np.isin(pieces, list(set(np.unique(pieces[corridor])) - {0}))


def editable_area(wedge: list, returned: list, ways: list[dict], features: list[dict], ramp_lines: list,
                  slope_at, rules: Rules = Rules(), rails: Sequence[dict] = ()) -> EditableArea:
    """The wedge less the parkland the park's paths serve and Amtrak's corridor (module docstring). wedge, returned:
    rings in local metres (even-odd); ways: streets.json's ways; features: site.json's features; ramp_lines: the
    ramps' centrelines; slope_at(X, Y) -> degrees; rails: site.json's rails (each with its cover and pts)."""
    pts = np.array([p for r in wedge for p in r])
    pad = rules.close_m + 10   # room for the closing to work at the wedge's edges
    lo, hi = pts.min(axis=0) - pad, pts.max(axis=0) + pad
    c = rules.cell_m
    R = Raster(float(lo[0]), float(lo[1]), c, int(math.ceil((hi[0] - lo[0]) / c)), int(math.ceil((hi[1] - lo[1]) / c)))
    X, Y = R.centres()
    W, RET = even_odd(R, wedge), even_odd(R, returned)
    RET &= W

    def inside(m: np.ndarray):
        def at(x: float, y: float) -> bool:
            i, j = int((y - R.y0) / c), int((x - R.x0) / c)
            return 0 <= i < R.height and 0 <= j < R.width and bool(m[i, j])
        return at

    # 1. managed features
    managed = np.zeros_like(W)
    courts = np.zeros_like(W)
    for f in features:
        if "ring" not in f or f["kind"] not in MANAGED_KINDS:
            continue
        m = R.fill([[f["ring"]]]) & W
        managed |= m
        if f["kind"] == "pitch":
            courts |= m
    managed = ndi.binary_dilation(managed, iterations=_cells(1, R)) & W
    # 2. the tennis fence: each group of courts (within 20 m of each other) as one closed block
    groups, n = ndi.label(ndi.binary_dilation(courts, iterations=_cells(10, R)))
    fenced = np.zeros_like(W)
    for i in range(1, n + 1):
        grown = ndi.binary_dilation((groups == i) & courts, iterations=_cells(rules.court_fence_m, R))
        fenced |= ndi.binary_closing(grown, iterations=_cells(4, R), border_value=0)
    fenced &= W
    # 3. what the paths reach
    park_paths, _ = paths_from_the_park(ways, inside(W), inside(RET))
    ramp_strip = ndi.binary_dilation(RET, iterations=_cells(2, R)) | _line_mask(R, ramp_lines, 4.0)
    walls = [w["pts"] for w in ways if w["kind"] == "retaining_wall"]
    slope = slope_at(X, Y)
    walkable = (slope <= rules.max_slope_deg) & ~ramp_strip & ~_line_mask(R, walls, 0.75) & ~fenced & W
    seed = _line_mask(R, park_paths, 1.0) & W & ~ramp_strip
    reached = seed.copy()
    step = ndi.generate_binary_structure(2, 1)
    for _ in range(_cells(rules.reach_m, R)):
        reached = ndi.binary_dilation(reached, step) & (walkable | seed)
    # 4. pockets between the cut pieces
    first = (managed | fenced | reached) & W & ~RET
    cut = (ndi.binary_closing(first, iterations=_cells(rules.close_m, R)) | first) & W & ~RET
    # 5. Amtrak's corridor
    rail = rail_corridor(R, rails, slope > rules.max_slope_deg, W & ~RET & ~ramp_strip, rules) & ~cut
    keep = ndi.binary_opening(W & ~cut & ~rail, iterations=_cells(rules.open_m, R)) | RET
    pieces, n = ndi.label(keep)
    keep = np.isin(pieces, list(set(np.unique(pieces[RET])) - {0}))

    a = c * c
    areas = {"wedge": W.sum() * a,
             "featuresAndFence": ((managed | fenced) & ~RET).sum() * a,
             "pathReached": (reached & ~managed & ~fenced & ~RET).sum() * a,
             "pockets": (cut & ~first).sum() * a,
             "railCorridor": rail.sum() * a,
             "slivers": (W & ~cut & ~rail & ~keep).sum() * a,
             "kept": keep.sum() * a}
    return EditableArea(outline_rings(keep, R, rules), {k: round(float(v)) for k, v in areas.items()})


def outline_rings(mask: np.ndarray, R: Raster, rules: Rules = Rules()) -> list[list[list[float]]]:
    """The mask's outlines in local metres (outer rings counter-clockwise, holes clockwise), each traced along the cell
    edges, simplified to rules.simplify_m and rounded by rules.round_passes of corner cutting (no cut longer than
    rules.round_m); rings under 25 m² are dropped."""
    rings = []
    for ring in trace_outlines(mask):
        if abs(signed_area(ring)) * R.cell ** 2 < 25:
            continue
        local = np.column_stack([R.x0 + ring[:, 0] * R.cell, R.y0 + ring[:, 1] * R.cell])
        smooth = round_ring(simplify_ring(local, rules.simplify_m), rules.round_passes, rules.round_m)
        rings.append([[round(float(x), 2), round(float(y), 2)] for x, y in smooth])
    return rings


def slope_from_dem(heights_json: dict, heights: np.ndarray, origin=ORIGIN):
    """slope_at(X, Y) in degrees from the inner 1 m grid (north row first), nearest cell."""
    w, s, e, n = heights_json["bbox"]
    (x0, y0), (x1, y1) = local_xy(s, w, origin), local_xy(n, e, origin)
    ce, cn = (x1 - x0) / heights_json["width"], (y1 - y0) / heights_json["height"]
    gy, gx = np.gradient(heights.astype(float), cn, ce)
    slope = np.degrees(np.arctan(np.hypot(gx, gy)))

    def at(X: np.ndarray, Y: np.ndarray) -> np.ndarray:
        cols = np.clip(((X - x0) / ce).astype(int), 0, heights_json["width"] - 1)
        rows = np.clip(((y1 - Y) / cn).astype(int), 0, heights_json["height"] - 1)
        return slope[rows, cols]
    return at


def polygons_lon_lat(rings: list, origin=ORIGIN) -> list:
    """Rings (outer counter-clockwise, holes clockwise) as GeoJSON MultiPolygon coordinates, each hole under its outer."""
    from measure_in_local_metres import point_in_polygons
    outers = [r for r in rings if signed_area(np.array(r)) > 0]
    holes = [r for r in rings if signed_area(np.array(r)) < 0]
    polys = [[o] for o in sorted(outers, key=lambda r: -signed_area(np.array(r)))]
    for h in holes:
        home = next((p for p in polys if point_in_polygons(tuple(h[0]), [p[0]])), None)
        if home:
            home.append(h)
    ll = lambda r: [[round(v, 7) for v in lon_lat_of(x, y, origin)] for x, y in r + [r[0]]]
    return [[ll(r) for r in p] for p in polys]


def main() -> None:
    doc = json.loads(RESEARCH_FILE.read_text())
    wedge = easement_from_research(RESEARCH_FILE, ORIGIN, "wedge")
    returned = easement_from_research(RESEARCH_FILE, ORIGIN, "returned")
    if not wedge or not returned:
        raise SystemExit("easement.geojson needs its 'wedge' and 'returned' features")
    streets = json.loads((DATA / "streets.json").read_text())
    site = json.loads((DATA / "site.json").read_text())
    hj = json.loads((DATA / "heights.json").read_text())
    heights = np.fromfile(DATA / hj["heightsFile"], dtype=np.float32).reshape(hj["height"], hj["width"])
    ramp_lines = [[local_xy(lat, lon, ORIGIN) for lat, lon in pts] for pts in RAMP_WAYS.values()]
    rules = Rules()
    out = editable_area(wedge, returned, streets["ways"], site["features"], ramp_lines, slope_from_dem(hj, heights), rules,
                        rails=site.get("rails", []))
    coords = polygons_lon_lat(out.rings)
    geometry = {"type": "Polygon", "coordinates": coords[0]} if len(coords) == 1 else {"type": "MultiPolygon", "coordinates": coords}
    props = {
        "kind": "editable",
        "name": "Exit 12N editable area",
        "sources": ("The 'wedge' feature (Eric's bounds, 2026-10-24) less, on 2026-11-01 (Eric: not the tennis courts, the "
                    "pollinator meadow or the parkland the park's paths reach): OpenStreetMap's pitches, playgrounds, gardens "
                    "and meadows in site.json (the W 119th St tennis courts with their fence, the Pollinator Meadow, the 117th "
                    "St playground); the ground within 45 m walk of a footway, path or steps reached from Riverside Drive or "
                    "the park's own network (streets.json) over slopes of 27 degrees or less on the 1 m 3DEP DEM, never across "
                    "the ramp, a retaining wall or the tennis fence; and the pockets between them; and, on 2026-11-01 (Eric: the "
                    "Amtrak rails out of the blue), Amtrak's tracks in the open cut and on the viaduct (site.json's rails) "
                    "6 m each side with the cut's slopes over 27 degrees within 20 m of them. Built by "
                    "10-fetch-the-ground/45-draw-the-editable-area.py; see easement.md"),
        "areaM2": out.areas["kept"],
        "cutM2": {k: v for k, v in out.areas.items() if k not in ("wedge", "kept")},
        "rules": {k: getattr(rules, k) for k in rules.__dataclass_fields__},
        "built": date.today().isoformat(),
    }
    for f in doc["features"]:
        if f["properties"].get("kind") == "editable":
            f["properties"], f["geometry"] = props, geometry
    RESEARCH_FILE.write_text(json.dumps(doc, indent=1))
    print(json.dumps(out.areas), f"{len(out.rings)} ring(s), {sum(len(r) for r in out.rings)} vertices")


if __name__ == "__main__":
    main()
