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


def test_a_tile_east_of_the_wrap_is_named_as_the_city_names_it():
    """The city's tiles are named x-thousands then y-thousands with x taken from 0 again at 1,000,000 ft (and no leading zero kept):
    x 1,000,000..1,002,500 ft, y 230,000 is tile 230; x 1,002,500 is 2230; x 1,010,000 is 10230. Harlem is east of the wrap."""
    frame = Frame(ORIGIN)
    names = tiles_for_box(frame, south=40.8030, north=40.8040, west=-73.9330, east=-73.9322)
    x, y = frame.to_2263(np.array([-73.9326]), np.array([40.8035]))
    assert 1_000_000 <= x[0] < 1_010_000
    x0, y0 = int(x[0] // 2500 * 2500), int(y[0] // 2500 * 2500)
    assert names == [str((x0 // 1000 % 1000) * 1000 + y0 // 1000)]
    assert 1 <= len(names[0]) <= 5          # not "1000232": that name is on no server
