"""The voice index of each area: built from the area's own data, every spoken example resolves locally to one tile in
the right place, and every level fits one model question."""
import json
import math
from pathlib import Path

import sys

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "65-speak-to-the-map"), str(ROOT / "40-vote-on-proposals")]

import build_the_voice_index as bvi  # noqa: E402
import decide_cheaply as dc  # noqa: E402


@pytest.fixture(scope="module", params=["", "riverside-85-120"])
def built(request):
    return request.param, bvi.build(request.param, ROOT)


def leaves(index):
    return bvi.all_leaves(index["root"])


def resolve(index, said):
    """The flat local match the endpoint tries first (53-walk-the-voice-index.py)."""
    ls = leaves(index)
    got = dc.match_locally(said, [bvi.as_choice(x) for x in ls])
    return got, next((x for x in ls if got.best and x["id"] == got.best.id), None)


def test_every_level_fits_one_question_and_every_leaf_has_a_tile(built):
    key, index = built
    assert index["tileM"] == bvi.TILE_M

    def walk(node, depth):
        kids = node.get("children") or node.get("places") or []
        assert 0 < len(kids) <= bvi.MAX_OPTIONS, node["label"]
        assert len({k["id"] for k in kids}) == len(kids)
        for k in kids:
            if "children" in k or "places" in k:
                walk(k, depth + 1)
            else:
                assert k["tile"] == bvi.tile_of(k["x"], k["y"])
                assert k["label"] and k["kind"]
    walk(index["root"], 0)
    ids = [x["id"] for x in leaves(index)]
    assert len(set(ids)) == len(ids)
    assert len(ids) >= (80 if key else 10)


def test_the_levels_are_street_bands_then_streets_then_places(built):
    _, index = built
    bands = index["root"]["children"]
    assert all(b["kind"] == "band" for b in bands)
    streets = [s for b in bands for s in b["children"]]
    assert all(s["kind"] == "street" and "places" in s for s in streets)
    # the bands run in street order, south to north
    lows = [b["streets"][0] for b in bands]
    assert lows == sorted(lows)


def test_the_build_is_the_file_on_disk(built):
    key, index = built
    on_disk = json.loads(bvi.index_path(key, ROOT).read_text())
    assert on_disk == json.loads(json.dumps(index)), "run 65-speak-to-the-map/50-build-the-voice-index.py"


def street_y(index, n):
    return next(x for x in leaves(index) if x["kind"] == "street" and x.get("street") == n)["y"]


RIVERSIDE = [
    ("the bench by the 96th Street steps", "steps", 96),
    ("near the Soldiers' and Sailors' Monument", "landmark", 89),
    ("take me to the soldiers and sailors monument", "landmark", 89),
    ("ninety sixth street", "street", 96),
    ("the 116th street entrance", None, 116),
    ("the hippo playground", None, 91),
    ("west 103rd street", "street", 103),
]
# Exit 12N's grid bends in Manhattanville (W 125th St runs north-west to the river), so its places are checked by name
# and by distance from the poster at the ramp's north end (36-open-at-the-ramp.ts's POSTER_AT, beside St Clair Place).
POSTER = (-60, -47)
EXIT12N = [
    ("the Saint Clair stairs", "Saint Clair Stairs", 150),
    ("north end of the ramp", "North end of the ramp", 60),
    ("the middle of the ramp", "The middle of the ramp", None),
]


@pytest.mark.parametrize("said,kind,near_street", RIVERSIDE)
def test_riverside_examples_resolve_locally(said, kind, near_street):
    index = bvi.build("riverside-85-120", ROOT)
    got, leaf = resolve(index, said)
    assert got.sure, (said, got)
    assert kind is None or leaf["kind"] == kind, leaf
    assert abs(leaf["streetAt"] - near_street) <= 1.5, leaf


@pytest.mark.parametrize("said,label,within_m", EXIT12N)
def test_exit12n_examples_resolve_locally(said, label, within_m):
    index = bvi.build("", ROOT)
    got, leaf = resolve(index, said)
    assert got.sure, (said, got)
    assert leaf["label"] == label, leaf
    if within_m is not None:
        assert math.hypot(leaf["x"] - POSTER[0], leaf["y"] - POSTER[1]) <= within_m, leaf


def test_the_restored_ramp_keeps_both_source_ends_on_the_board():
    index = bvi.build("", ROOT)
    north = resolve(index, "north end of the ramp")[1]
    assert north["label"] == "North end of the ramp"
    assert any(p["label"] == "South end of the ramp" for p in leaves(index))
    ramp = next(f for f in index["features"] if f["id"] == "osm-way:5669370")
    assert ramp["ends"]["bottom"] == [-521.1, -789.1]


