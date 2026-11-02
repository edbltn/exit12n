import json
from pathlib import Path

import numpy as np
import pytest
from draw_the_editable_area import Rules, editable_area, outline_rings, paths_from_the_park, polygons_lon_lat, slope_from_dem
from draw_the_study_areas import RESEARCH_FILE, Raster, easement_from_research
from measure_in_local_metres import ORIGIN, local_xy, point_in_ring, signed_area
from read_the_sources import RAMP_WAYS

DATA = Path(__file__).resolve().parent / "data"


def inside(rings, x, y) -> bool:
    """Even-odd over all the rings, the way region.json's readers take them."""
    return sum(bool(point_in_ring(np.array([x]), np.array([y]), np.array(r))[0]) for r in rings) % 2 == 1


def rect(x0, y0, x1, y1):
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]


def way(id_, kind, pts, nodes):
    return {"id": id_, "kind": kind, "pts": pts, "nodes": nodes}


# A 100 by 200 m wedge with the ramp's land down x 20..30 (the parkway side west of it), a cut face x 30..40 east of
# the ramp, a park path coming in from the east at y 100 and turning north at x 60, a desire path off the ramp on the
# west side, and a tennis court in the far south-east corner, beyond the path's reach.
WEDGE = [rect(0, 0, 100, 200)]
RETURNED = [rect(20, 0, 30, 200)]
RAMP = [[(25, -10), (25, 210)]]
WAYS = [
    way(1, "footway", [[120, 100], [60, 100], [60, 180]], [1, 2, 3]),     # from Riverside Drive into the park
    way(2, "footway", [[25, 50], [10, 50]], [10, 11]),                    # off the ramp's pavement only
    way(3, "retaining_wall", [[0, 0], [0, 1]], [20, 21]),
]
FEATURES = [{"kind": "pitch", "name": None, "ring": rect(70, 10, 90, 30)}]


def slope(X, Y):
    return np.where((X >= 30) & (X <= 40), 40.0, 5.0)


@pytest.fixture(scope="module")
def area():
    return editable_area(WEDGE, RETURNED, WAYS, FEATURES, RAMP, slope)


def test_only_paths_reached_from_outside_the_wedge_count():
    in_wedge = lambda x, y: 0 <= x <= 100 and 0 <= y <= 200
    on_ramp = lambda x, y: 20 <= x <= 30
    park, rest = paths_from_the_park(WAYS, in_wedge, on_ramp)
    assert [[120, 100], [60, 100]] in park and [[60, 100], [60, 180]] in park
    assert rest == [[[25, 50], [10, 50]]]


def test_the_ramp_and_its_cut_face_stay_the_parkland_the_path_serves_goes(area):
    rings = area.rings
    assert inside(rings, 25, 100)          # the ramp's own land
    assert inside(rings, 10, 50)           # the parkway side, reached only off the ramp
    assert inside(rings, 35, 100)          # the cut face beside the ramp: too steep to be lawn
    assert not inside(rings, 70, 120)      # beside the park path
    assert not inside(rings, 95, 190)      # still within 45 m of it
    assert inside(rings, 60, 5)            # more than 45 m from any path: left to the ramp
    assert not inside(rings, 80, 20)       # the tennis court and its fence
    assert area.areas["kept"] + sum(area.areas[k] for k in ("featuresAndFence", "pathReached", "pockets", "slivers")) \
        == pytest.approx(area.areas["wedge"], abs=5)


def test_holes_go_under_their_outer_ring_in_lon_lat():
    outer, hole = rect(0, 0, 10, 10), rect(4, 4, 6, 6)[::-1]
    coords = polygons_lon_lat([outer, hole])
    assert len(coords) == 1 and len(coords[0]) == 2 and coords[0][0][0] == coords[0][0][-1]


