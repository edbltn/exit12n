"""The voice index of kinds: every kind of the catalogue reachable, its own label resolving to itself, the everyday phrasings, the
ambiguous words, nonsense naming nothing, and the extent of a path left to the caller."""
import json
from pathlib import Path

import pytest

import find_the_kind_said as fk

HERE = Path(__file__).resolve().parent
DATA = json.loads((HERE / "58-voice-kinds.json").read_text())
FAMILIES_JSON = json.loads((HERE / "proposal-families.json").read_text())


def ids(line: str, **kw) -> list[str]:
    return [m.id for m in fk.resolve(line, **kw)]


def first(line: str, **kw) -> fk.Match:
    r = fk.resolve(line, **kw)
    assert r, f"{line!r} named no kind"
    return r[0]


# ── the catalogue is covered ─────────────────────────────────────────────────────────────────────────
def test_every_kind_the_catalogue_holds_is_in_the_index():
    missing = fk.catalogue_ids() - set(fk.KINDS)
    assert not missing, f"the catalogue gained kinds the voice index lacks: {sorted(missing)} (add them to 58-voice-kinds.json)"


def test_the_index_holds_no_kind_the_catalogue_does_not():
    stray = set(fk.KINDS) - fk.catalogue_ids()
    assert not stray, f"the voice index names kinds the catalogue lacks: {sorted(stray)}"


def test_the_catalogue_reads_the_add_list_the_area_files_and_the_changes():
    have = fk.catalogue_ids()
    assert {"add-bench", "add-bike-lane", "create-your-own", "remove-road", "move-tree", "tree-wanted", "bathroom-problem"} <= have
    assert len(have) >= 100
    # every type of the family table (the colours, the resolver) too
    assert {t for f in FAMILIES_JSON["families"] for t in f["types"]} <= set(fk.KINDS)


def test_every_kind_is_in_exactly_one_family_and_its_path_runs_from_the_root():
    seen = {}
    for f in fk.FAMILIES.values():
        for kid in f.kinds:
            assert kid not in seen, f"{kid} is in {seen[kid]} and {f.id}"
            seen[kid] = f.id
    assert set(seen) == set(fk.KINDS)
    m = first("bike lane")
    assert m.path == ["paths-for-cycling", "add-bike-lane"] and fk.family_of("add-bike-lane") == "paths-for-cycling"


def test_the_families_the_brief_names_exist():
    for fam in ["seating", "greening", "play-and-sport", "paths-for-walking", "paths-for-cycling", "paths-for-transit", "removals"]:
        assert fam in fk.FAMILIES and fk.FAMILIES[fam].kinds


# ── reachable, and each kind's own label resolves to itself ────────────────────────────────────────
@pytest.mark.parametrize("kid", sorted(fk.KINDS))
def test_a_kinds_own_label_resolves_to_itself(kid):
    label = fk.KINDS[kid].label
    best = first(label)
    assert best.id == kid, f"{label!r} resolved to {best.id}"
    assert best.score == 1.0 and not best.ambiguous


@pytest.mark.parametrize("kid", sorted(fk.KINDS))
def test_every_phrase_of_a_kind_names_it(kid):
    """Each phrasing the file gives a kind finds that kind first, or among the kinds it is declared ambiguous between."""
    for p in fk.KINDS[kid].say:
        r = fk.resolve(p, limit=20)
        top = [m for m in r if m.score == r[0].score or (m.ambiguous and m.said == r[0].said)] if r else []
        assert kid in [m.id for m in top], f"{p!r} (of {kid}) resolved to {[(m.id, m.score) for m in r[:4]]}"


