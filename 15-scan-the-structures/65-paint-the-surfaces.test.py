import json

import numpy as np
from lay_the_scan_grid import Grid
from paint_the_surfaces import CLASSES, classify, decode_png, encode_png, flat_water, grid_over_bounds, to_cells


def square(x0, y0, x1, y1):
    return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]


def test_classes_follow_their_priority_and_stay_inside_the_region():
    g = Grid(0.0, 20.0, 0.5, 40, 40)  # 20 m × 20 m, row 0 the north row
    region = [square(0, 0, 15, 20)]   # everything east of x = 15 is outside
    surfaces = [{"kind": "sidewalk", "rings": [square(0, 0, 20, 4)]}, {"kind": "roadbed", "rings": [square(0, 0, 20, 2)]}]
    site = [{"kind": "park", "ring": square(0, 4, 20, 20)}, {"kind": "wood", "ring": square(10, 14, 20, 20)}]
    lidar = {"veg": np.zeros((40, 40), bool), "water": np.zeros((40, 40), bool), "bld": np.zeros((40, 40), bool)}
    lidar["veg"][4:10, 0:6] = True    # a crown over the lawn (y 15..18, x 0..3): leaf litter under it
    lidar["bld"][30:34, 4:8] = True   # a building (y 3..5, x 2..4): nothing under it
    c = classify(g, region, surfaces, site, lidar)
    at = lambda x, y: int(c[int((20 - y) / 0.5), int(x / 0.5)])
    name = lambda x, y: CLASSES[at(x, y)]
    assert name(1, 1) == "asphalt" and name(8, 3) == "concrete" and name(8, 8) == "grass"
    assert name(1, 17) == "leaf-litter" and name(12, 17) == "leaf-litter" and name(3, 4) == "none"
    assert name(17, 8) == "none"  # outside the region


def test_the_raster_round_trips_as_a_paletted_png():
    c = (np.arange(12 * 7) % len(CLASSES)).astype(np.uint8).reshape(7, 12)
    png = encode_png(c)
    assert png[:8] == b"\x89PNG\r\n\x1a\n"
    assert np.array_equal(decode_png(png), c)


def test_a_grid_over_local_bounds_covers_them_at_its_cell():
    g = grid_over_bounds([-10.0, -5.0, 10.0, 5.0], 0.5)
    assert (g.width, g.height, g.x0, g.y1) == (40, 20, -10.0, 5.0)


def test_the_flattened_river_is_water_and_a_bumpy_grid_has_none():
    h = np.full((10, 10), 4.0); h[:, :6] = -0.63; h[0, 0] = -0.6  # the river is the most common height
    w = flat_water(h)
    assert w[5, 2] and not w[5, 8] and not w[0, 0]
    assert not flat_water(np.arange(100.0).reshape(10, 10)).any()
    g = Grid(0.0, 10.0, 0.5, 20, 20)
    assert to_cells(w, g).shape == (20, 20) and to_cells(w, g)[10, 5] and not to_cells(w, g)[10, 17]
