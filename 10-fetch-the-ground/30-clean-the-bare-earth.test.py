import numpy as np
from clean_the_bare_earth import despike, fill_nodata, fill_water, footprint_mask, relax_under
from measure_in_local_metres import box_around


def test_fill_nodata_fills_from_valid_neighbours():
    a = np.array([[1.0, np.nan, 3.0], [np.nan, np.nan, np.nan], [7.0, 8.0, 9.0]], dtype=np.float32)
    out = fill_nodata(a)
    assert not np.isnan(out).any()
    assert out[0, 0] == 1.0 and out[2, 2] == 9.0
    assert 1.0 <= out[0, 1] <= 3.0  # filled from its valid neighbours


def test_despike_removes_thin_ridges_and_compact_plateaus_but_keeps_a_wall():
    a = np.zeros((80, 80), dtype=np.float32)
    a[:, 40:] = 10.0                      # a real retaining wall: a 10 m step
    a[20, 5:30] = 8.0                     # a one-cell ridge (building-edge rim)
    a[50:60, 5:20] = 9.0                  # a 10×15 building fragment
    a[65, 10] = -6.0                      # a one-cell pit
    out, counts = despike(a)
    assert out[10, 39] == 0.0 and out[10, 41] == 10.0     # wall kept, both sides
    assert out[20, 5:30].max() < 0.5                      # ridge gone
    assert out[50:60, 5:20].max() < 0.5                   # plateau gone
    assert out[65, 10] > -0.5                             # pit gone
    assert counts["ridge"] >= 25 and counts["plateau"] >= 150 and counts["pit"] >= 1


def test_buildings_are_relaxed_to_the_slope_between_their_sides():
    # ground rises 0 → 20 m west to east; a building block carries a 30 m roof fragment.
    a = np.tile(np.linspace(0, 20, 60, dtype=np.float32), (40, 1))
    mask = np.zeros_like(a, dtype=bool); mask[10:30, 20:40] = True
    a[mask] = 30.0
    out = relax_under(a, mask, iterations=600)
    inside = out[10:30, 20:40]
    expected = np.tile(np.linspace(0, 20, 60, dtype=np.float32), (40, 1))[10:30, 20:40]
    assert np.abs(inside - expected).max() < 0.5          # the slope continues under the building
    assert np.array_equal(out[~mask], a[~mask])            # nothing outside changed


def test_footprint_mask_rasterizes_polygons_with_holes():
    b = box_around(40.0, -74.0, 50)
    outer = [[b.west + 0.2 * b.lon_range, b.south + 0.2 * b.lat_range], [b.west + 0.8 * b.lon_range, b.south + 0.2 * b.lat_range],
             [b.west + 0.8 * b.lon_range, b.south + 0.8 * b.lat_range], [b.west + 0.2 * b.lon_range, b.south + 0.8 * b.lat_range]]
    hole = [[b.west + 0.4 * b.lon_range, b.south + 0.4 * b.lat_range], [b.west + 0.6 * b.lon_range, b.south + 0.4 * b.lat_range],
            [b.west + 0.6 * b.lon_range, b.south + 0.6 * b.lat_range], [b.west + 0.4 * b.lon_range, b.south + 0.6 * b.lat_range]]
    feats = [{"geometry": {"type": "MultiPolygon", "coordinates": [[outer, hole]]}}]
    m = footprint_mask(feats, b, 100, 100)
    assert m[30, 30] and m[70, 70] and not m[50, 50] and not m[5, 5]


def test_water_fills_flat_and_small_gaps_fill_from_neighbours():
    a = np.full((60, 60), 5.0, dtype=np.float32)
    a[:, :30] = np.nan            # the river: a wide NoData band
    a[40, 45] = np.nan            # a one-cell gap on land
    out, level, cells = fill_water(a)
    assert not np.isnan(out).any()
    assert np.ptp(out[:, :20]) == 0.0              # flat water, no spikes
    assert -1.0 <= level <= 1.0 and cells >= 30 * 60 - 60
    assert out[40, 45] == 5.0                      # the small gap took its neighbours' height
