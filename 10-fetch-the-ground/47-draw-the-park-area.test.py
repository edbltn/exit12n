import math

import numpy as np
import pytest
from draw_the_study_areas import tier_at
from draw_the_park_area import between_the_cuts, build_park_area, cut_line
from measure_in_local_metres import lon_lat_of, local_xy, point_in_polygons
from pick_the_area import Area

ORIGIN = (40.80, -73.97)


def lonlat(x: float, y: float) -> list[float]:
    lon, lat = lon_lat_of(x, y, ORIGIN)
    return [lon, lat]


def park_pieces():
    """A park 600 m long (north) and 200 m wide with a 30 m parkway gap down the middle, running on 400 m beyond each cut."""
    west = [lonlat(x, y) for x, y in [(-100, -1000), (-15, -1000), (-15, 1000), (-100, 1000), (-100, -1000)]]
    east = [lonlat(x, y) for x, y in [(15, -1000), (100, -1000), (100, 1000), (15, 1000), (15, -1000)]]
    return {"parks": [{"id": "P1", "name": "Test Park", "polygons": [[west], [east]]}, {"id": "P2", "name": "Other", "polygons": []}]}


def area(margin: float = 60) -> Area:
    cuts = {"south": {"name": "S st", "from": lonlat(-300, -300), "to": lonlat(300, -300)},
            "north": {"name": "N st", "from": lonlat(-300, 300), "to": lonlat(300, 300)}}
    return Area("test", "Test", ORIGIN, {"park": {"id": "P1", "marginM": margin, "cuts": cuts}})


@pytest.fixture(scope="module")
def region():
    return build_park_area(area(), park_pieces())


def test_the_edit_area_is_the_park_between_the_cuts_and_not_the_parkway(region):
    e = region["easement"]
    assert e["kind"] == "editable" and e["ramp"] == [] and e["osmWays"] == []
    assert point_in_polygons((-60, 0), e["outlines"]) and point_in_polygons((60, 250), e["outlines"])
    assert not point_in_polygons((0, 0), e["outlines"])       # the 30 m gap down the middle (the parkway) is not the park's
    assert not point_in_polygons((-60, 350), e["outlines"])   # beyond the north cut
    assert not point_in_polygons((-60, -350), e["outlines"])
    assert e["areaM2"] == pytest.approx(2 * 85 * 600, rel=0.03)


def test_the_board_is_the_park_and_a_margin_round_it_rounded(region):
    hood = region["neighbourhood"]["outlines"]
    assert point_in_polygons((0, 0), hood)                    # the parkway is in the board, in grey
    assert point_in_polygons((-150, 0), hood) and not point_in_polygons((-200, 0), hood)   # 60 m margin west of x = -100 -> about -160
    assert point_in_polygons((0, 340), hood) and not point_in_polygons((0, 400), hood)     # 60 m beyond the north cut -> about 360
    corner = (-100 - 60 * 0.9, 300 + 60 * 0.9)                # a rounded corner: 76 m from the park's corner, outside a 60 m margin
    assert not point_in_polygons(corner, hood)
    assert region["neighbourhood"]["bounds"][0] < -150 and region["neighbourhood"]["bounds"][3] > 330


def test_roads_in_the_property_are_not_the_parks_to_edit_but_the_board_is_unchanged():
    road = {"kind": "roadbed", "rings": [[[-100, -1000], [-70, -1000], [-70, 1000], [-100, 1000]]]}      # a drive along the west edge
    sidewalk = {"kind": "sidewalk", "rings": [[[-60, -1000], [-50, -1000], [-50, 1000], [-60, 1000]]]}  # not a road: stays in the park
    plain = build_park_area(area(), park_pieces())
    cut = build_park_area(area(), park_pieces(), [road, sidewalk])
    outlines = cut["easement"]["outlines"]
    assert not point_in_polygons((-85, 0), outlines) and point_in_polygons((-55, 0), outlines) and point_in_polygons((60, 0), outlines)
    assert cut["easement"]["areaM2"] < plain["easement"]["areaM2"] - 0.8 * 30 * 600
    assert cut["neighbourhood"]["outlines"] == plain["neighbourhood"]["outlines"]   # the board is drawn round the whole property


def test_a_point_is_in_tier_zero_in_the_park_one_on_the_board_two_beyond(region):
    assert tier_at(region, -60, 0) == 0
    assert tier_at(region, 0, 0) == 1
    assert tier_at(region, 500, 0) == 2


