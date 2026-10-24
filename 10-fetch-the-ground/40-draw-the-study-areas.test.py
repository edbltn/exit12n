import pytest
from draw_the_study_areas import build_study_area, tier_at
from measure_in_local_metres import local_xy, point_in_polygons
from read_the_sources import RAMP_WAYS, load_pieces_copy

ORIGIN = (40.81765, -73.961037)


@pytest.fixture(scope="module")
def study_area():
    return build_study_area(RAMP_WAYS, load_pieces_copy(), ORIGIN, buffer_m=100)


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
    assert tier_at(study_area, *local_xy(40.81765, -73.961037, ORIGIN)) == 0   # the ramp's north end
    assert tier_at(study_area, *local_xy(40.8150, -73.9645, ORIGIN)) == 0      # beside the off-ramp
    assert tier_at(study_area, *local_xy(40.7969, -73.9770, ORIGIN)) == 1      # the 96th St courts
    assert tier_at(study_area, *local_xy(40.8079, -73.9626, ORIGIN)) == 1      # Columbia
    assert tier_at(study_area, *local_xy(40.7940, -73.9640, ORIGIN)) == 2      # Central Park West
    assert tier_at(study_area, *local_xy(40.8150, -73.9790, ORIGIN)) == 2      # New Jersey
