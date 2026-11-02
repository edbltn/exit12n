from gather_the_site import bridge_width, build_site
from read_the_sources import RAMP_WAYS


def test_bridge_width_prefers_tags_then_lanes_then_kind():
    assert bridge_width({"width": "24 m"}) == 24
    assert bridge_width({"highway": "motorway", "lanes": "4"}) == 3.3 * 4 + 1.5
    assert bridge_width({"highway": "footway"}) == 3.0
    assert bridge_width({"railway": "subway"}) == 8.0


def test_build_site_keeps_local_metres_and_roof_heights():
    origin = (40.81765, -73.961037)
    fp = [{"properties": {"height_roof": "32.8"}, "geometry": {"type": "Polygon", "coordinates": [[[-73.9612, 40.8177], [-73.9611, 40.8177], [-73.9611, 40.8178], [-73.9612, 40.8177]]]}}]
    trees = [{"dbh": "12", "location": {"type": "Point", "coordinates": [-73.961037, 40.81765]}, "tpstructure": "Full"},
             {"dbh": "3", "location": {"type": "Point", "coordinates": [-73.961, 40.8176]}, "tpstructure": "Stump"}]
    osm = {"elements": [{"type": "way", "id": 1, "tags": {"bridge": "yes", "highway": "footway", "layer": "1"},
                         "geometry": [{"lat": 40.8176, "lon": -73.9611}, {"lat": 40.8177, "lon": -73.9610}]},
                        {"type": "way", "id": 2, "tags": {"railway": "rail", "operator": "Amtrak", "tunnel": "yes"},
                         "geometry": [{"lat": 40.8170, "lon": -73.9620}, {"lat": 40.8175, "lon": -73.9615}]}]}
    site = build_site(RAMP_WAYS, "test", 100, origin, osm, trees, fp)
    assert site["trees"] == [[0.0, 0.0, 12.0]]                 # the stump is dropped
    assert site["buildings"][0]["heightM"] == 10.0             # 32.8 ft
    assert site["bridges"][0]["widthM"] == 3.0 and site["bridges"][0]["layer"] == 1
    assert len(site["ramp"]) == 2 and site["easementBufferM"] == 100
    assert [(r["id"], r["cover"]) for r in site["rails"]] == [(2, "tunnel")]   # the railways, with their cover