def test_spoken_numbers():
    assert bvi.ordinal_words(96) == "ninety sixth"
    assert bvi.ordinal_words(116) == "one hundred sixteenth"
    assert bvi.ordinal_words(120) == "one hundred twentieth"
    assert bvi.ordinal_words(101) == "one hundred first"
    assert bvi.ordinal_words(85) == "eighty fifth"
    assert "a hundred and sixteenth street" in bvi.street_names(116)
    assert "116 street" in bvi.street_names(116)


def test_a_tennis_court_near_a_street_is_the_one_there():
    index = bvi.build("riverside-85-120", ROOT)
    tennis = [x for x in leaves(index) if "tennis" in x["label"].lower()]
    assert tennis
    t = tennis[0]
    got, leaf = resolve(index, f"the tennis courts at {round(t['streetAt'])}th street")
    assert leaf and "tennis" in leaf["label"].lower() and abs(leaf["streetAt"] - t["streetAt"]) <= 1.5


# ── every facility sayable by name (brief B2, 2026-11-15: "where kids ride skateboards up near the hundred and tenth" found nothing) ──
@pytest.mark.parametrize("key", ["riverside-85-120"])
def test_the_skate_park_is_sayable(key):
    index = bvi.build(key, ROOT)
    for said in ["the skate park", "skatepark", "where the kids skateboard"]:
        got, leaf = resolve(index, said)
        assert leaf is not None and "skate" in leaf["label"].lower(), (key, said, leaf)


def test_every_facility_place_and_name_is_a_place():
    index = bvi.build("riverside-85-120", ROOT)
    labels = {x["label"] for x in leaves(index)}
    park = json.loads((ROOT / "10-fetch-the-ground/data/riverside-85-120/in-the-park.json").read_text())
    for f in park["facilities"]:
        for name in (f.get("place"), f.get("name")):
            if name and name != "Riverside Park":
                assert any(bvi.plain(name) in bvi.plain(lab) for lab in labels), name


def test_exit12n_keeps_the_court_on_the_retained_board():
    index = bvi.build("", ROOT)
    assert any("Tennis" in p["label"] for p in leaves(index))


def test_a_street_said_without_the_word_street():
    assert "a hundred and tenth" in bvi.street_names(110)
    assert "ninety sixth" in bvi.street_names(96)


def test_exit12n_voice_places_are_on_the_retained_board():
    index = bvi.build("", ROOT)
    region = json.loads((ROOT / "10-fetch-the-ground/data/region.json").read_text())
    bounds = region["neighbourhood"]["outlines"]
    assert all(any(bvi.point_in(p["x"], p["y"], ring) for ring in bounds) for p in leaves(index))


@pytest.mark.parametrize("said,end", [("the top of the ramp", "North end of the ramp"),
                                      ("the end of the off-ramp", "North end of the ramp"),
                                      ("the middle of the ramp", "The middle of the ramp")])
def test_the_ramps_ends_by_name(said, end):
    got, leaf = resolve(bvi.build("", ROOT), said)
    assert got.sure and leaf["label"] == end, (said, leaf and leaf["label"])


def test_a_house_named_after_someone_is_sayable_by_what_it_is():
    """From probing the live index (2026-11-16): "the volunteer house" found nothing; its name is the Peter Jay Sharp
    Volunteer House, as the 102nd Street Field House was already "the field house"."""
    index = bvi.build("riverside-85-120", ROOT)
    for said in ("the volunteer house", "take me to the volunteer house"):
        got, leaf = resolve(index, said)
        assert got.sure and leaf["id"] == "peter-jay-sharp-volunteer-house", (said, got, leaf and leaf["id"])
    got, leaf = resolve(index, "the field house")
    assert got.sure and leaf["id"] == "102nd-street-field-house"


def test_the_promenade_is_sayable_by_what_it_is():
    """From probing on 2026-11-16: "the promenade" found nothing, though the Terrace Promenade is the only one."""
    index = bvi.build("riverside-85-120", ROOT)
    for said in ("the promenade", "take me to the promenade"):
        got, leaf = resolve(index, said)
        assert got.sure and leaf["id"] == "terrace-promenade-south", (said, got, leaf and leaf["id"])


