import math

import numpy as np
import pytest
from measure_in_local_metres import (ORIGIN, US_FT_M, Frame, box_around, box_of, distance_to_ring, ft_to_m, grid_size_for, local_xy,
                                     round_ring, signed_area)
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


def test_rounding_cuts_every_corner_of_a_square_by_a_quarter_including_the_closing_one():
    square = np.array([[0, 0], [1, 0], [1, 1], [0, 1]], float)
    once = round_ring(square, 1)
    assert len(once) == 8
    assert signed_area(once) == pytest.approx(7 / 8)               # four corner triangles of 1/32 each
    assert not any((once == c).all(axis=1).any() for c in square)  # no corner survives, the first one included
    assert once[0].tolist() == [0.25, 0.0] and once[-1].tolist() == [0.0, 0.25]   # the ring closes across (0, 0)
    twice = round_ring(square, 2)
    # the octagon's corners are cut a quarter of their shorter edge (sqrt 2 / 4) back on both sides: 8 cuts of sqrt 2 / 512
    assert len(twice) == 16 and signed_area(twice) == pytest.approx(7 / 8 - math.sqrt(2) / 64)


def test_rounding_never_cuts_a_corner_further_back_than_asked():
    long = np.array([[0, 0], [100, 0], [100, 10], [0, 10]], float)
    once = round_ring(long, 1, max_cut=2.0)
    assert once[:2].tolist() == [[2.0, 0.0], [98.0, 0.0]]          # the long edge keeps its line to 2 m of each end
    assert signed_area(once) == pytest.approx(1000 - 4 * 2.0)      # four corner triangles of 2 by 2 m
