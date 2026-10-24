import json

import pytest
from fetch_the_surfaces import PlanimetricsFile, polygons_from_features, write_planimetrics

ORIGIN = (40.81765, -73.961037)


def feature(coords, typ="MultiPolygon"):
    return {"type": "Feature", "geometry": {"type": typ, "coordinates": coords}, "properties": {"feat_code": "2260"}}


def test_rings_come_back_in_local_metres_without_the_closing_vertex():
    lat, lon = ORIGIN
    d = 1 / 111_320  # a metre north
    square = [[[lon, lat], [lon + 2 * d, lat], [lon + 2 * d, lat + d], [lon, lat + d], [lon, lat]]]
    polys = polygons_from_features("sidewalk", [feature([square]), feature(square, "Polygon"), {"geometry": None}], ORIGIN)
    assert len(polys) == 2 and all(p["kind"] == "sidewalk" for p in polys)
    ring = polys[0]["rings"][0]
    assert len(ring) == 4 and ring[0] == [0.0, 0.0] and ring[2][1] == pytest.approx(1.0, abs=0.05)


def test_the_file_is_checked_before_it_is_written(tmp_path):
    good = {"origin": {"lat": ORIGIN[0], "lon": ORIGIN[1]}, "bboxLonLat": [-74, 40.8, -73.9, 40.9], "sources": {"roadbed": "i36f-5ih7"},
            "counts": {"roadbed": 1}, "polygons": [{"kind": "roadbed", "rings": [[[0, 0], [1, 0], [1, 1]]]}]}
    write_planimetrics(tmp_path / "p.json", good)
    assert PlanimetricsFile.model_validate(json.loads((tmp_path / "p.json").read_text())).polygons[0].kind == "roadbed"
    with pytest.raises(ValueError):
        write_planimetrics(tmp_path / "q.json", {**good, "polygons": [{"kind": "lawn", "rings": []}]})


def test_osm_streets_come_back_as_ways_crossings_and_signals_in_local_metres(tmp_path):
    from fetch_the_surfaces import StreetsFile, streets_from_elements, write_streets
    from measure_in_local_metres import Box
    lat, lon = ORIGIN
    d = 1 / 111_320
    elements = [
        {"type": "way", "id": 1, "tags": {"highway": "residential", "oneway": "yes", "lanes": "2", "name": "W 120th St"}, "nodes": [10, 11],
         "geometry": [{"lat": lat, "lon": lon}, {"lat": lat + 10 * d, "lon": lon}]},
        {"type": "way", "id": 2, "tags": {"barrier": "retaining_wall"}, "nodes": [12, 13], "geometry": [{"lat": lat, "lon": lon}, {"lat": lat, "lon": lon + d}]},
        {"type": "way", "id": 3, "tags": {"building": "yes"}, "nodes": [], "geometry": []},
        {"type": "node", "id": 11, "lat": lat + 10 * d, "lon": lon, "tags": {"highway": "traffic_signals", "crossing": "traffic_signals"}},
    ]
    s = streets_from_elements(elements, Box(-74, 40.8, -73.9, 40.9), ORIGIN)
    assert [w["kind"] for w in s["ways"]] == ["residential", "retaining_wall"]
    road = s["ways"][0]
    assert road["oneway"] and road["lanes"] == 2 and road["pts"][1][1] == pytest.approx(10.0, abs=0.05)
    assert s["signals"] == [(s["signals"][0][0], s["signals"][0][1], 11)] and len(s["crossings"]) == 1
    write_streets(tmp_path / "s.json", s)
    assert StreetsFile.model_validate_json((tmp_path / "s.json").read_text()).ways[1].kind == "retaining_wall"
