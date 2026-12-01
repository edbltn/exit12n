from conftest import signed_model_client
import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import keep_the_votes
import resolve_the_type as rt


@pytest.mark.parametrize("label,note,type_id,family", [
    ("Reading garden", "", "add-planter-boxes", "greening"),
    ("Big shade trees", "", "add-tree", "greening"),
    ("Taco truck", "", "food-truck", "food"),
    ("Farmers market on Saturdays", "", "market-stalls", "food"),
    ("Mural", "on the retaining wall", "public-art", "art"),
    ("Bike racks", "", "add-bike-parking", "cycling"),
    ("Basketball court", "", "basketball-court", "play"),
    ("Swings and a slide", "", "playground", "play"),
    ("Kayak launch", "", "kayak-launch", "nature"),
    ("Picnic tables", "", "picnic-area", "sitting"),
    ("Wheelchair ramp", "", "add-curb-cut", "access"),  # improve-accessibility is a route: a spot gets its family's first point type
    ("Brighter lights", "it is dark at night", "add-intersection-lighting", "access"),
    ("Bus shelter", "", "add-bus-shelter", "traffic"),
    # the parkitecture of 2026-11-01, in the words people type
    ("pickle ball", "", "pickleball-court", "play"),
    ("Pickleball courts", "two of them", "pickleball-court", "play"),
    ("beach volleyball", "", "sand-volleyball-court", "play"),
    ("volleyball sand pit", "", "sand-volleyball-court", "play"),
    ("monkey bars", "", "ring-trek", "play"),
    ("monkey rings", "", "ring-trek", "play"),
    ("Handball wall", "", "handball-court", "play"),
    ("bocce", "", "bocce-court", "play"),
    ("outdoor gym", "pull-up bars", "fitness-station", "play"),
    ("dog park", "", "dog-run", "park"),
    ("public restroom", "", "comfort-station", "park"),
    ("water fountain", "", "drinking-fountain", "park"),
    ("trash cans", "", "litter-and-recycling-bins", "park"),
    ("BBQ grills", "", "barbecue-area", "food"),
    ("bandshell", "", "performance-stage", "art"),
    ("community garden", "raised beds", "community-garden", "greening"),
    ("wildflower meadow", "", "pollinator-meadow", "nature"),
    ("Splash pad", "", "spray-shower", "play"),
    ("Tennis court", "", "tennis-court", "play"),
])
def test_fallback_resolves_names_by_their_words(label, note, type_id, family):
    r = rt.fallback(label, note, "point")
    assert (r.typeId, r.familyId, r.by) == (type_id, family, "fallback")
    assert 0 < r.confidence <= 0.9


def test_fallback_keeps_the_kind_and_says_other_for_nonsense():
    lane = rt.fallback("Protected bike lane", "", "line")
    assert lane.typeId == "add-protected-bike-lane" and lane.route
    # a route-ish name drawn as a point still lands in its family, on a point type
    assert rt.fallback("Bike lane", "", "point").familyId == "cycling"
    assert rt.TAXONOMY.types[rt.fallback("Bike lane", "", "point").typeId].kind == "point"
    # family keywords alone: no type phrase, but a Greening word
    leafy = rt.fallback("Something leafy", "", "point")
    assert leafy.familyId == "greening" and leafy.confidence == 0.3
    nothing = rt.fallback("Xyzzy", "", "point")
    assert (nothing.typeId, nothing.familyId, nothing.confidence) == ("create-your-own", "other", 0.0)


def test_the_taxonomy_matches_the_client():
    fam = json.loads((rt.HERE / "proposal-families.json").read_text())
    listed = {t for f in fam["families"] for t in f["types"]}
    assert listed == set(rt.TAXONOMY.types)  # every type but create-your-own has a family, none is invented
    assert len(rt.TAXONOMY.types) == 38 + len(fam["presets"]) - 1  # City Edit's 38 and the presets, create-your-own aside; the count comes from the data
    # a route proposal typed as a stair or a track resolves to the new route types
    assert rt.fallback("Stairs down to the ramp", "", "line").typeId == "add-stairs"
    assert rt.fallback("Running track", "", "line").typeId == "jogging-loop"
    qs = rt.clef_questions("point")
    assert "none" in qs["type"]["criteria"] and len(qs["type"]["criteria"]) <= 255
    assert all(rt.TAXONOMY.types[t].kind == "point" for t in qs["type"]["criteria"] if t != "none")