@pytest.mark.parametrize("said", ["the clay courts", "clay tennis court", "the clay tennis courts", "red clay courts"])
def test_the_clay_courts_are_said_as_clay_and_are_the_ones_at_w_95th_and_w_96th(said):
    """Riverside Park's clay courts (NYC Parks' M071-ZN23-TENNIS-1 to 10, "Tennis, Clay") are where the place walk puts "the
    clay courts", from anywhere; the hard courts at W 120th St (M071-ZN17, "Tennis, Asphalt") are not (Eric, 2026-11-16)."""
    import walk_the_voice_index as wv
    wv.index_of.cache_clear(); wv._leaf_choices.cache_clear()
    for near in ([700, 1240], [0, 0], [-280, -440]):
        found = wv.find_locally("riverside-85-120", said, near)
        assert found is not None, said
        place = found[0]
        assert place["nearStreet"] in (95, 96), (said, near, place["id"])


def test_gazetteer_is_additive_area_aware_and_source_backed(built):
    key, index = built
    features = index['features']
    assert len({f['id'] for f in features}) == len(features)
    assert all(f['source'] and f['geometry'] in ('point', 'line', 'area') for f in features)
    ramp = [f for f in features if f['kind'] == 'ramp']
    if key:
        assert not ramp
    else:
        assert len(ramp) == 1
        assert 'Exit 12N' in ramp[0]['aka']
        assert ramp[0]['ends']['top'] == [-24.2, -15.8]
        assert ramp[0]['ends']['bottom'] == [-521.1, -789.1]
        assert any(z is not None for z in ramp[0]['elevations'][0])


def test_long_named_paths_have_one_shared_geometry(built):
    key, index = built
    streets = bvi.read(bvi.data('10-fetch-the-ground', key, 'streets.json', ROOT))['ways']
    for w in streets:
        if (w.get('name') and w['kind'] in bvi.PATH_KINDS and bvi.numbered(w['name']) is None
                and any(p['label'] == w['name'] or p['label'].startswith(w['name'] + ' at W ') for p in leaves(index))):
            matching = [f for f in index['features'] if f['label'] == w['name'] and f['geometry'] == 'line']
            assert matching, w['name']
            assert any(w['pts'] == part for f in matching for part in f['parts'])


def test_dem_samples_use_cell_centres_not_pixel_corners():
    from measure_in_local_metres import local_xy
    meta = bvi.read(bvi.data('10-fetch-the-ground', '', 'heights.json', ROOT))
    values = bvi.array.array('h', bvi.gzip.decompress(bvi.data('10-fetch-the-ground', '', 'heights.i16.gz', ROOT).read_bytes()))
    row, col = 800, 800
    # Inside the southeast portion of this pixel; nearest centre remains this pixel.
    lon = meta['bbox'][0] + (col + 0.9) * meta['cellLonDeg']
    lat = meta['bbox'][3] - (row + 0.9) * meta['cellLatDeg']
    xy = local_xy(lat, lon, (meta['origin']['lat'], meta['origin']['lon']))
    expected = round(values[row * meta['width'] + col] * meta['int16']['scale'] + meta['int16']['offset'], 2)
    assert bvi.elevation_sampler('', ROOT)(*xy) == expected

@pytest.mark.parametrize('said,label', [
    ('west 125th street', 'W 125th St'),
    ('st clair place', 'Saint Clair Place'),
])
def test_exit12n_restored_streets_resolve_to_a_point_on_the_board(said, label):
    from measure_in_local_metres import point_in_polygons
    index = bvi.build('', ROOT)
    match, leaf = resolve(index, said)
    assert match.sure and leaf['label'] == label
    region = json.loads((ROOT / '10-fetch-the-ground/data/region.json').read_text())
    assert point_in_polygons((leaf['x'], leaf['y']), region['neighbourhood']['outlines'])


# The production log of 2026-11-22: a thing asked for at the mouth of the railway tunnel found no place, because the
# index had no railway. The open tracks and the mouth where the line leaves its tunnel are places on Exit 12N's board
# (site.json's rails); Riverside's line runs under the park the whole way, so it gets neither. Made-up wordings.
@pytest.mark.parametrize("said,label", [
    ("the tunnel", "Railway tunnel mouth"),
    ("where the trains come out of the tunnel", "Railway tunnel mouth"),
    ("the amtrak tunnel exit", "Railway tunnel mouth"),
    ("the railroad tunnel", "Railway tunnel mouth"),
    ("the train tracks", "Railway tracks"),
    ("the amtrak line", "Railway tracks"),
])
def test_the_railway_and_its_tunnel_mouth_are_places_on_exit12n(said, label):
    index = bvi.build("", ROOT)
    got, leaf = resolve(index, said)
    assert got.sure and leaf and leaf["label"] == label, (said, got, leaf)
    site = json.loads((ROOT / "10-fetch-the-ground/data/site.json").read_text())
    rails = [f for f in site["features"] if f["kind"] == "rail"]
    if label == "Railway tunnel mouth":  # where an underground stretch of a line meets an open one
        mouths = [p for u in rails if u["underground"] for o in rails if not o["underground"] and o["name"] == u["name"]
                  for p in (u["pts"][0], u["pts"][-1]) for q in (o["pts"][0], o["pts"][-1]) if math.hypot(p[0] - q[0], p[1] - q[1]) < 8]
        assert min(math.hypot(leaf["x"] - p[0], leaf["y"] - p[1]) for p in mouths) < 10, leaf


