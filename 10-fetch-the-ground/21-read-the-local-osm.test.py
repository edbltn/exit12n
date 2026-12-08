"""The local OpenStreetMap reader: the Geofabrik extract, clipped to a box, answering the tag filters the Overpass queries
asked, in Overpass's JSON element shape. Tests read the tiny hand-made fixture in tiny-osm/; no network, no Overpass."""
import json
from pathlib import Path

import pytest

import read_the_local_osm as local
from measure_in_local_metres import Box

FIXTURE = Path(__file__).resolve().parent / "tiny-osm" / "tiny-harlem.osm"
ORIGIN = (40.81765, -73.961037)
M = 200  # the test box: 200 m each way from the origin
BOX = Box(ORIGIN[1] - M / 84_300, ORIGIN[0] - M / 111_320, ORIGIN[1] + M / 84_300, ORIGIN[0] + M / 111_320)


def read(clauses, tmp_path, box=BOX):
    return local.read_osm(box, clauses, extract=FIXTURE, clip_dir=tmp_path)["elements"]


def ids(elements, kind):
    return [e["id"] for e in elements if e["type"] == kind]


def test_ways_come_back_with_geometry_nodes_and_tags_in_overpass_json_shape(tmp_path):
    els = read([local.way({"highway": ("primary", "residential")})], tmp_path)
    primary = next(e for e in els if e["id"] == 101)
    assert primary["type"] == "way"
    assert primary["tags"] == {"highway": "primary", "name": "Riverside Drive", "lanes": "2", "oneway": "yes"}
    assert primary["nodes"] == [5, 6, 7]
    assert [set(p) for p in primary["geometry"]] == [{"lat", "lon"}] * 3
    assert primary["geometry"][1] == {"lat": pytest.approx(ORIGIN[0] - 60 / 111_320, abs=2e-6), "lon": pytest.approx(ORIGIN[1], abs=2e-6)}
    assert primary["bounds"] == {"minlat": pytest.approx(primary["geometry"][0]["lat"]), "maxlat": pytest.approx(primary["geometry"][0]["lat"]),
                                 "minlon": pytest.approx(primary["geometry"][0]["lon"]), "maxlon": pytest.approx(primary["geometry"][2]["lon"])}


def test_nodes_come_back_with_lat_lon_and_tags_and_only_the_ones_in_the_box(tmp_path):
    els = read([local.node({"natural": "tree"}), local.node({"highway": ("crossing", "traffic_signals")})], tmp_path)
    assert ids(els, "node") == [2, 3, 17]                      # tree 18 is far outside; sorted by id
    tree = next(e for e in els if e["id"] == 17)
    assert set(tree) == {"type", "id", "lat", "lon", "tags"} and tree["tags"] == {"natural": "tree", "species": "Quercus"}
    assert next(e for e in els if e["id"] == 3)["tags"]["highway"] == "traffic_signals"


def test_a_way_crossing_the_box_with_no_node_inside_is_in_and_one_wholly_outside_is_not(tmp_path):
    els = read([local.way({"highway": ("primary", "residential")})], tmp_path)
    assert ids(els, "way") == [101, 102]


def test_filters_exist_exact_one_of_and_all_must_match(tmp_path):
    assert ids(read([local.way({"barrier": "retaining_wall"})], tmp_path), "way") == [104]
    assert ids(read([local.way({"building": True})], tmp_path), "way") == [111]
    assert ids(read([local.way({"building": True, "name": "No Such Hall"})], tmp_path), "way") == []
    assert ids(read([local.way({"leisure": ("pitch", "playground")})], tmp_path), "way") == [106]
    assert ids(read([local.way({"railway": "rail"})], tmp_path), "way") == [105]


def test_clauses_are_unioned_and_elements_come_sorted_nodes_then_ways_then_relations(tmp_path):
    els = read([local.relation({"leisure": "playground"}), local.way({"highway": "footway"}), local.node({"natural": "tree"}), local.way({"leisure": "pitch"})], tmp_path)
    assert [(e["type"], e["id"]) for e in els] == [("node", 17), ("way", 100), ("way", 106), ("relation", 200)]


def test_a_multipolygon_relation_has_its_members_with_role_and_geometry(tmp_path):
    rel = read([local.relation({"leisure": "playground"})], tmp_path)[0]
    assert rel["tags"]["name"] == "Tiny Playground"
    assert [(m["type"], m["ref"], m["role"]) for m in rel["members"]] == [("way", 107, "outer"), ("way", 108, "inner")]
    outer = rel["members"][0]["geometry"]
    assert len(outer) == 5 and outer[0] == outer[-1] and set(outer[0]) == {"lat", "lon"}
    assert set(rel["bounds"]) == {"minlat", "minlon", "maxlat", "maxlon"}


def test_ways_by_id_and_a_relations_ways_inside_a_box(tmp_path):
    els = local.read_ways_by_id([100, 111, 99999], BOX, extract=FIXTURE, clip_dir=tmp_path)["elements"]
    assert ids(els, "way") == [100, 111] and all("geometry" in e for e in els)        # a missing id is just absent
    els = local.read_relation_ways(201, BOX, extract=FIXTURE, clip_dir=tmp_path)["elements"]
    assert ids(els, "way") == [109, 110] and all(len(e["geometry"]) == 2 for e in els)
    narrow = Box(BOX.west, BOX.south, BOX.west + 100 / 84_300, BOX.north)               # only way 109 reaches this strip
    assert ids(local.read_relation_ways(201, narrow, extract=FIXTURE, clip_dir=tmp_path)["elements"], "way") == [109]