# ── what people say ──────────────────────────────────────────────────────────────────────────────────
@pytest.mark.parametrize("line,kid", [
    ("bike path", "add-bike-lane"), ("bike lane", "add-bike-lane"), ("a bike lane", "add-bike-lane"), ("a path for bikes", "add-bike-lane"),
    ("cycle lane", "add-bike-lane"), ("bike way", "add-bike-lane"), ("bike paths", "add-bike-lane"),
    ("cycle track", "add-protected-bike-lane"), ("a protected bike lane", "add-protected-bike-lane"), ("separated bike lane", "add-protected-bike-lane"),
    ("bench", "add-bench"), ("a bench", "add-bench"), ("the benches", "add-bench"), ("park bench", "add-bench"), ("seating", "add-seating"),
    ("some chairs", "add-seating"), ("tables and chairs", "add-seating"),
    ("basketball court", "basketball-court"), ("a basketball court", "basketball-court"), ("hoops", "basketball-court"), ("shoot some hoops", "basketball-court"),
    ("tennis courts", "tennis-court"), ("pickleball", "pickleball-court"), ("bocce", "bocce-court"), ("ping-pong tables", "ping-pong-table"),
    ("a bike rack", "add-bike-parking"), ("bike racks", "add-bike-parking"), ("somewhere to lock a bike", "add-bike-parking"),
    ("a water fountain", "drinking-fountain"), ("drinking fountains", "drinking-fountain"), ("a bottle filler", "drinking-fountain"),
    ("bathrooms", "comfort-station"), ("a restroom", "comfort-station"), ("trash cans", "litter-and-recycling-bins"),
    ("a bus lane", "add-bus-lane"), ("a lane for buses", "add-bus-lane"), ("bus shelter", "add-bus-shelter"),
    ("a crosswalk", "add-crosswalk"), ("zebra crossing", "add-crosswalk"), ("speed bumps", "add-traffic-calming"), ("street lights", "add-intersection-lighting"),
    ("a footpath", "add-a-path"), ("a walking path", "add-a-path"), ("some steps", "add-stairs"), ("a footbridge", "add-pedestrian-bridge"),
    ("a playground", "playground"), ("monkey bars", "ring-trek"), ("a splash pad", "spray-shower"), ("soccer field", "mini-pitch"),
    ("farmers market", "market-stalls"), ("a food truck", "food-truck"), ("a mural", "public-art"), ("dog park", "dog-run"),
    ("planters", "add-planter-boxes"), ("a community garden", "community-garden"), ("rain garden", "rain-garden"), ("trees along the street", "add-tree-lined-street"),
    ("a tree", "add-tree"), ("more trees", "add-tree"), ("a lawn", "lawn"), ("a shade sail", "shade-sail"), ("a pergola", "pergola"),
    ("tree wanted here", "tree-wanted"), ("a sick tree", "tree-not-doing-well"),
])
def test_everyday_phrasings(line, kid):
    assert first(line).id == kid


def test_plural_article_and_hyphen_variants_are_the_lookups_work_not_listed():
    listed = {s for k in fk.KINDS.values() for s in k.say}
    for said, kid in [("bike lanes", "add-bike-lane"), ("the bike lane", "add-bike-lane"), ("some benches", "add-bench"), ("ping-pong tables", "ping-pong-table"),
                      ("an amphitheater", "amphitheater"), ("amphitheaters", "amphitheater"), ("hoop", "basketball-court"), ("citi-bike stations", "add-citibike-station")]:
        assert first(said).id == kid
    assert "bike lanes" not in listed and "the bike lane" not in listed and "benches" not in listed


def test_the_voice_tries_of_this_morning_name_the_bike_lane():
    for line in ["a bike path running the whole length", "I want a bike path running the whole length of the road", "build a bike path from the bottom of exit 12n to the top",
                 "add a bike path", "put a bike path along the road", "place a bike path"]:
        assert first(line).id == "add-bike-lane", line


def test_a_bike_path_running_the_whole_length_leaves_the_extent_to_the_caller():
    m = first("a bike path running the whole length")
    assert m.id == "add-bike-lane" and m.said == "bike path"
    assert "the whole length" in m.leftover and "bike" not in m.leftover and m.leftover == "running the whole length"
    assert len(fk.resolve("a bike path running the whole length")) == 1
    m = first("I want a bike path from the tennis courts to 120th street")
    assert m.id == "add-bike-lane" and m.leftover == "from the tennis courts to 120th street"


def test_a_thing_and_its_place_in_one_line_puts_the_thing_first():
    r = fk.resolve("Add a bike rack near the tennis courts")
    assert r[0].id == "add-bike-parking" and not r[0].in_place
    assert r[0].leftover == "near the tennis courts"
    court = next(m for m in r if m.id == "tennis-court")
    assert court.in_place and court.score < r[0].score
    assert first("put a basketball court next to the playground").id == "basketball-court"


# ── ambiguous words return every kind, and the question ──────────────────────────────────────────────
def test_accents_and_marks_are_not_in_the_way():
    assert first("a café kiosk").id == "cafe-kiosk" and first("Ping-Pong Table!").id == "ping-pong-table"


