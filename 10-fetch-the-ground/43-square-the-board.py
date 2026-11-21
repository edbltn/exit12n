"""Square the Exit 12N board: one rectangle on Manhattan's street grid (Eric, 2026-11-21).

The rule, in the grid's own axes (u along the cross streets toward Amsterdam, v along the avenues uptown):
release 14's westernmost and easternmost points less and plus half an avenue block (Broadway to Amsterdam),
its northernmost point plus half a cross-street block, its southernmost point as it is. Everything inside is
board. At Eric's request the north edge then moves one real block further, midway between W 130th and
W 131st, into Columbia's Manhattanville campus. An edge moves out further only by the least that takes Grant's Tomb or Sakura Park in whole, or the part
of the Broadway half of Columbia's Morningside campus within the rectangle's length across its width; the
parkway, Cherry Walk and the river run the length of the west side and are held across their width. The
stretched option B (the West Harlem Piers and the campus to W 114th whole) is costed here, not built.
The places come from step 42's pinned Parks, OSM and bulkhead geometry; the lengths from data/streets.json.
"""
from __future__ import annotations

import copy
import json
import math
from pathlib import Path

import numpy as np
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import unary_union

from measure_in_local_metres import local_xy, lon_lat_of, point_in_polygons
from restore_the_board import build as build_restored_board, shape_of

HERE = Path(__file__).resolve().parent
# The numbered cross streets on the plain grid near Broadway (W 110th to W 123rd).
GRID_STREETS = range(110, 124)
# Broadway and Amsterdam are measured between Columbia's two cross streets.
CAMPUS_STREETS = (114, 120)
# Roadway and path half-widths for "whole across the board": step 42's parkway and Cherry Walk buffers.
PARKWAY_HALF_WIDTH_M = 18.0
PATH_HALF_WIDTH_M = 5.0
# Places held whole (any edge may move for them), and places held across their width within the rectangle's
# length (only the east and west edges may move): the shepherd's correction of 2026-11-21 (go-rect-2).
WHOLE = ("Grant's Tomb", 'Sakura Park')
ACROSS = ('Columbia front (Broadway side)',)
# Eric, ~17:10: "extend the area a block north to include some of manhattan ville campus". The north edge
# then runs midway between these two cross streets' centrelines, one real block past the rule's edge.
NORTH_BLOCK_STREETS = (130, 131)
# Columbia University, Manhattanville campus (the OSM way in study-area-pieces.json).
MANHATTANVILLE_WAY = 137318990
# A moved edge is rounded outward to this step, so it never cuts its place by a rounding hair.
STEP_M = 0.1


def street_name(n: int) -> str:
    suffix = 'th' if n % 100 in (11, 12, 13) else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')
    return f'West {n}{suffix} Street'


def principal(points: np.ndarray) -> np.ndarray:
    _, _, v = np.linalg.svd(points - points.mean(axis=0), full_matrices=False)
    return v[0]


def grid_axes(ways: list[dict]) -> dict:
    """The cross streets' median bearing (u, toward the East River) and the avenues' at right angles (v, uptown)."""
    angles = []
    for n in GRID_STREETS:
        pts = np.array([p for w in ways if w.get('name') == street_name(n) for p in w['pts']])
        if len(pts) < 2:
            continue
        d = principal(pts)
        if d[0] < 0:
            d = -d
        angles.append(math.atan2(d[1], d[0]))
    angle = float(np.median(angles))
    U = np.array([math.cos(angle), math.sin(angle)])
    V = np.array([-U[1], U[0]])
    return {'U': U.tolist(), 'V': V.tolist(), 'crossStreetDeg': math.degrees(angle), 'streets': len(angles)}


def half_blocks(ways: list[dict], U: np.ndarray, V: np.ndarray) -> dict:
    """Broadway to Amsterdam (median u of each avenue's points between W 114th and W 120th), and the median
    centreline spacing of consecutive numbered cross streets measured within 200 m of Broadway."""
    def points(name):
        return np.array([p for w in ways if w.get('name') == name for p in w['pts']])

    def street_v(n, near_u=None):
        pts = points(street_name(n))
        if near_u is not None and len(pts):
            pts = pts[np.abs(pts @ U - near_u) < 200]
        return float(np.median(pts @ V)) if len(pts) else None

    lo, hi = street_v(CAMPUS_STREETS[0]), street_v(CAMPUS_STREETS[1])
    def avenue_u(name):
        pts = points(name)
        pts = pts[(pts @ V > lo) & (pts @ V < hi)]
        return float(np.median(pts @ U))
    broadway, amsterdam = avenue_u('Broadway'), avenue_u('Amsterdam Avenue')
    spacings, previous = [], None
    for n in GRID_STREETS:
        v = street_v(n, broadway)
        if v is not None and previous is not None and previous[0] == n - 1:
            spacings.append(v - previous[1])
        previous = (n, v) if v is not None else None
    avenue, street = amsterdam - broadway, float(np.median(spacings))
    return {'avenueBlockM': avenue, 'avenueHalfM': avenue / 2, 'streetBlockM': street, 'streetHalfM': street / 2,
            'broadwayU': broadway, 'amsterdamU': amsterdam, 'measuredBetween': [street_name(n) for n in CAMPUS_STREETS],
            'streetSpacingsM': spacings}


