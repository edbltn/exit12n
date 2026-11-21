"""The road connector stays between the two retained areas, without long dead ends."""
import importlib.util
from pathlib import Path

import numpy as np
from scipy import ndimage

HERE = Path(__file__).parent
spec = importlib.util.spec_from_file_location('extent_perf', HERE / '41-extent-perf.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


def test_road_connector_stays_near_both_retained_areas():
    result = mod.build()
    masks = result['masks']
    cell = result['raster'].cell
    to_campus = ndimage.distance_transform_edt(~masks['campus']) * cell
    to_land = ndimage.distance_transform_edt(~(masks['wedge'] | masks['editable'])) * cell
    assert not np.any(result['roads'] & ((to_campus > 100) | (to_land > 100)))


def test_board_is_strictly_west_of_broadway_and_not_south_of_w114():
    result = mod.build()
    masks = result['masks']
    assert not np.any(masks['extent'] & ~masks['west_broadway'])
    assert not np.any(masks['extent'] & ~masks['north_w114'])
