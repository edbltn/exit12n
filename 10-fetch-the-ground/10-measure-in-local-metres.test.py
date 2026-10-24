import math

import numpy as np
from measure_in_local_metres import ORIGIN, US_FT_M, Frame, box_around, box_of, distance_to_ring, ft_to_m, grid_size_for, local_xy
from read_the_sources import RAMP_WAYS


def test_box_around_is_square_in_metres():
    b = box_around(40.81765, -73.961037, 400)
    north_m = (b.north - b.south) * 111_320
    east_m = (b.east - b.west) * 111_320 * np.cos(np.radians(40.81765))
    assert abs(north_m - 800) < 1
    assert abs(east_m - 800) < 1
    assert b.west < -73.961037 < b.east and b.south < 40.81765 < b.north


def test_grid_size_gives_degree_square_cells_one_metre_north_south():
    b = box_around(40.81765, -73.961037, 400)
    w, h = grid_size_for(b, cell_m=1.0)
    assert h == 800
    assert 1050 <= w <= 1064  # 800 / cos(40.8°)


def test_inner_box_covers_the_whole_ramp_plus_the_radius():
    pts = [pt for pts in RAMP_WAYS.values() for pt in pts]
    inner = box_of(pts).expanded(250 + 40)
    for lat, lon in pts:
        assert inner.south < lat < inner.north and inner.west < lon < inner.east
    # the southern end of the off-ramp (40.8106) sits ~790 m south of the Exit 12N point
    x, y = local_xy(40.810562, -73.967223, (40.81765, -73.961037))
    assert -800 < y < -780 and -530 < x < -510


def test_feet_to_metres_uses_the_us_survey_foot():
    assert US_FT_M == 1200 / 3937
    assert ft_to_m(3937.0) == 1200.0
    assert abs(ft_to_m(100.0) - 30.48006096) < 1e-9
    assert np.allclose(ft_to_m(np.array([0.0, 1.0])), [0.0, 0.3048006096])


def test_epsg2263_to_local_metres_at_the_projection_origin():
    # NAD83 / New York Long Island (ftUS): false easting 984250 ftUS (300000 m), false northing 0 at 40°10'N 74°W.
    # That point is NAD83(2011); in WGS84, the frame of every other step, it lies about 0.9 m further north.
    f = Frame(ORIGIN)
    x, y = f.from_2263(np.array([984250.0]), np.array([0.0]))
    lat, lon = 40 + 10 / 60, -74.0
    ex = (lon - ORIGIN[1]) * 111_320 * math.cos(math.radians(ORIGIN[0]))
    ey = (lat - ORIGIN[0]) * 111_320
    # NAD83(2011) -> WGS 84 (G2139): about 0.12 m west and 0.91 m north here (0.93 m north in the study area)
    assert abs((x[0] - ex) - (-0.12)) < 0.05
    assert abs((y[0] - ey) - 0.91) < 0.05


def test_local_metres_round_trip_through_state_plane_feet():
    f = Frame(ORIGIN)
    lon, lat = f.to_lonlat(np.array([0.0, 500.0]), np.array([0.0, -800.0]))
    X, Y = f.to_2263(lon, lat)
    x, y = f.from_2263(X, Y)
    assert np.allclose(x, [0, 500], atol=1e-3) and np.allclose(y, [0, -800], atol=1e-3)


def test_tile_fit_projection_matches_pyproj_within_a_centimetre():
    f = Frame(ORIGIN)
    fit = f.tile_fit_2263(995000, 235000, 997500, 237500)
    rng = np.random.default_rng(1)
    X = rng.uniform(995000, 997500, 500)
    Y = rng.uniform(235000, 237500, 500)
    ax, ay = fit(X, Y)
    px, py = f.from_2263(X, Y)
    assert np.abs(ax - px).max() < 0.01 and np.abs(ay - py).max() < 0.01


def test_distance_to_ring_is_zero_inside_and_edge_distance_outside():
    ring = [(0, 0), (10, 0), (10, 10), (0, 10)]
    d = distance_to_ring(np.array([5.0, 13.0, -3.0]), np.array([5.0, 5.0, -4.0]), ring)
    assert np.allclose(d, [0.0, 3.0, 5.0])
