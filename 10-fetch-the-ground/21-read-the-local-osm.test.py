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


# ---- New York and New Jersey: a box across the Hudson gets both sides

NJ_LON = -73.978                       # the Edgewater side of the river, west of the fixture's Harlem
RIVER = Box(-73.980, BOX.south, BOX.east, BOX.north)
EAST_OF_NJ = Box(-73.852, 40.840, -73.848, 40.844)      # the Bronx: east of anything New Jersey reaches


def write_osm(path, body):
    path.write_text(f'<?xml version="1.0"?><osm version="0.6">{body}</osm>')
    return path


def two_states(monkeypatch, ny, nj):
    new_york, new_jersey = local.REGIONS
    monkeypatch.setattr(local, "REGIONS", (new_york._replace(extract=ny), new_jersey._replace(extract=nj)))


def read_both(box, clauses, tmp_path):
    return local.read_osm(box, clauses, clip_dir=tmp_path / "clips")


def jersey(tmp_path, extra=""):
    lat = ORIGIN[0]
    return write_osm(tmp_path / "new-jersey-latest.osm", f'''
<node id="901" lat="{lat}" lon="{NJ_LON}"/><node id="902" lat="{lat + 0.0005}" lon="{NJ_LON}"/>
<node id="903" lat="{lat}" lon="{NJ_LON + 0.0003}"><tag k="natural" v="tree"/></node>
<way id="900" version="1"><nd ref="901"/><nd ref="902"/><tag k="highway" v="primary"/><tag k="name" v="River Road"/></way>{extra}''')


def test_a_box_spanning_the_river_returns_features_from_both_files(tmp_path, monkeypatch):
    two_states(monkeypatch, FIXTURE, jersey(tmp_path))
    got = read_both(RIVER, [local.way({"highway": "primary"}), local.node({"natural": "tree"})], tmp_path)["elements"]
    assert ids(got, "way") == [101, 900] and ids(got, "node") == [17, 903]
    assert [e["type"] for e in got] == ["node", "node", "way", "way"]           # still nodes, then ways, each by id


def test_a_box_fully_in_new_york_reads_only_new_york(tmp_path, monkeypatch):
    ny = write_osm(tmp_path / "new-york-latest.osm", '''
<node id="1" lat="40.842" lon="-73.851"/><node id="2" lat="40.842" lon="-73.849"/>
<way id="10"><nd ref="1"/><nd ref="2"/><tag k="highway" v="primary"/></way>''')
    two_states(monkeypatch, ny, tmp_path / "no-new-jersey-here.osm.pbf")       # opening it would raise
    got = read_both(EAST_OF_NJ, [local.way({"highway": True})], tmp_path)
    assert ids(got["elements"], "way") == [10]
    assert got["source"]["extract"] == "new-york-latest.osm"
    assert all(p.name.startswith("new-york") for p in (tmp_path / "clips").iterdir())


def test_a_box_that_reaches_new_jersey_without_its_extract_fails_rather_than_dropping_a_side(tmp_path, monkeypatch):
    two_states(monkeypatch, FIXTURE, tmp_path / "new-jersey-latest.osm.pbf")
    with pytest.raises(local.ExtractMissing, match="new-jersey"):
        read_both(RIVER, [local.way({"highway": True})], tmp_path)


def test_what_both_files_hold_comes_once_with_the_fuller_geometry(tmp_path, monkeypatch):
    nodes = ''.join(f'<node id="{i}" lat="{ORIGIN[0]}" lon="{lon}"/>' for i, lon in ((801, -73.979), (802, -73.970), (803, -73.962)))
    tags = '<tag k="highway" v="trunk"/>'
    ny = write_osm(tmp_path / "new-york-latest.osm", nodes[nodes.index('<node id="802"'):]       # New York lacks the western node
                   + f'<way id="800"><nd ref="801"/><nd ref="802"/><nd ref="803"/>{tags}</way>')
    nj = write_osm(tmp_path / "new-jersey-latest.osm", nodes + f'<way id="800"><nd ref="801"/><nd ref="802"/><nd ref="803"/>{tags}</way>')
    two_states(monkeypatch, ny, nj)
    got = read_both(RIVER, [local.way({"highway": "trunk"})], tmp_path)["elements"]
    assert ids(got, "way") == [800]
    assert got[0]["nodes"] == [801, 802, 803] and len(got[0]["geometry"]) == 3
    assert got[0]["bounds"]["minlon"] == pytest.approx(-73.979)


def test_a_relation_across_the_border_gets_each_member_from_the_file_that_has_it(tmp_path, monkeypatch):
    lat = ORIGIN[0]
    rel = ('<relation id="700"><member type="way" ref="701" role="outer"/><member type="way" ref="702" role="outer"/>'
           '<tag k="leisure" v="park"/></relation>')

    def half(path, way_id, first_node, lon):
        return write_osm(path, f'<node id="{first_node}" lat="{lat}" lon="{lon}"/><node id="{first_node + 1}" lat="{lat + 0.0005}" lon="{lon}"/>'
                               f'<way id="{way_id}"><nd ref="{first_node}"/><nd ref="{first_node + 1}"/></way>{rel}')

    two_states(monkeypatch, half(tmp_path / "new-york-latest.osm", 701, 711, -73.961), half(tmp_path / "new-jersey-latest.osm", 702, 721, NJ_LON))
    got = read_both(RIVER, [local.relation({"leisure": "park"})], tmp_path)["elements"]
    assert ids(got, "relation") == [700]
    assert [(m["ref"], len(m["geometry"])) for m in got[0]["members"]] == [(701, 2), (702, 2)]
    assert got[0]["bounds"]["minlon"] == pytest.approx(NJ_LON) and got[0]["bounds"]["maxlon"] == pytest.approx(-73.961)


def test_the_source_label_names_every_extract_that_was_read_with_its_date(tmp_path, monkeypatch):
    nj = jersey(tmp_path)
    ny = write_osm(tmp_path / "new-york-latest.osm", "")
    for path, day in ((ny, "2026-12-07"), (nj, "2026-12-09")):
        local.info_path(path).write_text(json.dumps({"replication_timestamp": day + "T21:21:00Z"}))
    two_states(monkeypatch, ny, nj)
    assert read_both(RIVER, [local.way({"highway": True})], tmp_path)["source"]["label"] == \
        "OpenStreetMap (Geofabrik New York extract 2026-12-07, New Jersey extract 2026-12-09)"
    assert local.source_label(box=EAST_OF_NJ) == "OpenStreetMap (Geofabrik New York extract 2026-12-07)"


def test_ensure_extract_for_new_jersey_downloads_new_jerseys_file(tmp_path):
    target = tmp_path / "new-jersey-latest.osm.pbf"
    calls = []

    def fake_download(url, dest):
        calls.append(url)
        dest.write_bytes(b"nj")

    local.ensure_extract(target, download=fake_download, md5_of_remote=lambda url: None)
    assert calls == ["https://download.geofabrik.de/north-america/us/new-jersey-latest.osm.pbf"]
    assert json.loads(local.info_path(target).read_text())["url"] == calls[0]
