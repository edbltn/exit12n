from conftest import signed_model_client
"""POST /api/decide/place: a spoken description to one place in the area's voice index, locally when the words name
it, else the model one level at a time (bands, streets, places) through the decision endpoint's gate."""
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import decide_cheaply as dc
import keep_the_votes
import walk_the_voice_index as wv

ORIGIN = {"Origin": "http://localhost:5311"}


class LevelModel(dc.DecisionModel):
    """Answers each level by the option whose text holds `wanted` (a substring), with p; counts the calls."""

    def __init__(self, wanted: dict[str, str] | None = None, p: float = 0.8, fail: bool = False) -> None:
        super().__init__(token="test-token", account="acct", model="@cf/cloudflare/clef-flash")
        self.wanted, self.p, self.fail, self.calls = wanted or {}, p, fail, 0
        self.levels: list[list[str]] = []

    def _call(self, method, url, body=None):
        self.calls += 1
        if self.fail:
            raise dc.urllib.error.URLError("down")
        q = body["questions"]["choice"]
        opts = q["criteria"]
        self.levels.append(list(opts.values()))
        pick = "none"
        for key, text in opts.items():
            if any(w in text for w in self.wanted.values()):
                pick = key
                break
        probs = {k: (self.p if k == pick else (1 - self.p) / (len(opts) - 1)) for k in opts}
        return {"result": {"answers": {"choice": {"type": "choice", "choice": pick, "probabilities": probs}}, "usage": {"input_tokens": 500}}}


@pytest.fixture
def store(tmp_path):
    return keep_the_votes.SqliteStore(tmp_path / "t.sqlite")


def client(store, model):
    app = FastAPI()
    app.state.store = store
    app.state.decider = dc.Decider(store, model)
    app.include_router(wv.router)
    return signed_model_client(app)


def place(c, question, area="riverside-85-120", **extra):
    return c.post("/api/decide/place", json={"app": "exit12n", "area": area, "question": question, **extra}, headers=ORIGIN)


def test_a_named_place_is_found_locally_without_the_model(store):
    m = LevelModel()
    c = client(store, m)
    r = place(c, "the bench by the 96th Street steps")
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["status"] == "place" and out["by"] == "local" and out["how"] == "named"
    assert out["place"]["label"] == "Stairs at W 96th St"
    assert out["place"]["tile"].startswith("t")
    cx, cy = out["place"]["centre"]
    assert abs(cx - out["place"]["x"]) <= 20 and abs(cy - out["place"]["y"]) <= 20
    assert m.calls == 0


def test_exit12n_is_the_area_with_no_key(store):
    out = place(client(store, LevelModel()), "the Saint Clair stairs", area="").json()
    assert out["place"]["label"] == "Saint Clair Stairs" and out["by"] == "local"


def test_a_street_number_narrows_to_the_places_there(store):
    out = place(client(store, LevelModel()), "the playground near 110th").json()
    assert out["status"] == "place" and out["by"] == "local"
    assert abs(out["place"]["streetAt"] - 110) <= 1.5
    out = place(client(store, LevelModel()), "somewhere around 103rd street").json()
    assert out["place"]["label"] == "W 103rd St"


def test_several_alike_go_to_the_nearest_to_the_camera(store):
    c = client(store, LevelModel())
    idx = wv.index_of("riverside-85-120")
    courts = [x for x in wv.leaves_of(idx) if x["label"].startswith("Tennis court")]
    assert len(courts) >= 2
    for t in (courts[0], courts[-1]):
        out = place(c, "the tennis courts", near=[t["x"] + 5, t["y"] - 5]).json()
        assert out["place"]["id"] == t["id"] and out["by"] == "local" and out["how"] == "nearest"


def test_the_model_walks_band_street_place_when_the_words_are_vague(store):
    m = LevelModel({"band": "W 85th St to W 89th St", "street": "Around W 89th St", "place": "Soldiers"})
    out = place(client(store, m), "that big round marble thing up the hill").json()
    assert out["by"] == "model" and out["status"] == "place", out
    assert out["place"]["label"] == "Soldiers' and Sailors' Monument"
    assert m.calls == 3
    assert [n["kind"] for n in out["path"]] == ["band", "street", "landmark"]


def test_a_walk_that_stops_part_way_is_the_deepest_area(store):
    m = LevelModel({"band": "W 85th St to W 89th St"})  # names the band, then none
    out = place(client(store, m), "somewhere down at the south end of things").json()
    assert out["status"] == "partial" and out["node"]["label"] == "W 85th St to W 89th St" and out["place"] is None


