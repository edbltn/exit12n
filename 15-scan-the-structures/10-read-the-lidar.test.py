import numpy as np
from lay_the_scan_grid import Grid
from measure_in_local_metres import ORIGIN, Frame
from read_the_lidar import accumulate_points, tiles_for_box


def test_tiles_are_named_by_their_south_west_corner_in_thousands_of_feet():
    names = tiles_for_box(Frame(ORIGIN), south=40.8140, north=40.8148, west=-73.9580, east=-73.9572)
    assert names == ["995235"]  # x 995000..997500 ft, y 235000..237500 ft


def test_a_board_keeps_only_the_tiles_it_touches():
    frame = Frame(ORIGIN)
    box = dict(south=40.8100, north=40.8260, west=-73.9700, east=-73.9450)   # wide enough for several tiles
    everything = tiles_for_box(frame, **box)
    assert len(everything) > 2
    x, y = frame.from_lonlat(-73.9576, 40.8144)   # a 100 m square in the one tile of the test above
    square = [[x - 50, y - 50], [x + 50, y - 50], [x + 50, y + 50], [x - 50, y + 50]]
    assert tiles_for_box(frame, **box, board=[square]) == ["995235"]
    far = [[x - 4000, y - 4000], [x - 3900, y - 4000], [x - 3900, y - 3900]]
    assert tiles_for_box(frame, **box, board=[far]) == []
    assert tiles_for_box(frame, **box, board=None) == everything


def test_accumulate_points_means_ground_and_keeps_vegetation_maxima():
    g = Grid(x0=0.0, y1=2.0, cell=0.5, width=4, height=4)  # north row first
    x = np.array([0.1, 0.2, 0.1, 1.9, 1.9])
    y = np.array([1.9, 1.8, 1.9, 0.1, 0.1])
    z = np.array([10.0, 12.0, 25.0, 30.0, 31.0])
    cls = np.array([2, 2, 5, 6, 6])
    first = np.array([True, False, True, True, True])
    acc = accumulate_points(g, x, y, z, cls, first)
    assert acc["ground_sum"][0, 0] == 22.0 and acc["ground_n"][0, 0] == 2
    assert acc["veg_max"][0, 0] == 25.0 and acc["veg_n"][0, 0] == 1
    assert acc["bld_max"][3, 3] == 31.0
    assert acc["dsm_max"][0, 0] == 25.0 and acc["dsm_max"][3, 3] == 31.0
    assert np.isnan(acc["veg_max"][1, 1])