class FakeClef(rt.Clef):
    """Answers like Workers AI would, and counts the requests."""

    def __init__(self, choice: str | None, p: float = 0.8, route: float = 0.1, fail: bool = False) -> None:
        super().__init__(token="test-token", account="acct")
        self.choice, self.p, self.route, self.fail, self.calls = choice, p, route, fail, 0

    def _call(self, method, url, body=None):
        self.calls += 1
        assert url.endswith("/accounts/acct/ai/run/@cf/cloudflare/clef")
        assert "NAME:\n" in body["state"] and set(body["questions"]) == {"type", "route"}
        if self.fail:
            raise rt.urllib.error.URLError("down")
        return {"result": {"answers": {"type": {"type": "choice", "choice": self.choice, "probabilities": {self.choice: self.p}},
                                       "route": {"type": "noul", "noul": self.route}}, "usage": {"input_tokens": 900}}}


@pytest.fixture
def store(tmp_path):
    return keep_the_votes.SqliteStore(tmp_path / "t.sqlite")


def client_with(store, clef):
    app = FastAPI()
    app.state.store = store
    app.state.clef = clef
    app.include_router(rt.router)
    return signed_model_client(app)


def test_clef_answers_and_is_cached_by_the_normalised_name(store):
    clef = FakeClef("add-seating", p=0.74, route=0.2)
    c = client_with(store, clef)
    r = c.post("/api/resolve-type", json={"label": "Shade umbrellas", "note": "for the hot afternoons"})
    assert r.status_code == 200
    assert r.json() == {"typeId": "add-seating", "familyId": "sitting", "confidence": 0.74, "by": "clef", "route": False}
    again = c.post("/api/resolve-type", json={"label": "  shade   UMBRELLAS!", "note": "for the hot afternoons"}).json()
    assert again["typeId"] == "add-seating" and again["by"] == "clef"
    assert clef.calls == 1  # the second name normalises to the cached one
    # the note is part of what Clef reads, so it is part of the key
    c.post("/api/resolve-type", json={"label": "Shade umbrellas", "note": "by the bus stop"})
    assert clef.calls == 2


def test_clef_failure_or_none_falls_back_and_is_not_cached(store):
    down = FakeClef("add-tree", fail=True)
    r = client_with(store, down).post("/api/resolve-type", json={"label": "Taco truck"}).json()
    assert r["by"] == "fallback" and r["typeId"] == "food-truck"
    unsure = FakeClef("none")
    c = client_with(store, unsure)
    assert c.post("/api/resolve-type", json={"label": "Taco truck"}).json()["by"] == "fallback"
    assert c.post("/api/resolve-type", json={"label": "Taco truck"}).json()["by"] == "fallback"
    assert unsure.calls == 2  # a none is asked again next time, not cached
    weak = FakeClef("add-tree", p=0.1)
    assert client_with(store, weak).post("/api/resolve-type", json={"label": "Taco truck"}).json()["typeId"] == "food-truck"


def test_without_a_token_the_fallback_answers_and_nothing_is_sent(store, monkeypatch):
    monkeypatch.delenv("CLOUDFLARE_API_TOKEN", raising=False)
    clef = rt.Clef()
    assert not clef.configured
    c = client_with(store, clef)
    r = c.post("/api/resolve-type", json={"label": "Reading garden", "kind": "point"}).json()
    assert r == {"typeId": "add-planter-boxes", "familyId": "greening", "confidence": r["confidence"], "by": "fallback", "route": False}
    assert c.post("/api/resolve-type", json={"label": ""}).status_code == 422
    assert c.post("/api/resolve-type", json={"label": "x" * 61}).status_code == 422


class ByLabelClef(FakeClef):
    """Picks a tree for 树 and a bench for anything else, so a cache collision shows as a wrong type."""

    def _call(self, method, url, body=None):
        self.choice = "add-tree" if "树" in body["state"] else "add-seating"
        return super()._call(method, url, body)