def test_riverside_has_no_railway_place_its_line_is_underground():
    index = bvi.build("riverside-85-120", ROOT)
    assert not [x for x in leaves(index) if x["label"] in ("Railway tunnel mouth", "Railway tracks")]


# The roads the ramp joins, as the workshop and the log say them ("the highway", "the road"): the parkway and 12th
# Avenue, each once, where they pass nearest the ramp; and Sakura Park by its trees. Made-up wordings.
@pytest.mark.parametrize("said,label", [
    ("the highway", "Henry Hudson Parkway at the ramp"),
    ("the west side highway", "Henry Hudson Parkway at the ramp"),
    ("the parkway", "Henry Hudson Parkway at the ramp"),
    ("12th avenue", "12th Avenue at the ramp"),
    ("twelfth avenue", "12th Avenue at the ramp"),
    ("the cherry blossoms", "Sakura Park"),
])
def test_the_roads_the_ramp_joins_and_the_cherry_trees(said, label):
    index = bvi.build("", ROOT)
    got, leaf = resolve(index, said)
    assert got.sure and leaf and leaf["label"] == label, (said, got, leaf)
    if "at the ramp" in label:
        ramp = [x for x in leaves(index) if x["kind"] == "ramp"]
        assert min(math.hypot(leaf["x"] - r["x"], leaf["y"] - r["y"]) for r in ramp) < 120, leaf


def test_the_bare_cherry_trees_are_not_sakura_park():
    # Cherry Walk is the cherry path: the bare words name no one park (review, 11/23, finding g)
    index = bvi.build("", ROOT)
    for said in ("the cherry trees", "cherry trees"):
        got, leaf = resolve(index, said)
        assert not (got.sure and leaf and leaf["label"] == "Sakura Park"), (said, got, leaf)


# Harlem: the East Harlem side from E 125th St up, its streets on both sides of Fifth Avenue's line, the bridges' Manhattan
# ends, the Drive, and the entries at E 131st and E 132nd St (Eric, 11/24)
HARLEM = [
    ("east 127th street", "street", 127),
    ("127th street", "street", 127),
    ("east 125th street", "street", 125),
    ("the 131st street entrance", "street", 131),
    ("132nd street entrance", "street", 132),
    ("west 139th street", "street", 139),
    ("harlem river drive and 130th", "street", 130),
    ("the willis avenue bridge", "bridge", 125),
    ("third avenue bridge", "bridge", 129),
    ("the randall's island connector", "bridge", 125),
    ("harlem river drive", "street", None),
]


@pytest.fixture(scope="module")
def harlem():
    return bvi.build("harlem-esplanade", ROOT)


@pytest.mark.parametrize("said,kind,near_street", HARLEM)
def test_harlem_examples_resolve_locally(harlem, said, kind, near_street):
    got, leaf = resolve(harlem, said)
    assert got.sure, (said, got)
    assert leaf["kind"] == kind, leaf
    assert near_street is None or abs(leaf["streetAt"] - near_street) <= 1.5, leaf


def test_harlem_names_its_streets_by_their_side_and_never_the_bronx(harlem):
    labels = {x["label"] for x in leaves(harlem)}
    assert "E 127th St" in labels and "W 139th St" in labels
    assert not any(l.startswith("W 12") for l in labels)   # the East side's streets are not called West
    assert all(abs(x["streetAt"]) < 200 for x in leaves(harlem))
    bands = [b["label"] for b in harlem["root"]["children"]]
    assert bands[0].startswith("E 125th St")


def test_harlem_file_on_disk_is_the_build(harlem):
    assert json.loads(bvi.index_path("harlem-esplanade", ROOT).read_text()) == json.loads(json.dumps(harlem, ensure_ascii=False))
