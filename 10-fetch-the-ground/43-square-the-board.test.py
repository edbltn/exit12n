"""The board is one street-grid rectangle: release 14's extremes plus half blocks, holding the named places whole."""
import importlib.util
import json
import math
from pathlib import Path

import numpy as np
import pytest
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import unary_union

HERE = Path(__file__).parent
spec = importlib.util.spec_from_file_location('square_board', HERE / '43-square-the-board.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


@pytest.fixture(scope='module')
def board():
    return mod.build()


def uv(board, x, y):
    U, V = board['axes']['U'], board['axes']['V']
    return float(np.dot((x, y), U)), float(np.dot((x, y), V))


def test_grid_axes_follow_the_cross_streets(board):
    # Manhattan's cross streets here run about 29 degrees south of east; the avenues at right angles.
    assert -29.5 < board['axes']['crossStreetDeg'] < -28.8
    U, V = np.array(board['axes']['U']), np.array(board['axes']['V'])
    assert abs(U @ V) < 1e-12 and abs(np.linalg.norm(U) - 1) < 1e-12


def test_half_blocks_are_measured_here(board):
    halves = board['halfBlocks']
    # Broadway to Amsterdam between W 114th and W 120th, and the numbered streets' spacing at Broadway.
    assert 255 < halves['avenueBlockM'] < 275
    assert 78 < halves['streetBlockM'] < 83
    assert halves['avenueHalfM'] == pytest.approx(halves['avenueBlockM'] / 2)
    assert halves['streetHalfM'] == pytest.approx(halves['streetBlockM'] / 2)


def test_rule_edges_come_from_release_14(board):
    before = json.loads((HERE / '42-board-before.json').read_text())['neighbourhood']['outlines']
    pts = np.array([p for ring in before for p in ring])
    U, V = np.array(board['axes']['U']), np.array(board['axes']['V'])
    halves, rule = board['halfBlocks'], board['rule']
    assert rule['west'] == pytest.approx((pts @ U).min() - halves['avenueHalfM'])
    assert rule['east'] == pytest.approx((pts @ U).max() + halves['avenueHalfM'])
    assert rule['north'] == pytest.approx((pts @ V).max() + halves['streetHalfM'])
    assert rule['south'] == pytest.approx((pts @ V).min())


def test_edges_extend_only_to_take_a_named_place_whole(board):
    rule, edges, ext = board['rule'], board['edges'], board['extensions']
    for side in ('west', 'south'):
        assert edges[side] <= rule[side] + 1e-9
    for side in ('east', 'north'):
        assert edges[side] >= rule[side] - 1e-9
    for side in ('west', 'east', 'south'):
        moved = abs(edges[side] - rule[side])
        if moved < 1e-9:
            assert side not in ext
            continue
        # A moved edge stops within 10 cm of the place that needed it.
        place = board['held'][ext[side]['place']]
        U, V = np.array(board['axes']['U']), np.array(board['axes']['V'])
        coords = np.array([c for g in getattr(place, 'geoms', [place]) for c in g.exterior.coords])
        reach = {'west': (coords @ U).min(), 'east': (coords @ U).max(), 'south': (coords @ V).min(), 'north': (coords @ V).max()}[side]
        assert abs(edges[side] - reach) <= 0.1 + 1e-9
        assert ext[side]['byM'] == pytest.approx(moved)


def test_the_rectangle_has_four_right_angled_corners_and_no_hole(board):
    shape = board['shape']
    assert shape.geom_type == 'Polygon' and shape.is_valid and not shape.interiors
    ring = board['region']['neighbourhood']['outlines']
    assert len(ring) == 1 and len(ring[0]) == 4
    corners = np.array(ring[0])
    for i in range(4):
        a, b, c = corners[i - 1], corners[i], corners[(i + 1) % 4]
        assert abs(np.dot(a - b, c - b)) < 1e-6
    e = board['edges']
    assert shape.area == pytest.approx((e['east'] - e['west']) * (e['north'] - e['south']))
    assert board['region']['neighbourhood']['areaKm2'] == pytest.approx(shape.area / 1e6, abs=1e-6)
    # Every point inside is on the board: a fine lattice over the rectangle finds no gap.
    U, V = np.array(board['axes']['U']), np.array(board['axes']['V'])
    for s in np.linspace(0.001, 0.999, 41):
        for t in np.linspace(0.001, 0.999, 41):
            u = e['west'] + s * (e['east'] - e['west'])
            v = e['south'] + t * (e['north'] - e['south'])
            assert shape.covers(Point(*(u * U + v * V)))


def test_corners_are_given_in_metres_and_lon_lat(board):
    corners = board['corners']
    assert set(corners) == {'southwest', 'southeast', 'northeast', 'northwest'}
    from measure_in_local_metres import lon_lat_of
    origin = (board['region']['origin']['lat'], board['region']['origin']['lon'])
    for c in corners.values():
        lon, lat = lon_lat_of(*c['xy'], origin)
        assert c['lonLat'] == pytest.approx([lon, lat])


def test_named_places_are_whole(board):
    shape = board['shape']
    for name in ("Grant's Tomb", 'Sakura Park'):
        assert board['places'][name].difference(shape).area < 1e-6, name
    # The campus front is whatever of it lies within the rectangle's length, whole across its width.
    front = board['held']['Columbia front (Broadway side)']
    assert front.area > 40000
    assert front.difference(shape).area < 1e-6


def test_the_rule_rectangle_is_built_and_the_stretched_one_only_costed(board):
    rule, edges = board['rule'], board['edges']
    for side in ('west', 'south'):
        assert edges[side] == pytest.approx(rule[side])
    assert set(board['extensions']) == {'east'} and board['extensions']['east']['byM'] < 6
    b = board['optionB']
    assert b['edges']['south'] < edges['south'] - 150 and b['edges']['north'] > edges['north'] + 400
    assert board['places']['West Harlem Piers'].difference(rectangle_of(b['edges'], board)).area < 1e-6
    assert board['places']['Columbia front (Broadway side)'].difference(rectangle_of(b['edges'], board)).area < 1e-6
    assert board['region']['neighbourhood']['areaKm2'] < b['areaKm2']


def rectangle_of(edges, board):
    return mod.rectangle(edges, np.array(board['axes']['U']), np.array(board['axes']['V']))


def test_parkway_and_cherry_walk_are_whole_across_the_board(board):
    # Both run the length of Manhattan's west side: across the rectangle's length, their full width is on it.
    shape, e = board['shape'], board['edges']
    U, V = np.array(board['axes']['U']), np.array(board['axes']['V'])
    span = Polygon([u * U + v * V for u, v in [(-5000, e['south']), (5000, e['south']), (5000, e['north']), (-5000, e['north'])]])
    ways = json.loads((HERE / 'data/streets.json').read_text())['ways']
    for name, half in (('Henry Hudson Parkway', mod.PARKWAY_HALF_WIDTH_M), ('Cherry Walk', mod.PATH_HALF_WIDTH_M)):
        corridor = unary_union([LineString(w['pts']) for w in ways if w.get('name') == name]).buffer(half, cap_style=2).intersection(span)
        assert corridor.area > 0, name
        assert corridor.difference(shape).area < 1e-6, name


def test_water_runs_from_the_shore_to_the_west_edge(board):
    piers = json.loads((HERE.parent / '15-scan-the-structures/data/piers.json').read_text())
    U, V = np.array(board['axes']['U']), np.array(board['axes']['V'])
    e = board['edges']
    # The two mapped Manhattan bulkhead segments step 42 measures its river strip from.
    shore = unary_union([LineString(line['pts']) for line in piers['lines'] if line['kind'] == 'bulkhead' and [-605.7, -885.88] in line['pts']])
    span = Polygon([u * U + v * V for u, v in [(-5000, e['south']), (5000, e['south']), (5000, e['north']), (-5000, e['north'])]])
    inside = shore.intersection(span)
    assert inside.length > e['north'] - e['south'] - 1
    # The shore is well inside the board: there is river between it and the west edge.
    coords = np.array([c for g in getattr(inside, 'geoms', [inside]) for c in g.coords])
    assert ((coords @ U) - e['west']).min() > 50
    assert inside.difference(board['shape']).length < 1e-6


def test_release_14_the_easement_and_the_first_view_are_on_the_board(board):
    from shapely.geometry import Polygon as P
    shape = board['shape']
    before = json.loads((HERE / '42-board-before.json').read_text())['neighbourhood']['outlines']
    for ring in before:
        for p in ring:
            assert shape.covers(Point(p))
    for ring in board['region']['easement']['outlines']:
        assert P(ring).difference(shape).area < 1e-6
    assert shape.covers(Point(-86, -86))


def test_region_schema_landmark_tiers_and_determinism(board):
    from write_the_ground import RegionFile
    region = board['region']
    RegionFile.model_validate(region)
    hood = region['neighbourhood']
    assert hood['bounds'] == pytest.approx(list(board['shape'].bounds))
    names = {lm['name']: lm['tier'] for lm in region['landmarks']}
    for name in ('Sakura Park', 'General Grant National Memorial', 'Columbia University, Morningside campus'):
        assert names[name] == 1, names
    # The piers park's label point is north of the rule's edge: off the board in rectangle A.
    assert names['West Harlem Piers Park'] == 2
    assert region == mod.build()['region']


def test_restored_board_rule_is_only_for_comparison(board):
    other = board['restoredRule']
    assert other['areaKm2'] > board['region']['neighbourhood']['areaKm2']
    assert math.isclose(other['north'] - other['south'], other['heightM'])


def test_pinned_linework_alone_gives_the_same_rectangle(board):
    # A later narrow fetch keeps only the pinned ways: the rectangle must not move.
    ways = [w for name in ('42-board-lines.json', '43-grid-lines.json') for w in json.loads((HERE / name).read_text())['ways']]
    pinned = mod.build(streets={'ways': ways})
    for side in ('west', 'east', 'south', 'north'):
        assert pinned['edges'][side] == pytest.approx(board['edges'][side], abs=1e-9)


def test_north_edge_is_one_real_block_past_the_rule(board):
    # Eric, ~17:10: a block further north, into the Manhattanville campus. W 130th and W 131st are measured here.
    nb, rule, edges = board['northBlock'], board['rule'], board['edges']
    v130, v131 = nb['streets']['West 130th Street'], nb['streets']['West 131st Street']
    assert 76 < v131 - v130 < 82
    assert edges['north'] == pytest.approx((v130 + v131) / 2)
    assert 76 < edges['north'] - rule['north'] < 82
    campus = board['places']['Manhattanville campus']
    inside = campus.intersection(board['shape']).area
    assert 0 < inside < campus.area
