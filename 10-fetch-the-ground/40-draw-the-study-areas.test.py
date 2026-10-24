import json
from pathlib import Path

import pytest
from draw_the_study_areas import build_study_area, easement_from_research, ramp_footprint, tier_at
from measure_in_local_metres import local_xy, point_in_polygons
from read_the_sources import RAMP_WAYS, load_pieces_copy

ORIGIN = (40.81765, -73.961037)


DATA = Path(__file__).resolve().parent / "data"


@pytest.fixture(scope="module")
def study_area():
    if not (DATA / "planimetrics.json").exists():
        pytest.skip("no planimetrics.json: run 10-fetch-the-ground first")
    planimetrics = json.loads((DATA / "planimetrics.json").read_text())["polygons"]
    streets = json.loads((DATA / "streets.json").read_text()) if (DATA / "streets.json").exists() else None
    return build_study_area(RAMP_WAYS, load_pieces_copy(), ORIGIN, 3, planimetrics, streets, research=None)


def test_study_area_is_the_park_the_campuses_and_the_river_north_of_96th(study_area):
    outlines = study_area["neighbourhood"]["outlines"]
    inside = {
        "Grant's Tomb": (40.8133, -73.9630),
        "Riverside Clay Tennis courts at W 96th St": (40.7969, -73.9770),
        "Columbia, Morningside campus": (40.8079, -73.9626),
        "Columbia, Manhattanville campus": (40.8174, -73.9587),
        "the Hudson off W 110th St, 400 m out": (40.8055, -73.9780),
    }
    outside = {
        "W 90th St": (40.7905, -73.9775),
        "Central Park West at W 100th St (Manhattan Valley)": (40.7940, -73.9640),
        "40.7940,-73.9748: about 200 m south of the W 96th St line": (40.7940, -73.9748),
        "Edgewater, New Jersey": (40.8150, -73.9790),
        "Hamilton Heights, W 145th St": (40.8245, -73.9445),
    }
    for name, (lat, lon) in inside.items():
        assert point_in_polygons(local_xy(lat, lon, ORIGIN), outlines), name
    for name, (lat, lon) in outside.items():
        assert not point_in_polygons(local_xy(lat, lon, ORIGIN), outlines), name
    assert len(outlines) == 1                                     # the pieces touch: one polygon
    assert 4.0 < study_area["neighbourhood"]["areaKm2"] < 14.0


def test_tier_at_sorts_points_into_easement_neighbourhood_and_outside(study_area):
    off = RAMP_WAYS[5669370]
    mid = off[len(off) // 2]
    assert tier_at(study_area, *local_xy(mid[0], mid[1], ORIGIN)) == 0         # on the off-ramp's pavement
    assert tier_at(study_area, *local_xy(40.8150, -73.9645, ORIGIN)) == 1      # Riverside Park beside it, not the ramp
    on = RAMP_WAYS[5669328]
    assert tier_at(study_area, *local_xy(on[len(on) // 2][0], on[len(on) // 2][1], ORIGIN)) == 1   # the on-ramp is not in it
    assert tier_at(study_area, *local_xy(40.7969, -73.9770, ORIGIN)) == 1      # the 96th St courts
    assert tier_at(study_area, *local_xy(40.8079, -73.9626, ORIGIN)) == 1      # Columbia
    assert tier_at(study_area, *local_xy(40.7940, -73.9640, ORIGIN)) == 2      # Central Park West
    assert tier_at(study_area, *local_xy(40.8150, -73.9790, ORIGIN)) == 2      # New Jersey


def test_the_ramp_footprint_is_the_ramp_and_its_margin_not_the_park():
    # a straight ramp 8 m wide down a wide road, with a parkway beside it that it must not spill onto
    ramp = [(0.0, 0.0), (0.0, 200.0)]
    road = {"kind": "roadbed", "rings": [[[-4, -10], [4, -10], [4, 210], [-4, 210]]]}
    parkway = {"kind": "roadbed", "rings": [[[-30, -50], [-5, -50], [-5, 250], [-30, 250]]]}
    rings = ramp_footprint(ramp, [road, parkway], [], margin_m=3, cell_m=0.5)
    assert len(rings) == 1
    xs = [p[0] for p in rings[0]]
    ys = [p[1] for p in rings[0]]
    assert -5.5 <= min(xs) <= -4.5          # grown 3 m west only as far as the parkway's edge
    assert 6.5 <= max(xs) <= 7.5            # and the full 3 m east
    assert -0.6 <= min(ys) and max(ys) <= 200.6   # cut square at the ramp's two ends


def test_the_research_file_wins_when_it_has_returned_land(tmp_path):
    lat, lon = ORIGIN
    d = 1 / 111_320
    square = [[lon, lat], [lon + 10 * d, lat], [lon + 10 * d, lat + 10 * d], [lon, lat + 10 * d], [lon, lat]]
    f = tmp_path / "easement.geojson"
    f.write_text(json.dumps({"type": "FeatureCollection", "features": [
        {"type": "Feature", "properties": {"kind": "context"}, "geometry": {"type": "Polygon", "coordinates": [square]}},
        {"type": "Feature", "properties": {"kind": "returned"}, "geometry": {"type": "Polygon", "coordinates": [square]}}]}))
    rings = easement_from_research(f, ORIGIN)
    assert rings and len(rings) == 1 and len(rings[0]) == 4
    # a hole (a kept pier) stays a hole: its ring comes back and takes its area out
    hole = [[lon + 4 * d, lat + 4 * d], [lon + 6 * d, lat + 4 * d], [lon + 6 * d, lat + 6 * d], [lon + 4 * d, lat + 6 * d], [lon + 4 * d, lat + 4 * d]]
    f.write_text(json.dumps({"type": "FeatureCollection", "features": [
        {"type": "Feature", "properties": {"kind": "returned"}, "geometry": {"type": "Polygon", "coordinates": [square, hole]}}]}))
    holed = easement_from_research(f, ORIGIN)
    assert holed and len(holed) == 2
    from draw_the_study_areas import even_odd_area
    assert even_odd_area(holed) == pytest.approx(100 * 0.757 - 4 * 0.757, rel=0.02)
    assert easement_from_research(tmp_path / "missing.geojson", ORIGIN) is None
