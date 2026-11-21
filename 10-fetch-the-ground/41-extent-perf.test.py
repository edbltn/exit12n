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


def test_board_uses_west_of_broadway_and_north_of_w114_with_only_the_boundary_road_margin():
    result = mod.build()
    masks = result['masks']
    # The geographic cut is an actual street-derived half-plane, not an x/y
    # rectangle.  The small exception keeps both named boundary roadways whole.
    permitted = (masks['west_broadway'] & masks['north_w114']) | masks['boundary_roads']
    assert not np.any(masks['extent'] & ~permitted)
    assert np.any(masks['extent'] & masks['w114_road'])
    assert np.any(masks['extent'] & masks['broadway_road'])