def test_a_court_names_every_court_and_asks():
    r = fk.resolve("a court", limit=20)
    assert {m.id for m in r} == set(DATA["ambiguous"]["court"]["kinds"])
    assert all(m.ambiguous and m.ask and "court" in m.ask.lower() for m in r)
    assert len({m.score for m in r}) == 1
    assert set(r[0].others) == {m.id for m in r} - {r[0].id}


@pytest.mark.parametrize("line,kinds", [
    ("a table", {"add-seating", "picnic-area", "chess-tables", "ping-pong-table"}),
    ("bikes", {"add-bike-lane", "add-bike-parking", "add-citibike-station", "bike-repair-stand"}),
    ("a garden", {"community-garden", "add-planter-boxes", "rain-garden", "pollinator-meadow"}),
    ("the sidewalk", {"widen-sidewalk", "improve-sidewalk", "fix-broken-sidewalk"}),
    ("a ramp", {"improve-accessibility", "add-curb-cut"}),
    ("a place to sit", {"add-bench", "add-seating"}),
])
def test_other_ambiguous_words_return_more_than_one(line, kinds):
    r = fk.resolve(line, limit=20)
    assert {m.id for m in r} == kinds and all(m.ambiguous for m in r)


def test_a_likely_kind_leads_an_ambiguous_phrase_by_a_hair():
    r = fk.resolve("somewhere to sit")
    assert [m.id for m in r] == ["add-bench", "add-seating"] and 0 < r[0].score - r[1].score <= 0.02
    assert fk.resolve("a seat")[0].id == "add-bench"


def test_a_phrase_that_names_two_kinds_without_saying_so_stops_the_file_loading():
    data = json.loads(json.dumps(DATA))
    data["families"][0]["kinds"][1]["say"].append("bench")  # a bench is also movable seating
    with pytest.raises(fk.VoiceIndexError, match="bench"):
        fk.VoiceIndex(data, fk.catalogue_labels())
    data = json.loads(json.dumps(DATA))
    data["ambiguous"]["lawn"] = {"kinds": ["lawn"], "likely": None, "ask": "?"}  # declared, but it names one kind
    with pytest.raises(fk.VoiceIndexError, match="lawn"):
        fk.VoiceIndex(data, fk.catalogue_labels())
    data = json.loads(json.dumps(DATA))
    next(k for f in data["families"] for k in f["kinds"] if k["id"] == "mini-pitch")["say"].append("court")  # a court said bare now also names this kind: the declaration must say so
    with pytest.raises(fk.VoiceIndexError, match="court"):
        fk.VoiceIndex(data, fk.catalogue_labels())


def test_no_phrase_of_the_real_file_names_two_kinds_unless_declared():
    seen: dict[tuple, set[str]] = {}
    for kid, k in fk.KINDS.items():
        for p in [*k.say, *fk.label_phrases(k.label)]:
            seen.setdefault(fk.phrase_key(p), set()).add(kid)
    declared = {fk.phrase_key(t) for t in DATA["ambiguous"]}
    both = {key for key, who in seen.items() if len(who) > 1}
    assert both <= declared, f"phrases naming two kinds, not declared: {sorted(' '.join(k) for k in both - declared)}"


# ── nonsense and what is not a kind ──────────────────────────────────────────────────────────────────
@pytest.mark.parametrize("line", ["", "   ", "blah blah", "xyzzy", "the whole length", "from the top to the bottom", "what time is it", "yes", "hello there", "120th street", "near the entrance", "a thing"])
def test_nonsense_names_nothing(line):
    assert fk.resolve(line) == []


# ── changes to what is here today ────────────────────────────────────────────────────────────────────
@pytest.mark.parametrize("line", ["close the road", "close the road to cars", "no cars", "pedestrianize", "pedestrianize the street", "make it car free", "close the ramp",
                                  "remove the road", "get rid of the off ramp", "shut the road"])
def test_closing_the_road_is_the_road_removal(line):
    m = first(line)
    assert m.id == "remove-road" and m.change == "remove" and m.path == ["removals", "remove-road"], line


@pytest.mark.parametrize("line,kid", [
    ("take out that tree", "remove-tree"), ("cut down the tree", "remove-tree"), ("remove the trees", "remove-tree"),
    ("get rid of the tennis court", "remove-court"), ("remove the basketball court", "remove-court"), ("take out a court", "remove-court"),
    ("get rid of the playground", "remove-playground"), ("remove the plaza", "remove-plaza"), ("remove the path", "remove-path"), ("take out the footpath", "remove-path"),
    ("tear down the building", "remove-building"), ("demolish the shed", "remove-building"),
    ("move the tree", "move-tree"), ("relocate the tennis court", "move-court"), ("move the playground over", "move-playground"), ("shift the path", "move-path"),
])
def test_a_change_verb_and_a_noun_find_the_change_kind(line, kid):
    m = first(line)
    assert m.id == kid and m.change == kid.split("-")[0], line
    assert not m.ambiguous  # every court says "the court"