def test_without_the_model_vague_words_find_nothing(store):
    out = place(client(store, LevelModel(fail=True)), "that big round marble thing up the hill").json()
    assert out["status"] == "none" and out["place"] is None and out["node"] is None


def test_a_place_is_not_limited_by_address(store):
    """Eric, 11/22: no limit by network address. The decider's per-client window is for servers now, never asked here."""
    c = client(store, None)
    c.app.state.decider.allow_client = lambda address: False
    assert place(c, "the tennis courts").status_code == 200


def test_an_unknown_area_or_caller_is_refused(store):
    c = client(store, LevelModel())
    assert place(c, "the steps", area="../etc").status_code == 422
    assert place(c, "the steps", area="nowhere-1").status_code == 404
    r = c.post("/api/decide/place", json={"app": "exit12n", "area": "", "question": "the ramp"}, headers={"Origin": "https://evil.example"})
    assert r.status_code == 403


def test_every_level_offered_to_the_model_fits(store):
    m = LevelModel({"band": "W 115th St"})
    place(client(store, m), "a vague place nobody names", area="")
    assert all(1 < len(level) <= 254 for level in m.levels)


def test_a_distance_is_not_a_street(store):
    out = place(client(store, LevelModel()), "a spot 100 feet north of the 96th street steps").json()
    assert out["status"] == "place" and abs(out["place"]["streetAt"] - 96) <= 1.5, out


def test_the_local_steps_alone_never_ask_the_model(store):
    m = LevelModel({"band": "W 85th St to W 89th St", "street": "Around W 89th St", "place": "Soldiers"})
    out = client(store, m).post("/api/decide/place", json={"app": "exit12n", "area": "riverside-85-120", "question": "that big round marble thing", "walk": False},
                                headers=ORIGIN).json()
    assert out["status"] == "none" and m.calls == 0


def test_a_fallback_guess_is_never_walked(store):
    # past the ceiling (or with no model) the gate answers with the local guess; the walk must not follow it
    c = client(store, LevelModel(fail=True))
    out = place(c, "the tennis and the playground and the field down the river path").json()
    assert out["status"] in ("none", "place") and (out["status"] == "none" or out["by"] == "local"), out


def test_the_answer_names_its_score_the_places_that_scored_next_and_its_time(store):
    """What the voice log keeps beside the place found (54-keep-the-voice-log.py): how well it matched, and what nearly did."""
    c = client(store, LevelModel())
    got = c.post("/api/decide/place", json={"app": "exit12n", "area": "riverside-85-120", "question": "the hippo playground"}, headers=ORIGIN).json()
    assert got["place"]["id"] == "hippo-playground" and got["score"] >= 3.0 and got["ms"] >= 0
    assert 1 <= len(got["runnersUp"]) <= wv.RUNNERS_UP and "hippo-playground" not in [r["id"] for r in got["runnersUp"]]
    assert all(set(r) == {"id", "label", "score"} and r["score"] <= got["score"] for r in got["runnersUp"])
    none = c.post("/api/decide/place", json={"app": "exit12n", "area": "riverside-85-120", "question": "xyzzy plugh", "walk": False}, headers=ORIGIN).json()
    assert none["status"] == "none" and none["score"] is None and none["runnersUp"] == []


# the courts of the park north to south: W 95th, W 96th and W 120th St; "the north end" is uptown, the higher street
NORTH_COURTS = {"tennis-courts-near-w-120th-st", "over-the-tracks-119th-street-tennis-cour"}


@pytest.mark.parametrize("question", [
    # Eric's two lines of 2026-11-16, 10:08 and 10:09, word for word (the thing is split off by the page; the walk sees the place)
    "the tennis courts on the north end",
    "Add a bike rack near the tennis courts on the north end",
    "Add a bike rack to the tennis courts on the north end",
    "the northernmost tennis courts", "the uptown tennis courts", "the tennis courts at the top of the park", "the north tennis courts",
])
def test_a_direction_picks_among_places_of_the_same_kind_wherever_the_camera_is(store, question):
    c = client(store, LevelModel())
    for near in (None, [-300, -450], [700, 1240], [0, 0]):  # the camera at either end, or unknown: the words decide, not a tie-break
        out = place(c, question, **({"near": near} if near else {})).json()
        assert out["status"] == "place" and out["by"] == "local", (question, near, out)
        assert out["place"]["id"] in NORTH_COURTS, (question, near, out["place"]["id"])


