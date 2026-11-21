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

def test_whole_125th_and_saint_clair_corridors_are_on_board(board):
    # The exact eight OSM segments and 12 m half-width from held commit fa3b1b2.
    import json
    from shapely.geometry import LineString
    ids = {46111629, 850894489, 850922169, 1388377963, 223889616, 733332973, 828292965, 828292967}
    ways = json.loads((HERE/'data/streets.json').read_text())['ways']
    selected = [w for w in ways if w['id'] in ids]
    assert {w['id'] for w in selected} == ids
    for way in selected:
        line = LineString(way['pts'])
        assert line.buffer(12).difference(board['shape']).area < 1e-6, (way['id'], way['name'])
        for distance in range(int(line.length)+1):
            assert board['shape'].covers(line.interpolate(distance)), way['name']

def test_ground_behind_saint_clair_stairs_closes_the_existing_cut(board):
    board = mod.build(close_wall=False)
    filled = mod.build(close_wall=True)
    assert board['shape'].difference(filled['shape']).area < 1e-6
    for x, y in [(-20,-100),(0,-100),(20,-100),(-10,-200)]:
        assert filled['shape'].covers(Point(x,y))
    assert 50000 < filled['shape'].difference(board['shape']).area < 70000
    assert filled['shape'].geom_type == 'Polygon'
