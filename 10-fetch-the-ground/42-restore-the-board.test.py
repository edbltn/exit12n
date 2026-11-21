"""The restored board keeps release 14 and the requested source geometry."""
import importlib.util
from pathlib import Path
import pytest
from shapely.geometry import Point
HERE = Path(__file__).parent
spec = importlib.util.spec_from_file_location('restore_board', HERE / '42-restore-the-board.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

@pytest.fixture(scope='module')
def board():
    return mod.build()

def test_release_14_is_wholly_preserved(board):
    assert board['pieces']['before'].difference(board['shape']).area < 1e-6

def test_parks_tomb_and_piers_are_whole(board):
    for name in ('sakura', 'tomb', 'piers'):
        assert board['sources'][name].difference(board['shape']).area < 1e-6

def test_campus_stops_at_low_axis_and_cross_streets(board):
    campus = board['pieces']['campus']
    assert campus.area > 45000
    assert campus.difference(board['campus_limits']).area < 1e-6
    assert board['sources']['campus'].intersection(board['campus_limits']).difference(campus).area < 1e-6
    assert not board['shape'].contains(Point(200, -1100))

def test_waterfront_is_continuous_and_bounded(board):
    water = board['pieces']['waterfront']
    assert board['sources']['parkway'].difference(water).length < 1e-6
    assert board['sources']['cherry'].difference(water).length < 1e-6
    assert water.area < 400000
    assert board['shape'].is_valid and board['shape'].geom_type == 'Polygon'

def test_region_schema_and_determinism(board):
    from write_the_ground import RegionFile
    RegionFile.model_validate(board['region'])
    assert board['region'] == mod.build()['region']
