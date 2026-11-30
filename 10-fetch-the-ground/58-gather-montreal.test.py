import json
import re
from pathlib import Path

import numpy as np
from shapely.geometry import Polygon

from gather_montreal import (HEIGHT_DEFAULT_M, Osm, build_buildings, building_height, census_trees, osm_trees, planimetrics, rings_of,
                             road_width, street_at_origin, street_ways, tree_size)

ORIGIN = (45.54015, -73.5947)
D = 0.0001  # about 11 m of latitude

XML = f"""<osm>
 <node id="1" lat="{45.54015}" lon="{-73.5947}"/>
 <node id="2" lat="{45.54015}" lon="{-73.5937}"/>
 <node id="3" lat="{45.54015 + D}" lon="{-73.5937}"/>
 <node id="4" lat="{45.54015 + D}" lon="{-73.5947}"/>
 <node id="5" lat="{45.54015}" lon="{-73.5957}"/>
 <node id="6" lat="45.5402" lon="-73.5945"><tag k="natural" v="tree"/><tag k="genus" v="Acer"/></node>
 <node id="7" lat="45.54016" lon="-73.5950"><tag k="highway" v="crossing"/></node>
 <way id="10"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="4"/><nd ref="1"/><tag k="building" v="yes"/><tag k="building:levels" v="3"/></way>
 <way id="11"><nd ref="5"/><nd ref="1"/><tag k="highway" v="tertiary"/><tag k="name" v="Rue Test"/><tag k="oneway" v="yes"/><tag k="lanes" v="1"/></way>
</osm>"""


def test_parse_and_streets_in_local_metres():
    osm = Osm.parse(XML)
    ways = street_ways(osm, ORIGIN, (-50, -50, 50, 50))
    assert [w["id"] for w in ways] == [11] and ways[0]["oneway"] and ways[0]["lanes"] == 1 and ways[0]["name"] == "Rue Test"
    assert ways[0]["pts"][1] == [0.0, 0.0] and ways[0]["pts"][0][0] < -50
    line, wid = street_at_origin(osm, ways)
    assert wid == 11 and line is not None


def test_building_height_prefers_tags_then_levels_then_default():
    assert building_height({"height": "12.5 m"}) == (12.5, "height")
    assert building_height({"building:levels": "3"})[1] == "levels"
    assert building_height({}) == (HEIGHT_DEFAULT_M, "default")


def test_building_prism_has_roof_first_and_closed_walls():
    osm = Osm.parse(XML)
    (_, _, tags, poly), = osm.areas(ORIGIN, lambda t: "building" in t)
    xyz, index = build_buildings([("way/10", poly, 10.0)])
    b = index[0]
    assert b["roofCount"] == 6 and b["count"] == 6 + 4 * 6 and b["offset"] == 0
    assert np.allclose(xyz[: b["roofCount"], 2], 10.0)           # the roof is flat at the height
    assert xyz[b["roofCount"]:, 2].min() == 0.0 and xyz[:, 2].max() == 10.0
    # roof triangles face up
    tri = xyz[:6].reshape(-1, 3, 3).astype(float)
    assert (np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])[:, 2] > 0).all()


def test_trees_inventory_sizes_and_osm_extras_skip_duplicates():
    osm = Osm.parse(XML)
    board = {"south": 45.5, "north": 45.6, "west": -73.7, "east": -73.5}
    rows = [{"_id": 1, "Latitude": "45.5402", "Longitude": "-73.5945", "DHP": "30", "Essence_latin": "Acer rubrum"},
            {"_id": 2, "Latitude": None, "Longitude": None}, {"_id": 3, "Latitude": "46.0", "Longitude": "-73.6"}]
    census = census_trees(rows, ORIGIN, board)
    assert len(census) == 1 and census[0]["dbhCm"] == 30.0
    assert osm_trees(osm, ORIGIN, board, census) == []           # node 6 sits on the inventory tree
    assert len(osm_trees(osm, ORIGIN, board, [])) == 1
    h, r = tree_size(30.0)
    assert 5 < h < 12 and 1 < r < 4 and tree_size(None) == (6.0, 2.5) and tree_size(500)[0] == 28.0


def test_roads_widths_and_planimetrics_cover_the_street_not_the_building():
    osm = Osm.parse(XML)
    assert road_width({"highway": "tertiary"}) == 8.0 and road_width({"highway": "x", "width": "9 m"}) == 9.0
    ways = street_ways(osm, ORIGIN, (-200, -200, 200, 200))
    (_, _, _, poly), = osm.areas(ORIGIN, lambda t: "building" in t)
    plan = planimetrics(osm, ORIGIN, ways, [poly], Polygon([(-300, -300), (300, -300), (300, 300), (-300, 300)]))
    kinds = {p["kind"] for p in plan["polygons"]}
    assert kinds == {"roadbed", "sidewalk"}
    walk = Polygon(next(p["rings"][0] for p in plan["polygons"] if p["kind"] == "sidewalk"))
    assert not walk.intersects(poly.buffer(-0.5))


def test_rings_have_no_closing_vertex_and_outer_is_counter_clockwise():
    r = rings_of(Polygon([(0, 0), (0, 10), (10, 10), (10, 0)]))[0][0]
    assert len(r) == 4 and Polygon(r).exterior.is_ccw


def test_source_names_no_area():
    src = Path(__file__).with_name("58-gather-montreal.py").read_text()
    assert not re.search(r"pere|riverside|marquette", src, re.I)
    assert "current_area" in src


def test_generated_data_when_present_agrees_with_itself():
    folders = [p for p in Path(__file__).parent.glob("data/*/provenance.json")]
    for prov in folders:
        d = json.loads(prov.read_text())
        site = json.loads((prov.parent / "site.json").read_text())
        assert len(site["buildings"]) >= d["counts"]["buildings"] - 2
        assert d["counts"]["buildingsHeightTagged"] + d["counts"]["buildingsLevelsTagged"] + d["counts"]["buildingsHeightAssumed"] >= d["counts"]["buildings"]