def extent(points: np.ndarray, U: np.ndarray, V: np.ndarray) -> dict:
    u, v = points @ U, points @ V
    return {'west': float(u.min()), 'east': float(u.max()), 'south': float(v.min()), 'north': float(v.max())}


def rule_from(points: np.ndarray, U: np.ndarray, V: np.ndarray, halves: dict) -> dict:
    e = extent(points, U, V)
    return {'west': e['west'] - halves['avenueHalfM'], 'east': e['east'] + halves['avenueHalfM'],
            'south': e['south'], 'north': e['north'] + halves['streetHalfM'], 'extremes': e}


def rectangle(edges: dict, U: np.ndarray, V: np.ndarray) -> Polygon:
    corners = [(edges['west'], edges['south']), (edges['east'], edges['south']), (edges['east'], edges['north']), (edges['west'], edges['north'])]
    return Polygon([tuple(u * U + v * V) for u, v in corners])


def block_north(ways: list[dict], rule: dict, U: np.ndarray, V: np.ndarray) -> dict:
    """Midway between NORTH_BLOCK_STREETS' centrelines (median v of their points within the rule's width)."""
    lines = {}
    for n in NORTH_BLOCK_STREETS:
        pts = np.array([p for w in ways if w.get('name') == street_name(n) for p in w['pts']])
        pts = pts[(pts @ U > rule['west']) & (pts @ U < rule['east'])]
        lines[street_name(n)] = float(np.median(pts @ V))
    north = sum(lines.values()) / len(lines)
    return {'streets': lines, 'north': north, 'byM': north - rule['north']}


def band(edges: dict, U: np.ndarray, V: np.ndarray) -> Polygon:
    """The rectangle's length, as wide as the river and the city: what runs through it is cut only at its ends."""
    return rectangle({**edges, 'west': -5000.0, 'east': 5000.0}, U, V)


def hold(rule: dict, whole: dict, across: dict, U: np.ndarray, V: np.ndarray) -> tuple[dict, dict]:
    """Move an edge out by the least (rounded outward to STEP_M) that takes in each `whole` place, and each
    `across` place's part within the rectangle's length across its width (east and west only)."""
    edges = {side: rule[side] for side in ('west', 'east', 'south', 'north')}
    movers = {}
    for name, place, entire in [*[(n, p, True) for n, p in whole.items()], *[(n, p, False) for n, p in across.items()]]:
        shape = place if entire else place.intersection(band(edges, U, V))
        sides = ('west', 'east', 'south', 'north') if entire else ('west', 'east')
        if not len(coords_of(shape)):
            continue
        reach = extent(coords_of(shape), U, V)
        for side in sides:
            outward = -1 if side in ('west', 'south') else 1
            if outward * (reach[side] - edges[side]) > 1e-9:
                edges[side] = outward * math.ceil(outward * reach[side] / STEP_M) * STEP_M
                movers[side] = name
    return edges, {side: {'place': name, 'byM': abs(edges[side] - rule[side])} for side, name in movers.items()}


def coords_of(shape) -> np.ndarray:
    """Outer-ring vertices of a polygon's parts; anything else (an empty cut, a touching line) has none."""
    parts = getattr(shape, 'geoms', [shape])
    return np.array([c for p in parts if p.geom_type == 'Polygon' and not p.is_empty for c in p.exterior.coords]).reshape(-1, 2)