def test_unrelated_non_latin_names_do_not_share_a_cache_entry(store):
    clef = ByLabelClef(None, p=0.9)
    c = client_with(store, clef)
    tree = c.post("/api/resolve-type", json={"label": "树", "kind": "point"}).json()
    bench = c.post("/api/resolve-type", json={"label": "长椅", "kind": "point"}).json()
    assert clef.calls == 2
    assert (tree["typeId"], bench["typeId"]) == ("add-tree", "add-seating")
    # the same non-Latin name, written in a compatible form, is still one entry
    c.post("/api/resolve-type", json={"label": " 树 ", "kind": "point"})
    assert clef.calls == 2
    # a name with no letters or digits at all is never cached under an empty key
    c.post("/api/resolve-type", json={"label": "!!!", "kind": "point"})
    c.post("/api/resolve-type", json={"label": "???", "kind": "point"})
    assert clef.calls == 4


class StallingClef(FakeClef):
    """A provider that hangs for eight seconds (until released), like the auditor's stub."""

    def __init__(self) -> None:
        super().__init__("add-tree")
        self.release = threading.Event()
        self.lock = threading.Lock()

    def _call(self, method, url, body=None):
        with self.lock:
            self.calls += 1
        self.release.wait(8)
        raise rt.urllib.error.URLError("timed out")


def test_a_stalled_provider_returns_the_fallback_fast_and_never_starves_health(store):
    clef = StallingClef()
    app = FastAPI()
    app.state.store, app.state.clef = store, clef
    app.include_router(rt.router)

    @app.get("/api/health")
    def health() -> dict:  # a sync route, sharing the request thread pool like the real one
        return {"ok": True}

    def timed(c, i):
        t = time.monotonic()
        r = c.post("/api/resolve-type", json={"label": f"uncached slow {i}", "kind": "point"})
        return r.status_code, r.json()["by"], time.monotonic() - t

    try:
        with signed_model_client(app) as c, ThreadPoolExecutor(40) as pool:
            jobs = [pool.submit(timed, c, i) for i in range(40)]
            time.sleep(0.5)
            t = time.monotonic()
            assert c.get("/api/health").status_code == 200
            health_s = time.monotonic() - t
            results = [j.result() for j in jobs]
            # with every slot held by the stall (and the breaker open), the next name goes straight to the fallback
            t = time.monotonic()
            assert c.post("/api/resolve-type", json={"label": "Taco truck"}).json()["by"] == "fallback"
            assert time.monotonic() - t < 0.5
    finally:
        clef.release.set()
    assert health_s < 1.0, health_s
    assert all(s == 200 and by == "fallback" for s, by, _ in results)
    assert max(d for *_, d in results) < rt.CLEF_DEADLINE_S + 1.0, max(d for *_, d in results)
    assert clef.calls <= rt.CLEF_CONCURRENCY  # the rest never reached the provider


def test_the_breaker_opens_after_failures_and_closes_after_cooling(store, monkeypatch):
    down = FakeClef("add-tree", fail=True)
    c = client_with(store, down)
    for i in range(rt.CLEF_BREAKER_FAILURES + 3):
        assert c.post("/api/resolve-type", json={"label": f"name {i}"}).json()["by"] == "fallback"
    assert down.calls == rt.CLEF_BREAKER_FAILURES
    down.fail = False
    now = time.monotonic()
    monkeypatch.setattr(rt, "clock", lambda: now + rt.CLEF_COOLDOWN_S + 1)
    assert c.post("/api/resolve-type", json={"label": "Shade trees please"}).json()["by"] == "clef"


def test_a_malformed_provider_answer_falls_back(store):
    class Malformed(FakeClef):
        def _call(self, method, url, body=None):
            self.calls += 1
            return {"result": {"answers": ["bad"]}}

    r = client_with(store, Malformed("add-tree")).post("/api/resolve-type", json={"label": "Taco truck"})
    assert r.status_code == 200 and r.json()["typeId"] == "food-truck"
