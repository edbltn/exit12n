import pytest
from find_what_is_in_the_park import (
    Candidate, building_use, merge_facilities, park_buildings, report_of, sport_of_osm, sport_of_parks, sport_of_planimetrics,
)

SQ = lambda cx, cy, w=10, h=10: [(cx - w / 2, cy - h / 2), (cx + w / 2, cy - h / 2), (cx + w / 2, cy + h / 2), (cx - w / 2, cy + h / 2)]


def test_each_source_names_its_sports_in_one_vocabulary():
    assert sport_of_osm({"leisure": "pitch", "sport": "tennis"}) == "tennis"
    assert sport_of_osm({"leisure": "pitch", "sport": "skateboard"}) == "skate"
    assert sport_of_osm({"leisure": "track", "sport": "running"}) == "track"
    assert sport_of_osm({"leisure": "pitch", "sport": "basketball;handball"}) == "basketball"
    assert sport_of_osm({"leisure": "pitch"}) == "pitch"
    assert sport_of_osm({"leisure": "sports_centre", "sport": "softball"}) == "softball"
    assert sport_of_osm({"leisure": "pitch", "sport": "baseball"}) == "baseball"
    assert sport_of_osm({"leisure": "pitch", "sport": "table_tennis"}) == "pingpong"
    assert sport_of_osm({"building": "yes", "sport": "basketball"}) is None      # a gym is a building, not a pitch
    assert sport_of_osm({"leisure": "pitch", "sport": "traveling_rings;gymnastics"}) == "rings"
    assert sport_of_parks({"primary_sport": "HDB"}) == "handball"
    assert sport_of_parks({"primary_sport": "SFB"}) == "softball"
    assert sport_of_parks({"primary_sport": "SCR"}) == "soccer"
    assert sport_of_parks({"primary_sport": "MPPA"}) == "court"
    assert sport_of_parks({"primary_sport": "ZZZ"}) == "pitch"
    assert sport_of_planimetrics("4900", "490000") == "softball"
    assert sport_of_planimetrics("4910", "491030") == "handball"
    assert sport_of_planimetrics("4910", "491060") == "tennis"
    assert sport_of_planimetrics("4910", "491000") == "court"
    assert sport_of_planimetrics("4930", "493000") == "soccer"
    assert sport_of_planimetrics("4960", "496000") == "track"
    assert sport_of_planimetrics("4980", "498000") is None      # a park boundary is not a facility


def test_the_same_court_in_three_sources_is_one_facility_that_says_so():
    c = [Candidate("parks", "M071-TENNIS-3", "tennis", SQ(0, 0, 11, 24), {"name": None, "detail": "Tennis, Asphalt", "place": None}),
         Candidate("planimetrics", "p-77", "tennis", SQ(0.5, 0.3, 11, 24), {"place": "Riverside Park"}),
         Candidate("osm", "way/9", "tennis", SQ(-0.4, 0.2, 10, 23), {"name": "Riverside Clay Courts"})]
    out = merge_facilities(c)
    assert len(out) == 1
    f = out[0]
    assert f["sport"] == "tennis" and sorted(s["source"] for s in f["sources"]) == ["osm", "parks", "planimetrics"]
    assert f["ring"] == [list(p) for p in SQ(0, 0, 11, 24)]        # the surveyed polygon of the Parks data is the outline
    assert f["name"] == "Riverside Clay Courts" and f["place"] == "Riverside Park"


def test_neighbouring_courts_stay_two_and_different_sports_stay_apart():
    out = merge_facilities([Candidate("parks", "a", "tennis", SQ(0, 0, 11, 24), {}), Candidate("parks", "b", "tennis", SQ(14, 0, 11, 24), {}),
                            Candidate("osm", "c", "handball", SQ(0, 0, 11, 24), {})])
    assert sorted(f["sport"] for f in out) == ["handball", "tennis", "tennis"]


def test_a_generic_pitch_joins_the_specific_facility_it_sits_on():
    out = merge_facilities([Candidate("parks", "a", "softball", SQ(0, 0, 40, 40), {}), Candidate("osm", "b", "pitch", SQ(1, 1, 38, 38), {})])
    assert len(out) == 1 and out[0]["sport"] == "softball" and len(out[0]["sources"]) == 2


def test_one_outline_over_several_courts_corroborates_each_of_them_without_merging_them():
    surveyed = [Candidate("parks", f"h{i}", "handball", SQ(i * 9, 0, 8, 10), {}) for i in range(4)]
    slab = Candidate("planimetrics", "slab", "handball", SQ(13.5, 0, 38, 12), {})      # the planimetrics draw the whole wall as one
    out = merge_facilities(surveyed + [slab])
    assert len(out) == 4 and all(sorted(m["source"] for m in f["sources"]) == ["parks", "planimetrics"] for f in out)
    assert len(merge_facilities([slab])) == 1                                         # alone, it is one facility


