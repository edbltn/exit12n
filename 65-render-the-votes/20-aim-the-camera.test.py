import math

import numpy as np
from aim_the_camera import Cam, clip_line
from read_the_site import FlatDEM


def cam(heading=0.0, vfov=90.0, W=1456, H=839, **kw):
    return Cam(0, 0, heading, vfov, W=W, H=H, dem=FlatDEM(), **kw)


def test_the_link_y_is_the_vertical_field_of_view():
    c = cam()
    assert math.isclose(c.f, 419.5)
    assert math.isclose(c.hfov, 2 * math.degrees(math.atan(728 / 419.5)))   # 120° across 1456 px
    # a far point 10° right of the heading moves f·tan 10° from the centre
    uv, _ = c.project([[1000 * math.sin(math.radians(10)), 1000 * math.cos(math.radians(10)), c.z]])
    assert math.isclose(uv[0, 0] - 728, 419.5 * math.tan(math.radians(10)), abs_tol=1e-6)


def test_heading_is_clockwise_from_north_and_up_is_up():
    c = cam(heading=90)
    uv, d = c.project([[50, 0, c.z], [50, 0, c.z + 5], [0, -50, c.z]])
    assert np.allclose(uv[0], [728, 419.5]) and math.isclose(d[0], 50)
    assert uv[1, 1] < 419.5          # above the eye is higher in the frame
    assert d[2] < 1e-9               # south is beside the camera, not in front of it


def test_cropping_to_three_by_two_keeps_the_focal_length():
    c = cam(vfov=50)
    f = c.f
    c.W = 1258
    uv, _ = c.project([[0, 100, c.z]])
    assert c.f == f and np.allclose(uv[0], [629, 419.5])


def test_the_centre_ray_is_the_view_direction():
    c = cam(heading=30, tilt=100)
    r = c.rays()
    mid = r[419, 727] + r[419, 728]        # row 419 is v = 419.5 = H/2; the centre falls between columns 727 and 728
    assert np.allclose(mid / np.linalg.norm(mid), c.R[2], atol=1e-6)


def test_a_line_from_behind_the_camera_is_cut_at_the_near_plane_not_at_its_next_vertex():
    c = cam()
    line = np.array([[1.0, -20.0, 0.0], [1.0, 40.0, 0.0]])   # one long segment along the ground, starting behind
    segs = clip_line(c, line, near=1.0)
    assert len(segs) == 1
    u, v = segs[0][0]
    # the cut point is 1 m ahead on the ground: 2.5 m below the eye, f·2.5/1 below the centre (far off the bottom)
    assert math.isclose(v, 419.5 + 419.5 * 2.5, rel_tol=1e-6)
