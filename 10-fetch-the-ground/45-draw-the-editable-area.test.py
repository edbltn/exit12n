import json
from pathlib import Path

import numpy as np
import pytest
from draw_the_editable_area import editable_area, paths_from_the_park, polygons_lon_lat, slope_from_dem
from draw_the_study_areas import RESEARCH_FILE, easement_from_research
from measure_in_local_metres import ORIGIN, local_xy, point_in_ring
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
