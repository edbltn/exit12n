import math

import numpy as np
from read_the_site import FlatDEM
from shape_the_items import FLOOR, LID, WALL, pad, stair_or_ramp, strip, triangulate

SLOPE = FlatDEM(lambda x, y: 0.2 * x)          # rises 1 m every 5 m east


def area(t):
    a, b = t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]
    return float(np.sum(np.abs(a[:, 0] * b[:, 1] - a[:, 1] * b[:, 0])) / 2)


def test_a_concave_ring_is_triangulated_to_its_area_and_split_to_the_step():
    ring = [(0, 0), (10, 0), (10, 10), (5, 3), (0, 10)]
    t = triangulate(ring, step=2.0)
    assert math.isclose(area(t), 100 - 35, rel_tol=1e-9)        # the notch takes 35 m²
    edges = np.linalg.norm(t - np.roll(t, 1, axis=1), axis=-1)
    assert edges.max() <= 2.0 + 1e-9


def test_a_court_on_a_slope_is_level_with_a_fill_face_down_to_the_low_side():
    ring = [(0, 0), (20, 0), (20, 10), (0, 10)]
    s = pad(ring, SLOPE, "court", (0, 0, 255), height=3.0, level="median", lift=0.0)
    floor = s.tris[s.kinds == FLOOR]
    assert np.ptp(floor[..., 2]) < 1e-9
    level = floor[0, 0, 2]
    assert 1.5 < level < 2.5                                   # the median of ground from 0 to 4 m
    walls = s.tris[s.kinds == WALL]
    assert math.isclose(walls[..., 2].min(), 0.0, abs_tol=1e-6)  # the fill face reaches the ground at the west edge
    assert math.isclose(walls[..., 2].max(), level + 3.0)        # the fence stands 3 m above the court


def test_a_meadow_drapes_on_the_ground_inside_its_edges_too():
    hump = FlatDEM(lambda x, y: np.maximum(0, 3 - np.hypot(x - 10, y - 10) / 2))
    s = pad([(0, 0), (20, 0), (20, 20), (0, 20)], hump, "meadow", (0, 255, 0), height=1.0, lift=0.05, lid=True)
    floor = s.tris[s.kinds == FLOOR].reshape(-1, 3)
    assert np.allclose(floor[:, 2], hump.at(floor[:, 0], floor[:, 1]) + 0.05)
    assert floor[:, 2].max() > 2.0                               # interior vertices climb the hump
    lid = s.tris[s.kinds == LID].reshape(-1, 3)
    assert np.allclose(lid[:, 2], hump.at(lid[:, 0], lid[:, 1]) + 1.05)


def test_a_strip_keeps_its_width_and_follows_the_ground():
    line = np.column_stack([np.linspace(0, 30, 31), np.zeros(31)])
    s = strip(line, SLOPE, "path", (1, 1, 1), width=3.0, lift=0.05)
    floor = s.tris[s.kinds == FLOOR].reshape(-1, 3)
    assert np.allclose(np.abs(floor[:, 1]), 1.5)
    assert np.allclose(floor[:, 2], 0.2 * floor[:, 0] + 0.05)


def test_a_stair_runs_eleven_inches_per_seven_of_rise_and_a_ramp_one_in_twelve_with_landings():
    flat = FlatDEM()
    st = stair_or_ramp((0, 0), (100, 0), flat, "stair", (1, 1, 1), z_top=6.0, kind="stair")
    assert abs(st.notes["run"] - 6.0 * 11 / 7) < 0.6
    rp = stair_or_ramp((0, 0), (0, 200), flat, "ramp", (1, 1, 1), z_top=6.0, kind="ramp")
    slope_run = 6.0 * 12
    landings = math.floor(slope_run / 9.1) * 1.5
    assert abs(rp.notes["run"] - (slope_run + landings)) < 2.0
    assert math.isclose(rp.notes["rise"], 6.0, abs_tol=0.1)