@pytest.mark.skipif(not (DATA / "streets.json").exists() or not (DATA / "heights.json").exists(), reason="run 10-fetch-the-ground first")
def test_the_tennis_courts_the_meadow_and_the_south_lawns_are_out_the_ramp_is_in():
    editable = easement_from_research(RESEARCH_FILE, ORIGIN, "editable")
    assert editable and easement_from_research(RESEARCH_FILE, ORIGIN, "wedge")
    assert not inside(editable, -366.7, -649.6)    # a W 119th St tennis court
    assert not inside(editable, -325.0, -520.0)    # the Pollinator Meadow
    assert not inside(editable, -380.0, -760.0)    # the lawns and paths south of the courts
    for lat, lon in RAMP_WAYS[5669370][3:20]:       # the closed ramp's centreline, gore to St Clair Place
        assert inside(editable, *local_xy(lat, lon, ORIGIN))


def test_slope_reads_the_dem_north_row_first():
    hj = {"bbox": [ORIGIN[1], ORIGIN[0], ORIGIN[1] + 0.0001, ORIGIN[0] + 0.0001], "width": 4, "height": 4}
    rise = np.repeat(np.arange(4, dtype=np.float32)[::-1, None], 4, axis=1) * 10   # north row highest
    at = slope_from_dem(hj, rise)
    assert float(at(np.array([3.0]), np.array([5.0]))[0]) > 45


def turns_deg(ring) -> np.ndarray:
    """How far the outline turns at each vertex, in degrees (0 = straight on)."""
    r = np.asarray(ring, float)
    a, b = r - np.roll(r, 1, axis=0), np.roll(r, -1, axis=0) - r
    return np.degrees(np.abs(np.arctan2(a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0], (a * b).sum(axis=1))))


def crossings(ring) -> int:
    """Pairs of non-adjacent edges of a closed ring that cross."""
    r = np.asarray(ring, float)
    p, q = r, np.roll(r, -1, axis=0)
    n = len(r)
    cross = lambda o, a, b: (a[..., 0] - o[..., 0]) * (b[..., 1] - o[..., 1]) - (a[..., 1] - o[..., 1]) * (b[..., 0] - o[..., 0])
    P, Q = p[:, None], q[:, None]
    d1, d2 = cross(P, Q, p[None]), cross(P, Q, q[None])
    d3, d4 = cross(p[None], q[None], P), cross(p[None], q[None], Q)
    hit = (d1 * d2 < 0) & (d3 * d4 < 0)
    i, j = np.nonzero(np.triu(hit, 2))
    return int(((j - i) % n != n - 1).sum())


@pytest.mark.parametrize("stair_m, within_m", [(0.5, 0.3), (1.0, 0.6)])   # the raster's own cells; the 1 m DEM's slope
def test_a_staircase_mask_comes_out_on_its_straight_edge_and_never_steps_back(stair_m, within_m):
    # 100 by 60 m at 0.5 m, filled below the line y = 20 + x / 3 (sampled on stair_m cells) between x 5 and 95 and
    # above y 5, like the traced edge along the Drive: a riser every 3 stair cells
    R = Raster(0.0, 0.0, 0.5, 200, 120)
    X, Y = R.centres()
    bx, by = (np.floor(X / stair_m) + 0.5) * stair_m, (np.floor(Y / stair_m) + 0.5) * stair_m
    mask = (by < 20 + bx / 3) & (X > 5) & (X < 95) & (Y > 5)
    rings = outline_rings(mask, R, Rules())
    assert len(rings) == 1
    ring = np.array(rings[0])
    line = np.concatenate([np.linspace(p, q, 2 + int(np.hypot(*(q - p)) / 0.25), endpoint=False)
                           for p, q in zip(ring, np.roll(ring, -1, axis=0))])   # every 0.25 m
    edge = line[(line[:, 0] > 10) & (line[:, 0] < 90) & (line[:, 1] > 10)]   # the drawn line along the stair, sampled
    assert len(edge) >= 20
    off = np.abs(edge[:, 1] - 20 - edge[:, 0] / 3) / np.hypot(1, 1 / 3)
    assert off.max() <= within_m                                 # on the straight edge all the way along
    along = edge @ np.array([3.0, 1.0]) / np.hypot(3, 1)
    assert (np.diff(along) < 0).all()                            # one way along it (counter-clockwise: westward), never back
    assert turns_deg(ring).max() < 46                            # no stair's right angle left; the box's corners rounded


