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