def build(region=None, pieces=None, streets=None) -> dict:
    region = copy.deepcopy(region or json.loads((HERE / 'data/region.json').read_text()))
    streets = streets or json.loads((HERE / 'data/streets.json').read_text())
    ways = streets['ways']
    origin = (region['origin']['lat'], region['origin']['lon'])
    axes = grid_axes(ways)
    U, V = np.array(axes['U']), np.array(axes['V'])
    halves = half_blocks(ways, U, V)
    before = np.array([p for ring in json.loads((HERE / '42-board-before.json').read_text())['neighbourhood']['outlines'] for p in ring])
    rule = rule_from(before, U, V, halves)

    restored = build_restored_board(region, pieces, streets)
    places = {"Grant's Tomb": restored['sources']['tomb'], 'Sakura Park': restored['sources']['sakura'],
              'Columbia front (Broadway side)': restored['pieces']['campus'], 'West Harlem Piers': restored['sources']['piers']}
    landmarks = (pieces or json.loads((HERE / 'study-area-pieces.json').read_text()))['landmarks']
    ring = next(p['ring'] for p in landmarks if p['osmWay'] == MANHATTANVILLE_WAY)
    manhattanville = Polygon([local_xy(lat, lon, origin) for lon, lat in ring])
    north_block = block_north(ways, rule, U, V)
    edges, extensions = hold({**rule, 'north': max(rule['north'], north_block['north'])},
                             {name: places[name] for name in WHOLE}, {name: places[name] for name in ACROSS}, U, V)
    for side, ext in extensions.items():
        ext['byM'] = abs(edges[side] - rule[side]) - (max(north_block['byM'], 0.0) if side == 'north' else 0)
    # Option B, costed but not built: the same rule stretched to take the piers and the campus to W 114th whole.
    stretched, stretched_by = hold(rule, places, {}, U, V)
    held = {name: places[name] for name in WHOLE}
    # Reported, not held: how much of the Manhattanville campus the block north takes in.
    places['Manhattanville campus'] = manhattanville
    held.update({name: places[name].intersection(band(edges, U, V)) for name in ACROSS})

    shape = rectangle(edges, U, V)
    corner_uv = {'southwest': ('west', 'south'), 'southeast': ('east', 'south'), 'northeast': ('east', 'north'), 'northwest': ('west', 'north')}
    corners = {}
    for name, (us, vs) in corner_uv.items():
        xy = edges[us] * U + edges[vs] * V
        corners[name] = {'uv': [edges[us], edges[vs]], 'xy': xy.tolist(), 'lonLat': list(lon_lat_of(*xy, origin))}

    ring = [corners[c]['xy'] for c in ('southwest', 'southeast', 'northeast', 'northwest')]
    hood = region['neighbourhood']
    hood['outlines'] = [ring]
    hood['outlinesLonLat'] = [[list(lon_lat_of(x, y, origin)) for x, y in ring]]
    hood['bounds'] = list(shape.bounds)
    hood['bboxLonLat'] = [*lon_lat_of(*shape.bounds[:2], origin), *lon_lat_of(*shape.bounds[2:], origin)]
    hood['areaKm2'] = round(shape.area / 1e6, 6)
    moved = ', '.join([f"{side} by {ext['byM']:.1f} m for {ext['place']}" for side, ext in extensions.items()]
                      + ([f"north by {north_block['byM']:.1f} m, one block to midway between W 130th and W 131st"] if north_block['byM'] > 0 else []))
    hood['pieces'] = [{'name': 'street-grid rectangle',
                       'source': f"release 14's grid extremes plus half blocks ({halves['avenueHalfM']:.1f} m, {halves['streetHalfM']:.1f} m); moved {moved}",
                       'cells': round(shape.area / 4), 'touchesOthers': False}]
    hood['southEdge'] = {'name': extensions.get('south', {}).get('place', "release 14's southernmost point"), 'through': corners['southwest']['xy'], 'direction': U.tolist()}
    hood['northEdge'] = {'name': extensions.get('north', {}).get('place', 'midway between ' + ' and '.join(north_block['streets'])), 'through': corners['northwest']['xy'], 'direction': U.tolist()}
    for lm in region['landmarks']:
        lm['tier'] = 0 if point_in_polygons((lm['x'], lm['y']), region['easement']['outlines']) else 1 if shape.covers(Point(lm['x'], lm['y'])) else 2

    # The same rule from the restored irregular board's extremes, for comparison only (not built).
    other = rule_from(coords_of(restored['shape']), U, V, halves)
    other['widthM'], other['heightM'] = other['east'] - other['west'], other['north'] - other['south']
    other['areaKm2'] = other['widthM'] * other['heightM'] / 1e6
    other['corners'] = {name: {'xy': (other[us] * U + other[vs] * V).tolist(), 'lonLat': list(lon_lat_of(*(other[us] * U + other[vs] * V), origin))}
                        for name, (us, vs) in corner_uv.items()}
    b = {'edges': stretched, 'extensions': stretched_by, 'widthM': stretched['east'] - stretched['west'],
         'heightM': stretched['north'] - stretched['south']}
    b['areaKm2'] = b['widthM'] * b['heightM'] / 1e6
    b['corners'] = {name: {'xy': (stretched[us] * U + stretched[vs] * V).tolist(), 'lonLat': list(lon_lat_of(*(stretched[us] * U + stretched[vs] * V), origin))}
                    for name, (us, vs) in corner_uv.items()}
    return {'region': region, 'shape': shape, 'axes': axes, 'halfBlocks': halves, 'rule': rule, 'edges': edges, 'northBlock': north_block,
            'extensions': extensions, 'corners': corners, 'places': places, 'held': held, 'optionB': b, 'restoredRule': other,
            'restoredShape': restored['shape']}


def summary(result: dict) -> dict:
    e = result['edges']
    return {'axes': result['axes'], 'halfBlocks': result['halfBlocks'], 'rule': result['rule'], 'edges': e, 'northBlock': result['northBlock'],
            'extensions': result['extensions'], 'corners': result['corners'],
            'widthM': e['east'] - e['west'], 'heightM': e['north'] - e['south'], 'areaM2': result['shape'].area,
            'optionB': result['optionB'], 'restoredRule': result['restoredRule'], 'restoredAreaM2': result['restoredShape'].area,
            'placesOnBoardM2': {name: [place.intersection(result['shape']).area, place.area] for name, place in result['places'].items()}}


if __name__ == '__main__':
    result = build()
    (HERE / 'data/region.json').write_text(json.dumps(result['region'], separators=(',', ':')) + '\n')
    print(json.dumps(summary(result), indent=1))
