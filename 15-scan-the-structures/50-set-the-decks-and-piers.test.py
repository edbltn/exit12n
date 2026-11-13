import numpy as np
from set_the_decks_and_piers import deck_heights


def test_deck_height_follows_elevation_points_along_the_structure():
    ring = [(0, 0), (100, 0), (100, 10), (0, 10)]
    pts = [(5, 5, 10.0), (95, 5, 20.0)]
    z, source = deck_heights(ring, pts, dsm_median=None)
    assert source == "elevation-points"
    assert abs(z[0] - z[3]) < 1e-6 and abs(z[1] - z[2]) < 1e-6
    assert abs(z[0] - 10.0) < 1e-6 and abs(z[1] - 20.0) < 1e-6  # clamped beyond the end points
    mid = deck_heights([(50, 0), (50, 10)], pts, dsm_median=None)[0]
    assert abs(mid[0] - 15.0) < 1e-6


def test_deck_height_falls_back_to_the_surface_model():
    ring = [(0, 0), (10, 0), (10, 10), (0, 10)]
    z, source = deck_heights(ring, [(5, 5, 12.0)], dsm_median=18.3)
    assert source == "dsm-median"
    assert np.allclose(z, 18.0)


def test_a_deck_with_no_height_is_left_out_so_the_file_is_json():
    from set_the_decks_and_piers import drop_unheighted
    ok = {"kind": "bridge", "zSource": "elevation-points", "z": [8.8, 8.8]}
    nan = {"kind": "bridge", "zSource": "none", "z": [float("nan"), float("nan")]}
    half = {"kind": "bridge", "zSource": "dsm-median", "z": [3.0, float("nan")]}
    kept, dropped = drop_unheighted([ok, nan, half])
    assert kept == [ok] and dropped == 2