@pytest.mark.skipif(not (DATA / "streets.json").exists() or not (DATA / "heights.json").exists(), reason="run 10-fetch-the-ground first")
def test_the_drawn_line_is_smooth_simple_and_holds_the_kept_area():
    doc = json.loads(RESEARCH_FILE.read_text())
    props = next(f["properties"] for f in doc["features"] if f["properties"]["kind"] == "editable")
    rings = easement_from_research(RESEARCH_FILE, ORIGIN, "editable")
    drawn = sum(signed_area(np.array(r)) for r in rings)
    assert drawn == pytest.approx(props["areaM2"], rel=0.02)    # the line holds the raster's kept area within 2 %
    for r in rings:
        assert crossings(r) == 0
        assert turns_deg(r).max() < 46                           # no stair or tooth left: every corner is rounded


# The Amtrak line in the same wedge: an open cut down x 5 on the parkway side (west of the ramp's land), its tunnel
# carrying on under the east half (Eric, 2026-11-01: "make that area not be highlighted by blue")
RAILS = [{"cover": "open", "pts": [[5, -10], [5, 120]]}, {"cover": "bridge", "pts": [[5, 120], [5, 210]]},
         {"cover": "tunnel", "pts": [[45, -10], [45, 210]]}]


def test_the_open_rail_corridor_leaves_the_editable_area_the_tunnel_does_not():
    out = editable_area(WEDGE, RETURNED, WAYS, FEATURES, RAMP, slope, rails=RAILS)
    rings = out.rings
    for y in (30, 100, 170):
        assert not inside(rings, 5, y)         # on the tracks (the open cut, then the viaduct)
        assert not inside(rings, 9.5, y)       # within 6 m of them
        assert inside(rings, 15, y)            # beyond, still beside the ramp
    assert inside(rings, 25, 100)              # the ramp's own land stays
    assert inside(rings, 35, 100)              # over the tunnel's course (x 45 is path-reached): not cut
    assert out.areas["railCorridor"] == pytest.approx(12 * 200 - 1 * 200, rel=0.1)   # x -1..11 less the wedge's x < 0
    assert out.areas["kept"] + sum(out.areas[k] for k in ("featuresAndFence", "pathReached", "pockets", "railCorridor", "slivers")) \
        == pytest.approx(out.areas["wedge"], abs=5)


def test_the_rail_cuts_steep_slopes_go_with_it_up_to_their_top():
    # a cut face 8 m wide beside the tracks (x 11..19) is the cut's slope; the steep face beside the ramp (x 30..40) is not
    steep = lambda X, Y: np.where(((X >= 11) & (X <= 19)) | ((X >= 30) & (X <= 40)), 40.0, 5.0)
    out = editable_area(WEDGE, RETURNED, WAYS, FEATURES, RAMP, steep, rails=RAILS[:1])
    assert not inside(out.rings, 15, 60)       # the cut's slope, joined to the corridor
    assert inside(out.rings, 35, 60)           # the ramp's own cut face, across the ramp, stays
    assert inside(out.rings, 25, 60)


@pytest.mark.skipif(not (DATA / "site.json").exists(), reason="run 10-fetch-the-ground first")
def test_the_amtrak_cut_beside_the_parkway_is_out_of_the_drawn_area():
    site = json.loads((DATA / "site.json").read_text())
    rails = [r for r in site.get("rails", []) if r["cover"] != "tunnel" and r["operator"] == "Amtrak"]
    assert rails, "site.json has no Amtrak rails: re-gather the site"
    editable, wedge = (easement_from_research(RESEARCH_FILE, ORIGIN, k) for k in ("editable", "wedge"))
    on_track = [p for r in rails for p in r["pts"] if inside(wedge, *p)]
    assert on_track, "no Amtrak vertex in the wedge"
    assert not any(inside(editable, *p) for p in on_track)