@pytest.mark.parametrize("question", ["the tennis courts on the south end", "the southernmost tennis courts", "the downtown tennis courts"])
def test_south_and_downtown_pick_the_lowest_street(store, question):
    out = place(client(store, LevelModel()), question, near=[700, 1240]).json()
    assert out["place"]["id"] == "tennis-courts-near-w-95th-st", out["place"]


def test_a_street_said_still_beats_a_direction(store):
    out = place(client(store, LevelModel()), "the tennis courts by 96th on the north end").json()
    assert out["place"]["id"] == "tennis-courts-near-w-96th-st", out["place"]


def test_no_direction_no_change_the_nearest_still_wins(store):
    out = place(client(store, LevelModel()), "the tennis courts", near=[-300, -450]).json()
    assert out["place"]["id"].startswith("tennis-courts-near-w-9"), out["place"]

@pytest.mark.parametrize("line, want", [
    # Eric, 2026-11-16 10:08, from the voice log: three sets of tennis courts share the name, and he said which end
    ("Add a bike rack near the tennis courts on the north end", "tennis-courts-near-w-120th-st"),
    ("the tennis courts at the south end", "tennis-courts-near-w-95th-st"),
    ("the southern tennis courts", "tennis-courts-near-w-95th-st"),
    ("the northernmost basketball courts", "basketball-courts-near-w-110th-st"),
    ("the basketball courts at the south end of the park", "basketball-court-near-w-96th-st"),
    ("the uptown tennis courts", "tennis-courts-near-w-120th-st"),
])
def test_a_shared_name_said_with_an_end_of_the_park_is_the_one_at_that_end(store, line, want):
    """Wherever the camera is: the end said decides, not the nearest."""
    c = client(store, LevelModel())
    for near in ([293, 472], [-390, -870], [690, 1230]):
        got = c.post("/api/decide/place", json={"app": "exit12n", "area": "riverside-85-120", "question": line, "near": near, "walk": False}, headers=ORIGIN).json()
        assert got["place"]["id"] == want, (line, near, got["place"]["id"])


def test_without_an_end_said_a_shared_name_is_still_the_one_nearest_the_camera(store):
    c = client(store, LevelModel())
    ask = lambda near: c.post("/api/decide/place", json={"app": "exit12n", "area": "riverside-85-120", "question": "the tennis courts", "near": near, "walk": False}, headers=ORIGIN).json()["place"]["id"]
    assert ask([690, 1230]) == "tennis-courts-near-w-120th-st" and ask([-270, -410]) in ("tennis-courts-near-w-96th-st", "tennis-courts-near-w-95th-st")
    # "north" inside a name or as a direction to walk is not an end of the park
    got = c.post("/api/decide/place", json={"app": "exit12n", "area": "riverside-85-120", "question": "the north end of the tennis courts near 96th", "near": [690, 1230], "walk": False}, headers=ORIGIN).json()
    assert got["place"]["id"] in ("tennis-courts-near-w-96th-st", "tennis-courts-near-w-95th-st")


def test_north_of_a_place_is_a_way_from_it_not_an_end_of_the_park(store):
    """From the review: "just north of the tennis courts", said beside the courts at W 96th St, must not fly to W 120th."""
    c = client(store, LevelModel())
    ask = lambda q, near: c.post("/api/decide/place", json={"app": "exit12n", "area": "riverside-85-120", "question": q, "near": near, "walk": False}, headers=ORIGIN).json()["place"]["id"]
    assert ask("add a bench just north of the tennis courts", [-270, -410]) in ("tennis-courts-near-w-96th-st", "tennis-courts-near-w-95th-st")
    assert ask("south of the basketball courts", [329, 609]) == "basketball-courts-near-w-110th-st"
    assert ask("the tennis courts at the north end of the park", [-270, -410]) == "tennis-courts-near-w-120th-st"


def test_another_apps_server_gets_the_place_in_the_shape_it_always_had(store, monkeypatch):
    monkeypatch.setattr(dc, "SHARED_SECRET", "s3cret")
    c = client(store, LevelModel())
    body = {"app": "exit12n", "area": "riverside-85-120", "question": "the hippo playground"}
    theirs = c.post("/api/decide/place", json=body, headers={"X-Decide-Key": "s3cret"}).json()
    assert set(theirs) == {"status", "place", "node", "by", "how", "confidence", "path"}
    ours = c.post("/api/decide/place", json=body, headers=ORIGIN).json()
    assert {"score", "runnersUp", "ms"} <= set(ours)