def test_a_change_to_a_thing_with_no_change_kind_is_that_thing_with_the_change_said():
    m = first("remove the bench")
    assert m.id == "add-bench" and m.change == "remove"
    assert first("take out the bike lane").change == "remove"
    assert fk.resolve("move the road") == []  # a road is only closed
    assert first("get rid of the tree lined street").id == "add-tree-lined-street"


def test_a_change_word_that_is_part_of_a_place_or_a_phrase_is_not_a_change():
    assert first("put a bench close to the water").change is None
    assert first("add a bench close by the courts").id == "add-bench"
    assert first("remove scaffolding").id == "clear-sidewalk-obstruction"
    assert first("ban turn on red").id == "ban-turn-on-red"
    assert first("add a tree").change is None


# ── the filters, the scores and what the model is shown ───────────────────────────────────────────────
def test_a_drawing_kind_keeps_only_that_kind_and_only_keeps_an_areas_list():
    assert ids("path", kind="line") == ["add-a-path"] and ids("path", kind="point") == []
    assert ids("a court", only={"tennis-court", "basketball-court"}) == ["tennis-court", "basketball-court"]
    assert ids("a bench", only={"drinking-fountain"}) == []


def test_scores_are_a_name_over_a_hint():
    assert first("bench").score == 1.0
    assert first("park bench").score == 0.9
    assert first("a bike path running the whole length").score < first("bike path").score
    assert 0.5 <= first("a bike path running the whole length").score < 0.9


def test_the_outline_lists_families_then_kinds_with_phrasings_for_the_model():
    o = fk.outline()
    for fam in fk.FAMILIES.values():
        assert f"{fam.id} — {fam.label}" in o
    for kid in fk.KINDS:
        assert f"\n  {kid} (" in "\n" + o, kid
    assert "add-bench (point): bench, park bench" in o and "a place to sit" in o
    assert "remove-road (point): remove / close / take out + road" in o
    assert len(o) < 14000


def test_the_outline_can_hold_one_drawing_kind_or_leave_the_changes_out():
    lines = fk.outline(kind="line")
    assert "add-bike-lane (line)" in lines and "add-bench" not in lines and "(point)" not in lines
    no_changes = fk.outline(include_changes=False)
    assert "remove-road" not in no_changes and "move-tree" not in no_changes and "add-tree (" in no_changes
    assert "add-bench" not in fk.outline(only={"drinking-fountain"}) and "drinking-fountain" in fk.outline(only={"drinking-fountain"})


def test_a_shortlist_is_the_outline_of_the_kinds_the_words_hint_at_and_their_siblings():
    s = fk.shortlist("a bike path running the whole length")
    assert "add-bike-lane" in s and "add-protected-bike-lane" in s and "add-bench" not in s


# ── the data is a data file ──────────────────────────────────────────────────────────────────────────
def test_the_module_is_standalone():
    import ast
    tree = ast.parse((HERE / "58-find-the-kind-said.py").read_text())
    imported = {a.name.split(".")[0] for n in ast.walk(tree) if isinstance(n, ast.Import) for a in n.names}
    imported |= {n.module.split(".")[0] for n in ast.walk(tree) if isinstance(n, ast.ImportFrom) and n.module}
    assert imported <= {"__future__", "json", "re", "dataclasses", "pathlib", "typing", "unicodedata"}, imported  # standard library only, no decide route


def test_the_file_is_sound():
    assert DATA["format"] == "exit12n.voice_kinds/1"
    for f in DATA["families"]:
        assert f["kinds"], f["id"]
        for k in f["kinds"]:
            assert k["kind"] in ("point", "line")
            assert len(set(map(fk.phrase_key, k.get("say", [])))) == len(k.get("say", [])), f"{k['id']} lists a phrase twice (or a plural of one)"
            assert all(fk.phrase_key(p) for p in k.get("say", []))
            if not k["id"].startswith(("remove-", "move-")):
                assert len(k["say"]) >= 3, f"{k['id']} has too few phrasings"
    assert [k for f in DATA["families"] for k in f["kinds"] if k["id"] == "create-your-own"]