def test_the_region_has_everything_the_viewer_and_the_check_read(region):
    n = region["neighbourhood"]
    assert region["origin"] == {"lat": ORIGIN[0], "lon": ORIGIN[1]}
    assert {"outlines", "outlinesLonLat", "bounds", "bboxLonLat", "areaKm2", "pieces", "southEdge", "northEdge"} <= n.keys()
    assert n["southEdge"]["name"] == "S st" and n["northEdge"]["name"] == "N st"
    w, s, e, nn = n["bboxLonLat"]
    assert w < ORIGIN[1] < e and s < ORIGIN[0] < nn
    assert region["landmarks"] == []


def test_a_cut_keeps_the_cells_between_two_streets_whichever_way_they_are_drawn():
    xy = lambda lon, lat: local_xy(lat, lon, ORIGIN)
    south = cut_line({"from": lonlat(-300, -300), "to": lonlat(300, -300)}, xy)
    north = cut_line({"from": lonlat(300, 300), "to": lonlat(-300, 300)}, xy)   # drawn east to west
    X, Y = np.meshgrid([0.0], [-400.0, -200.0, 200.0, 400.0])
    assert between_the_cuts(X, Y, south, north).ravel().tolist() == [False, True, True, False]
    assert math.isclose(float(np.linalg.norm(south[1])), 1.0)


def test_a_park_the_pieces_lack_is_an_error():
    a = area()
    a.definition["park"]["id"] = "NOPE"
    with pytest.raises(ValueError, match="NOPE"):
        build_park_area(a, park_pieces())
    a.definition["park"]["id"] = "P2"
    with pytest.raises(Exception):   # a property with no polygons has nothing between the cuts
        build_park_area(a, park_pieces())


def test_a_park_made_of_several_properties_takes_them_all_and_only_those_named():
    """Harlem River Park is one strip (M039) and several pieces beside it (M208A to G): `alsoIds` names the rest."""
    extra = [lonlat(x, y) for x, y in [(200, -100), (240, -100), (240, 100), (200, 100), (200, -100)]]
    pieces = park_pieces()
    pieces["parks"].append({"id": "P3", "name": "Beside it", "polygons": [[extra]]})
    pieces["parks"].append({"id": "P4", "name": "Not named", "polygons": [[[lonlat(x, y) for x, y in [(-240, -100), (-200, -100), (-200, 100), (-240, 100), (-240, -100)]]]]})
    a = area()
    plain = build_park_area(a, pieces)["easement"]["outlines"]
    assert not point_in_polygons((220, 0), plain)
    a.definition["park"]["alsoIds"] = ["P3"]
    both = build_park_area(a, pieces)
    assert point_in_polygons((220, 0), both["easement"]["outlines"]) and point_in_polygons((-60, 0), both["easement"]["outlines"])
    assert not point_in_polygons((-220, 0), both["easement"]["outlines"])   # P4 is not named
    assert both["easement"]["source"].startswith("Test Park (P1 with P3)")
    a.definition["park"]["alsoIds"] = ["P3", "GONE"]
    with pytest.raises(ValueError, match="GONE"):
        build_park_area(a, pieces)


def test_ground_beyond_the_property_that_the_area_names_is_editable_too():
    """The Harlem River greenway link (E 125th to E 132nd) is not NYC Parks property: `alsoAreas` names it as editable
    ground with its own outline (lon, lat rings) and source, cut to the streets like the property."""
    a = area()
    plain = build_park_area(a, park_pieces())
    ribbon = [lonlat(x, y) for x, y in [(100, -500), (140, -500), (140, 500), (100, 500), (100, -500)]]  # east of the park, past both cuts
    a.definition["park"]["alsoAreas"] = [{"name": "Greenway link", "source": "OpenStreetMap way 1", "rings": [ribbon]}]
    more = build_park_area(a, park_pieces())
    e = more["easement"]
    assert not point_in_polygons((120, 0), plain["easement"]["outlines"])
    assert point_in_polygons((120, 0), e["outlines"]) and point_in_polygons((60, 0), e["outlines"])
    assert not point_in_polygons((120, 350), e["outlines"])   # cut at the north street like the rest
    assert e["areaM2"] == pytest.approx(plain["easement"]["areaM2"] + 40 * 600, rel=0.05)
    assert "Greenway link" in e["source"]
    assert any(p["name"] == "Greenway link" for p in more["neighbourhood"]["pieces"])
