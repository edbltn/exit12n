import math

import numpy as np
from aim_the_camera import Cam
from draw_the_zoning_sketch import draw_sketch, rasterize, terrain_depth, visible_mask
from read_the_site import FlatDEM
from shape_the_items import pad, strip

FLAT = FlatDEM()
RIDGE = FlatDEM(lambda x, y: np.where((y > 40) & (y < 45), 8.0, 0.0))      # an 8 m wall of ground 40 m ahead


def cam(dem, vfov=60):
    c = Cam(0, 0, 0, vfov, W=600, H=400, dem=dem)
    return c


def box(y, dem, color=(255, 0, 0), h=4.0, label="box"):
    return pad([(-5, y), (5, y), (5, y + 10), (-5, y + 10)], dem, label, color, height=h, level="median", lid=True)


def test_the_ground_depth_on_flat_ground_matches_the_pinhole():
    c = cam(FLAT)
    g = terrain_depth(c, FLAT, scale=1)
    for v in (250, 300, 390):
        expected = c.f * 2.5 / (v + 0.5 - c.H / 2)      # depth to the ground seen at row v by a level camera 2.5 m up
        assert abs(g[v, 300] - expected) < 0.25 + 0.01 * expected
    assert np.isinf(g[150, 300])                          # above the horizon: sky


def test_a_box_behind_a_ridge_is_hidden_and_shows_without_the_ridge():
    for dem, hidden in ((RIDGE, True), (FLAT, False)):
        c = cam(dem)
        s = box(70, dem)
        b = rasterize(c, [s])
        vis = visible_mask(b, terrain_depth(c, dem))
        assert ((b.sid == 0) & vis).sum() == 0 if hidden else ((b.sid == 0) & vis).sum() > 500


def test_the_nearer_item_wins_whatever_order_they_come_in():
    c = cam(FLAT)
    near, far = box(20, FLAT, (255, 0, 0), label="near"), box(40, FLAT, (0, 0, 255), h=8, label="far")
    for order in ([near, far], [far, near]):
        b = rasterize(c, order)
        centre = b.sid[int(c.H / 2 + 5), 300]                # just under the horizon, where both boxes overlap
        assert order[centre].label == "near"


def test_a_strip_from_behind_the_camera_fills_the_bottom_of_the_frame():
    c = cam(FLAT)
    line = np.column_stack([np.zeros(80), np.linspace(-20, 60, 80)])
    s = strip(line, FLAT, "path", (0, 200, 0), width=4.0)
    b = rasterize(c, [s])
    assert b.sid[c.H - 1, 300] == 0 and b.sid[c.H - 1, 5] == -1
    sk = draw_sketch(c, [s])
    # the nearest pixel is the frame's bottom row, on the path 5 cm above the ground: f·2.45 / 199.5 ahead
    assert sk.report[0]["visible_px"] > 1000 and math.isclose(sk.report[0]["nearest_m"], c.f * 2.45 / 199.5, abs_tol=0.05)


def test_the_report_says_whether_ground_or_another_item_hides_a_solid():
    c = cam(FLAT)
    near, far = box(20, FLAT, (255, 0, 0), h=12, label="near"), box(40, FLAT, (0, 0, 255), h=4, label="far")
    rep = {r["label"]: r for r in draw_sketch(c, [near, far]).report}
    assert rep["far"]["visible_px"] < 0.05 * rep["far"]["in_frame_px"] and rep["far"]["behind_items_px"] > 0
    c2 = cam(RIDGE)
    rep2 = {r["label"]: r for r in draw_sketch(c2, [box(70, RIDGE, label="past the ridge")]).report}
    assert rep2["past the ridge"]["visible_px"] == 0 and rep2["past the ridge"]["behind_ground_px"] > 0