def test_the_clip_is_cached_and_reused_for_the_same_box(tmp_path):
    read([local.way({"highway": True})], tmp_path)
    clips = sorted(p.name for p in tmp_path.iterdir())
    assert clips and all(n.endswith(".osm.pbf") for n in clips)
    stamp = {p: p.stat().st_mtime_ns for p in tmp_path.iterdir()}
    read([local.way({"highway": True})], tmp_path)
    assert {p: p.stat().st_mtime_ns for p in tmp_path.iterdir()} == stamp


def test_reading_without_osmium_tool_scans_the_extract_and_gets_the_same_answer(tmp_path, monkeypatch):
    with_clip = read([local.way({"highway": True}), local.node({"natural": "tree"})], tmp_path)
    monkeypatch.setattr(local.shutil, "which", lambda name: None)
    scanned = local.read_osm(BOX, [local.way({"highway": True}), local.node({"natural": "tree"})], extract=FIXTURE, clip_dir=tmp_path / "none")["elements"]
    assert scanned == with_clip


def test_a_missing_extract_says_how_to_get_it_and_does_not_download_inside_read(tmp_path):
    with pytest.raises(local.ExtractMissing, match="ensure_extract"):
        local.read_osm(BOX, [local.way({"highway": True})], extract=tmp_path / "nope.osm.pbf", clip_dir=tmp_path)


def test_ensure_extract_reuses_a_present_file_and_records_its_date_and_md5(tmp_path):
    target = tmp_path / "new-york-latest.osm.pbf"
    target.write_bytes(b"not really a pbf")
    calls = []
    got = local.ensure_extract(target, download=lambda url, dest: calls.append(url), md5_of_remote=lambda url: None)
    assert got == target and calls == []                        # present: nothing is downloaded
    info = json.loads(target.with_name(target.name + ".info.json").read_text())
    assert info["url"].startswith("https://download.geofabrik.de/") and len(info["md5"]) == 32
    assert info["size"] == len(b"not really a pbf")


def test_ensure_extract_downloads_once_with_a_plain_user_agent_when_absent(tmp_path):
    target = tmp_path / "new-york-latest.osm.pbf"
    calls = []

    def fake_download(url, dest):
        calls.append(url)
        dest.write_bytes(b"x" * 10)

    local.ensure_extract(target, download=fake_download, md5_of_remote=lambda url: None)
    local.ensure_extract(target, download=fake_download, md5_of_remote=lambda url: None)
    assert calls == [local.EXTRACT_URL]
    assert "@" not in local.USER_AGENT and "ericbolton" not in local.USER_AGENT.lower()


def test_the_readers_output_feeds_the_real_callers(tmp_path):
    """The shapes the callers expect: streets_from_elements (ways with geometry + nodes), rails_from_osm, play areas, the park finder."""
    import importlib
    surfaces = importlib.import_module("fetch_the_surfaces")
    from read_the_sources import rails_from_osm
    streets = surfaces.streets_from_elements(read(surfaces.STREET_CLAUSES, tmp_path), BOX, ORIGIN)
    kinds = {w["id"]: w["kind"] for w in streets["ways"]}
    assert kinds == {100: "footway", 101: "primary", 102: "residential", 104: "retaining_wall"}
    primary = next(w for w in streets["ways"] if w["id"] == 101)
    assert primary["name"] == "Riverside Drive" and primary["lanes"] == 2 and primary["oneway"] is True and primary["nodes"] == [5, 6, 7]
    assert primary["pts"][1] == pytest.approx((0.0, -60.0), abs=0.5)
    assert [c[2] for c in streets["crossings"]] == [2] and [s[2] for s in streets["signals"]] == [3]
    site = local.read_osm(BOX, [local.way({"railway": ("rail", "subway", "light_rail")}), local.node({"natural": "tree"})], extract=FIXTURE, clip_dir=tmp_path)
    rails = rails_from_osm(site, ORIGIN)
    assert [(r["id"], r["cover"], r["name"]) for r in rails] == [(105, "bridge", "Hudson Line")]


def test_a_way_crossing_the_box_from_beyond_the_clip_pad_is_still_found_with_or_without_osmium(tmp_path, monkeypatch):
    """One long segment, both nodes ~1.2 km out: inside the pad, so the clip keeps it and the answer matches the full scan."""
    osm = tmp_path / "long.osm"
    lat = ORIGIN[0]
    osm.write_text(f'''<?xml version="1.0"?><osm version="0.6">
<node id="1" lat="{lat}" lon="{ORIGIN[1] - 1200 / 84_300}"/><node id="2" lat="{lat}" lon="{ORIGIN[1] + 1200 / 84_300}"/>
<way id="10"><nd ref="1"/><nd ref="2"/><tag k="highway" v="primary"/></way></osm>''')
    clauses = [local.way({"highway": True})]
    clipped = local.read_osm(BOX, clauses, extract=osm, clip_dir=tmp_path / "c")["elements"]
    monkeypatch.setattr(local.shutil, "which", lambda name: None)
    scanned = local.read_osm(BOX, clauses, extract=osm, clip_dir=tmp_path / "d")["elements"]
    assert ids(clipped, "way") == ids(scanned, "way") == [10]


def test_a_redownloaded_extract_gets_a_fresh_info_file(tmp_path):
    target = tmp_path / "new-york-latest.osm.pbf"
    local.ensure_extract(target, download=lambda url, dest: dest.write_bytes(b"old"), md5_of_remote=lambda url: None)
    first = json.loads(local.info_path(target).read_text())
    target.unlink()
    local.ensure_extract(target, download=lambda url, dest: dest.write_bytes(b"newer bytes"), md5_of_remote=lambda url: None)
    second = json.loads(local.info_path(target).read_text())
    assert first["size"] == 3 and second["size"] == 11 and first["md5"] != second["md5"]