def test_a_huge_generic_outline_does_not_swallow_a_small_court():
    big = Candidate("osm", "field", "pitch", SQ(0, 0, 200, 200), {})
    assert len(merge_facilities([Candidate("parks", "c", "tennis", SQ(0, 0, 11, 24), {}), big])) == 2


def test_ids_are_stable_whatever_the_order():
    a = Candidate("parks", "a", "tennis", SQ(0, 0, 11, 24), {}); b = Candidate("osm", "b", "tennis", SQ(30, 0, 11, 24), {})
    assert [f["id"] for f in merge_facilities([a, b])] == [f["id"] for f in sorted(merge_facilities([b, a]), key=lambda f: f["ring"][0][0])]


def test_the_report_counts_each_source_and_what_only_one_source_shows():
    out = merge_facilities([Candidate("parks", "a", "tennis", SQ(0, 0, 11, 24), {}), Candidate("osm", "b", "tennis", SQ(0, 0, 11, 24), {}),
                            Candidate("parks", "c", "volleyball", SQ(50, 0, 9, 18), {}), Candidate("osm", "d", "soccer", SQ(90, 0, 60, 90), {})])
    r = report_of(out, [Candidate("parks", "a", "tennis", [], {}), Candidate("osm", "b", "tennis", [], {}), Candidate("parks", "c", "volleyball", [], {}), Candidate("osm", "d", "soccer", [], {})])
    assert r["bySport"]["tennis"] == {"parks": 1, "planimetrics": 0, "osm": 1, "merged": 1}
    assert r["onlyIn"]["parks"] == ["volleyball"] and r["onlyIn"]["osm"] == ["soccer"] and r["onlyIn"]["planimetrics"] == []


def test_a_building_is_the_parks_when_its_middle_is_inside_the_park_and_between_the_cuts():
    park = [SQ(0, 0, 200, 200)]
    fps = [{"bin": "1", "ring": SQ(10, 10, 12, 8), "feature_code": "2100", "height_roof": "20", "construction_year": "1937", "base_bbl": "x"},
           {"bin": "2", "ring": SQ(300, 10, 12, 8), "feature_code": "2100", "height_roof": "50", "construction_year": "1920", "base_bbl": "y"}]
    got = park_buildings(fps, [], park, lambda x, y: True)
    assert [b["id"] for b in got] == ["bin:1"]
    assert got[0]["heightM"] == pytest.approx(6.1, abs=0.1) and got[0]["builtYear"] == 1937      # roof height is in feet
    assert park_buildings(fps, [], park, lambda x, y: x < 0) == []


def test_an_osm_building_gives_the_footprint_its_name_and_use_and_the_source_says_both():
    park = [SQ(0, 0, 200, 200)]
    fps = [{"bin": "9", "ring": SQ(0, 0, 14, 9), "feature_code": "2100", "height_roof": "12", "construction_year": None, "base_bbl": "z"}]
    osm = [{"id": "way/5", "ring": SQ(0.5, 0, 14, 9), "tags": {"building": "yes", "amenity": "toilets", "name": "Riverside Park comfort station"}}]
    b = park_buildings(fps, osm, park, lambda x, y: True)[0]
    assert b["name"] == "Riverside Park comfort station" and b["use"] == "Comfort station"
    assert {s["source"] for s in b["sources"]} == {"footprints", "osm"}
    assert [s["ref"] for s in b["sources"] if s["source"] == "osm"] == ["way/5"]


def test_what_a_building_is_for_comes_from_its_tags_else_it_is_just_a_building():
    assert building_use({"amenity": "toilets"}) == "Comfort station"
    assert building_use({"building": "kiosk"}) == "Kiosk"
    assert building_use({"historic": "monument"}) == "Monument"
    assert building_use({"building": "yes", "leisure": "sports_centre"}) == "Recreation building"
    assert building_use({"building": "yes"}) == "Building"
    assert building_use({}) == "Building"


def test_a_footprint_with_two_rings_makes_two_buildings_with_two_ids():
    park = [SQ(0, 0, 200, 200)]
    fps = [{"bin": "7", "ring": SQ(0, 0, 10, 10), "ring_index": 0, "feature_code": "2100", "height_roof": "10", "construction_year": None, "base_bbl": "z"},
           {"bin": "7", "ring": SQ(40, 0, 10, 10), "ring_index": 1, "feature_code": "2100", "height_roof": "10", "construction_year": None, "base_bbl": "z"}]
    assert [b["id"] for b in park_buildings(fps, [], park, lambda x, y: True)] == ["bin:7", "bin:7-1"]
