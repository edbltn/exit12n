from conftest import signed_model_client
import json
import logging
import threading
import time

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import decide_cheaply as dc
import keep_the_votes

ORIGIN = {"Origin": "http://localhost:5311"}
ACTIONS = [
    {"id": "vote-up", "label": "Vote for the open proposal", "description": "Say you like it: a plus.", "keywords": ["i like this", "yes", "plus", "vote for it", "love it"]},
    {"id": "vote-down", "label": "Vote against the open proposal", "description": "Say you do not want it: a minus.", "keywords": ["i dont like this", "no", "minus", "vote against"]},
    {"id": "toggle-trees", "label": "Turn the trees off or on", "description": "Show or hide the trees.", "keywords": ["trees", "hide the trees"]},
    {"id": "go:17", "label": "Go to Basketball court", "description": "Fly to the proposal Basketball court.", "keywords": ["basketball court"]},
    {"id": "go:18", "label": "Go to Tennis court", "description": "Fly to the proposal Tennis court.", "keywords": ["tennis court"]},
]


class FakeModel(dc.DecisionModel):
    """Answers like Workers AI would, and counts the requests."""

    def __init__(self, choice: str | None = "vote-up", p: float = 0.8, yes: float = 0.9, fail: bool = False, tokens: int = 1000) -> None:
        super().__init__(token="test-token", account="acct", model="@cf/cloudflare/clef-flash")
        self.choice, self.p, self.yes, self.fail, self.tokens, self.calls = choice, p, yes, fail, tokens, 0
        self.bodies: list[dict] = []

    def _call(self, method, url, body=None):
        self.calls += 1
        self.bodies.append(body)
        assert url.endswith("/accounts/acct/ai/run/@cf/cloudflare/clef-flash")
        if self.fail:
            raise dc.urllib.error.URLError("down")
        (qid, q), = body["questions"].items()
        if q["type"] == "noul":
            ans = {"type": "noul", "noul": self.yes}
        else:
            ans = {"type": "choice", "choice": self.choice, "probabilities": {self.choice: self.p}}
        return {"result": {"answers": {qid: ans}, "usage": {"input_tokens": self.tokens}}}


@pytest.fixture
def store(tmp_path):
    return keep_the_votes.SqliteStore(tmp_path / "t.sqlite")


def client_with(store, model, **limits):
    app = FastAPI()
    app.state.store = store
    app.state.decider = dc.Decider(store, model, **limits)
    app.include_router(dc.router)
    return signed_model_client(app)


def ask(c, question, kind="action", choices=ACTIONS, headers=ORIGIN, **extra):
    return c.post("/api/decide", json={"app": "exit12n", "question": question, "kind": kind, "choices": choices, **extra}, headers=headers)


def sans_ms(answer: dict) -> dict:
    """The answer without its `ms` (the endpoint's own time, which the voice log keeps), checked to be one."""
    assert isinstance(answer["ms"], float) and answer["ms"] >= 0
    return {k: v for k, v in answer.items() if k != "ms"}


def test_a_clear_utterance_is_answered_locally_without_the_model(store):
    model = FakeModel()
    c = client_with(store, model)
    r = ask(c, "show me the basketball court")
    assert r.status_code == 200
    assert sans_ms(r.json()) == {"action": "go:17", "confidence": r.json()["confidence"], "by": "local", "cached": False}
    assert r.json()["confidence"] >= 0.6
    assert ask(c, "Basket ball court please").json()["action"] == "go:17"  # a misheard split word still matches
    assert ask(c, "I don't like this").json()["action"] == "vote-down"  # the negated phrase is not a plus
    assert ask(c, "hide the trees").json()["action"] == "toggle-trees"
    assert model.calls == 0


def test_an_unsure_utterance_asks_the_model_once_then_the_cache_answers(store):
    model = FakeModel("vote-up", p=0.83)
    c = client_with(store, model)
    first = ask(c, "this one gets my support honestly").json()
    assert sans_ms(first) == {"action": "vote-up", "confidence": 0.83, "by": "model", "cached": False}
    again = ask(c, "  This one gets my SUPPORT, honestly!").json()
    assert sans_ms(again) == {"action": "vote-up", "confidence": 0.83, "by": "model", "cached": True}
    assert model.calls == 1
    # the cache is in the store, not only in this process
    fresh = client_with(store, model)
    assert ask(fresh, "this one gets my support honestly").json()["cached"] is True
    assert model.calls == 1
    # other choices (a new proposal on the map) are another question
    assert ask(c, "this one gets my support honestly", choices=ACTIONS[:4]).json()["cached"] is False
    assert model.calls == 2


def test_the_model_saying_none_is_a_null_answer(store):
    c = client_with(store, FakeModel("none", p=0.9))
    r = ask(c, "what time does the bus come").json()
    assert r["action"] is None and r["by"] == "model"
    weak = client_with(store, FakeModel("vote-up", p=0.1))
    assert ask(weak, "hmm maybe something else entirely").json()["action"] is None


def test_without_a_credential_or_when_the_model_fails_the_fallback_answers(store, monkeypatch):
    monkeypatch.delenv("CLOUDFLARE_API_TOKEN", raising=False)
    bare = dc.DecisionModel()
    assert not bare.configured
    c = client_with(store, bare)
    assert ask(c, "show me the tennis court").json()["by"] == "local"
    r = ask(c, "this one gets my support honestly").json()
    assert r["by"] == "fallback" and r["cached"] is False
    down = FakeModel(fail=True)
    c = client_with(store, down)
    r = ask(c, "the tree thing maybe").json()
    assert sans_ms(r) == {"action": "toggle-trees", "confidence": r["confidence"], "by": "fallback", "cached": False}  # the local guess
    assert ask(c, "zzz qqq").json()["action"] is None
    assert ask(c, "zzz qqq").json()["cached"] is False  # a fallback is never cached


def test_yes_or_no(store):
    model = FakeModel(yes=0.2)
    c = client_with(store, model)
    assert sans_ms(ask(c, "yes please", kind="yesno", choices=[]).json()) == {"answer": True, "confidence": 0.95, "by": "local", "cached": False}
    assert ask(c, "nope", kind="yesno", choices=[]).json()["answer"] is False
    r = ask(c, "I suppose that could work", kind="yesno", choices=[]).json()
    assert (r["answer"], r["by"]) == (False, "model") and model.calls == 1
    assert model.bodies[0]["questions"]["answer"]["type"] == "noul"


def test_choice_kind_and_the_question_reaches_the_model(store):
    model = FakeModel("b", p=0.7)
    c = client_with(store, model)
    choices = [{"id": "a", "label": "Benches"}, {"id": "b", "label": "Trees", "description": "Shade trees along the path"}]
    assert sans_ms(ask(c, "Which is it: benches", kind="choice", choices=choices).json()) == {"choice": "a", "confidence": ask(c, "Which is it: benches", kind="choice", choices=choices).json()["confidence"], "by": "local", "cached": False}
    r = ask(c, "something leafy for shade", kind="choice", choices=choices, context="A park path").json()
    assert r["choice"] == "b"
    body = model.bodies[-1]
    assert "A park path" in body["state"] and "something leafy for shade" in body["state"]
    assert set(body["questions"]["choice"]["criteria"]) == {"a", "b", "none"}


def test_the_daily_ceiling_stops_the_model_and_survives_a_restart(store, monkeypatch):
    monkeypatch.setattr(dc, "CALLER_DAILY_USD", 1.0)  # isolate the existing global-ceiling contract from the new per-account cap
    model = FakeModel("vote-up", tokens=1_000_000)  # $0.038 a call at clef-flash's price
    c = client_with(store, model, daily_usd=0.05)
    assert ask(c, "this one gets my support").json()["by"] == "model"
    assert ask(c, "count me in on this one").json()["by"] == "model"  # spent 0.076: over from here on
    r = ask(c, "this is grand stuff").json()
    assert r["by"] == "fallback" and model.calls == 2
    again = client_with(store, model, daily_usd=0.05)
    assert ask(again, "another thing entirely").json()["by"] == "fallback"
    assert model.calls == 2
    assert dc.spent_today(store) == pytest.approx(0.076, abs=1e-6)


def test_a_room_behind_one_address_is_never_refused_and_the_models_rate_still_holds(store):
    """Eric, 11/22: no limit by network address (a workshop on one wifi is one address, and the whole room shared one
    person's 30 decisions a minute). What bounds the cost stays: the model's calls a minute (here), the day's ceiling."""
    model = FakeModel("vote-up")
    c = client_with(store, model, per_client_per_min=3, model_per_min=2)
    codes = [ask(c, f"show me the tennis court {i}").status_code for i in range(8)]
    assert codes == [200] * 8
    bys = [ask(c, f"unsure thing number {i}").json()["by"] for i in range(4)]
    assert bys == ["model", "model", "fallback", "fallback"] and model.calls == 2


def test_callers_are_allowed_by_origin_or_by_the_shared_secret(store, monkeypatch):
    c = client_with(store, FakeModel())
    assert ask(c, "yes", headers={}).status_code == 403
    assert ask(c, "yes", headers={"Origin": "https://evil.example"}).status_code == 403
    assert ask(c, "yes", headers=ORIGIN).status_code == 200
    monkeypatch.setattr(dc, "SHARED_SECRET", "s3cret-for-servers")
    assert ask(c, "yes", headers={"X-Decide-Key": "s3cret-for-servers"}).status_code == 200
    assert ask(c, "yes", headers={"X-Decide-Key": "wrong"}).status_code == 403
    monkeypatch.setattr(dc, "ALLOWED_ORIGINS", ["https://sphericalharmonics.org"])
    assert ask(c, "yes", headers={"Origin": "https://sphericalharmonics.org"}).status_code == 200
    assert ask(c, "yes", headers=ORIGIN).status_code == 403


def test_what_comes_in_is_checked(store):
    c = client_with(store, FakeModel())
    assert ask(c, "").status_code == 422
    assert ask(c, "x" * 501).status_code == 422
    assert ask(c, "yes", choices=[{"id": f"c{i}", "label": "x"} for i in range(255)]).status_code == 422
    assert ask(c, "yes", choices=[]).status_code == 422  # a choice needs choices
    assert c.post("/api/decide", json={"app": "Bad App!", "question": "yes", "kind": "action", "choices": ACTIONS}, headers=ORIGIN).status_code == 422
    assert ask(c, "yes", choices=[ACTIONS[0], ACTIONS[0]]).status_code == 422  # ids are unique


def test_one_structured_log_line_per_decision(store, caplog):
    c = client_with(store, FakeModel("vote-up", tokens=2000))
    with caplog.at_level(logging.INFO, logger="exit12n.decide"):
        ask(c, "show me the tennis court")
        ask(c, "this one gets my support")
    lines = [json.loads(r.getMessage()) for r in caplog.records if r.name == "exit12n.decide"]
    assert [l["by"] for l in lines] == ["local", "model"]
    assert lines[0]["usd"] == 0 and lines[1]["usd"] == pytest.approx(2000 * 0.038 / 1e6)
    assert all({"app", "kind", "by", "cached", "ms", "usd", "tokens", "choices"} <= set(l) for l in lines)
    assert all("support" not in json.dumps(l) for l in lines)  # what people said is not logged


class StallingModel(FakeModel):
    def __init__(self) -> None:
        super().__init__()
        self.release = threading.Event()

    def _call(self, method, url, body=None):
        self.calls += 1
        self.release.wait(8)
        raise dc.urllib.error.URLError("timed out")


def test_a_stalled_model_answers_from_the_fallback_within_the_deadline(store):
    model = StallingModel()
    c = client_with(store, model)
    try:
        t = time.monotonic()
        r = ask(c, "something unsure here").json()
        assert r["by"] == "fallback"
        assert time.monotonic() - t < model.deadline_s + 1.0
    finally:
        model.release.set()


def test_the_breaker_opens_after_failures(store, monkeypatch):
    down = FakeModel(fail=True)
    c = client_with(store, down)
    for i in range(down.breaker_failures + 3):
        assert ask(c, f"unsure thing {i}").json()["by"] == "fallback"
    assert down.calls == down.breaker_failures
    down.fail = False
    later = time.monotonic() + down.cooldown_s + 1
    monkeypatch.setattr(down, "now", lambda: later)
    assert ask(c, "unsure thing again").json()["by"] == "model"


class MultiModel(FakeModel):
    """Answers every question of a Clef request, like City Edit's multi-question steps."""

    def _call(self, method, url, body=None):
        self.calls += 1
        self.bodies.append(body)
        answers = {qid: ({"type": "noul", "noul": 0.7} if q["type"] == "noul" else
                         {"type": "choice", "choice": next(iter(q["criteria"])), "probabilities": {next(iter(q["criteria"])): 0.6}})
                   for qid, q in body["questions"].items()}
        return {"result": {"answers": answers, "usage": {"input_tokens": 500}}}


QUESTIONS = {"kind": {"type": "choice", "instructions": "Which?", "criteria": {"point": "A spot", "route": "A route"}},
             "street": {"type": "noul", "instructions": "A street change?", "criteria": {"true": "yes", "false": "no"}}}


def test_servers_can_send_whole_clef_requests_through_the_same_gate(store, monkeypatch):
    monkeypatch.setattr(dc, "SHARED_SECRET", "s3cret-for-servers")
    model = MultiModel()
    c = client_with(store, model)
    body = {"app": "city-edit", "state": "WHAT THE PERSON SAID:\nbenches on 109th", "questions": QUESTIONS, "model": "clef-flash"}
    # browsers may not: the shared secret only
    assert c.post("/api/decide/questions", json=body, headers=ORIGIN).status_code == 403
    key = {"X-Decide-Key": "s3cret-for-servers"}
    r = c.post("/api/decide/questions", json=body, headers=key)
    assert r.status_code == 200
    assert r.json()["answers"]["kind"]["choice"] == "point" and r.json()["by"] == "model" and r.json()["cached"] is False
    assert r.json()["input_tokens"] == 500
    again = c.post("/api/decide/questions", json=body, headers=key).json()
    assert again["cached"] is True and again["answers"] == r.json()["answers"] and model.calls == 1
    # Clef's own limits are checked before anything is sent
    too_many = {f"q{i}": QUESTIONS["street"] for i in range(65)}
    assert c.post("/api/decide/questions", json={**body, "questions": too_many}, headers=key).status_code == 422
    assert c.post("/api/decide/questions", json={**body, "model": "gpt-9"}, headers=key).status_code == 422


def test_whole_requests_fail_quietly_and_count_against_the_ceiling(store, monkeypatch):
    monkeypatch.setattr(dc, "SHARED_SECRET", "k")
    model = MultiModel(tokens=1_000_000)
    model.usd_for = lambda tokens: tokens * 0.038 / 1e6
    c = client_with(store, model, daily_usd=0.01)
    body = {"app": "city-edit", "state": "x", "questions": QUESTIONS, "model": "clef-flash"}
    dc.charge(store, 0.02)
    r = c.post("/api/decide/questions", json=body, headers={"X-Decide-Key": "k"}).json()
    assert r == {"answers": {}, "ok": False, "error": "ceiling", "by": "fallback", "cached": False, "input_tokens": 0}
    assert model.calls == 0


def test_a_failed_call_still_counts_and_one_never_sent_does_not(store):
    c = client_with(store, FakeModel(fail=True))
    ask(c, "unsure thing that fails")
    kept = dc.spent_today(store)
    assert kept > 0  # it may have been billed: the reservation stays
    bare = client_with(store, dc.DecisionModel(token=""))
    ask(bare, "unsure thing never sent")
    assert dc.spent_today(store) == kept


def test_no_address_is_limited_whatever_the_app_or_the_forwarded_chain_says(store):
    c = client_with(store, FakeModel(), per_client_per_min=2)
    codes = [c.post("/api/decide", json={"app": f"app{i}", "question": "show me the tennis court", "kind": "action", "choices": ACTIONS},
                    headers={**ORIGIN, "X-Forwarded-For": f"10.0.0.{i % 2}, 203.0.113.7"}).status_code for i in range(6)]
    assert codes == [200] * 6


def test_the_type_resolver_spends_from_its_own_bucket(store):
    import resolve_the_type as rt

    class TypeClef(rt.Clef):
        def _call(self, method, url, body=None):
            return {"result": {"answers": {"type": {"type": "choice", "choice": "add-tree", "probabilities": {"add-tree": 0.9}},
                                           "route": {"type": "noul", "noul": 0.1}}, "usage": {"input_tokens": 1000}}}

    app = FastAPI()
    app.state.store, app.state.clef = store, TypeClef(token="t", account="acct")
    app.include_router(rt.router)
    assert signed_model_client(app).post("/api/resolve-type", json={"label": "Shade please"}).json()["by"] == "clef"
    assert dc.spent_today(store) == 0 and dc.spent_today(store, "types") == pytest.approx(1000 * 0.24 / 1e6)


# ── every type the Add menu offers can be added by voice by its plain names ──────────────────────────────────────────────
# (Eric, 2026-11-16: "Add a bike rack" was decided as nothing at all: Riverside's Add list had no bike rack.) The choices
# the page sends for each area's own Add list are written by 65-speak-to-the-map/10-list-the-actions.test.ts; the page asks
# the endpoint about the thing alone ("add a bike rack"), the place being the voice index's to find.
BY_AREA = json.loads((__import__("pathlib").Path(__file__).resolve().parents[1] / "65-speak-to-the-map" / "choices-by-area.json").read_text())
ADD_LINES = ["add a {n}", "Add a {n}", "put a {n}", "place a {n}"]


def add_cases():
    """Each type of each area's Add list by its own name and the synonyms the page gives the endpoint verbs for (the first
    four; the rest go on to the model, as ever)."""
    for area in ("exit12n", "riverside-85-120"):
        types = BY_AREA[area]["types"]
        for t in types:
            for n in t["names"]:
                if any(n.lower() in (m.lower() for m in o["names"]) for o in types if o is not t):
                    continue  # a name two types share ("swings": the playground's and its own) is a question for the model
                yield pytest.param(area, t["id"], n, id=f"{area}:{t['id']}:{n}")


@pytest.mark.parametrize("area,type_id,name", list(add_cases()))
def test_each_type_in_an_add_list_is_added_by_its_plain_names(area, type_id, name):
    choices = [dc.Choice(c["id"], c["label"], c.get("description", ""), list(c.get("keywords") or [])) for c in BY_AREA[area]["choices"]]
    for line in ADD_LINES:
        # a name that already says "here" or "wanted" is a report's own words, said whole
        said = line.format(n=name.lower() if name.lower() == name else name)
        got = dc.match_locally(said, choices)
        assert got.sure and got.best.id == f"add:{type_id}", f"{said!r}: {got.best.id if got.best else None} score {got.score} lead {got.lead}"
        assert got.confidence >= 0.3


def test_a_basketball_court_already_on_the_map_does_not_swallow_a_request_to_place_one():
    """2026-11-21, Eric's preview: the map held a basketball court, so the page offered its "Show me Basketball court"
    beside "Put a new Basketball court here". With no model the local match decided every placing line as the add (at
    0.6, the lowest a sure local answer gives), and only the bare name as the move to the one already there."""
    choices = [dc.Choice(c["id"], c["label"], c.get("description", ""), list(c.get("keywords") or [])) for c in BY_AREA["exit12n"]["choices"]]
    choices.append(dc.Choice("go:p3", "Show me Basketball court", "Find the existing proposal Basketball court already on the map and fly there (show me, where is, take me to).", ["Basketball court", "hoops", "basketball", "b ball court"]))
    for said in ["place a basketball court", "put a basketball court", "add a basketball court", "place a basketball court here", "put a basketball court by the ramp"]:
        got = dc.match_locally(said, choices)
        assert got.sure and got.best.id == "add:basketball-court" and got.confidence == 0.6, f"{said!r}: {got.best.id if got.best else None} {got.confidence}"
    assert dc.match_locally("basketball court", choices).best.id == "go:p3"


def test_another_apps_server_gets_the_answer_in_the_shape_it_always_had(store, monkeypatch):
    """Review 2: the endpoint is shared. A caller that comes with the secret (a server) gets no `ms`; this app's page does."""
    monkeypatch.setattr(dc, "SHARED_SECRET", "s3cret")
    c = client_with(store, FakeModel())
    theirs = ask(c, "show me the basketball court", headers={"X-Decide-Key": "s3cret"}).json()
    assert set(theirs) == {"action", "confidence", "by", "cached"}
    ours = ask(c, "show me the basketball court").json()
    assert set(ours) == {"action", "confidence", "by", "cached", "ms"}


def test_a_weak_answer_kept_for_one_conversation_is_not_reused_in_another(store):
    """Eric, 11/22, try 6: the same words for the kind of path got the model's weak 0.124 from the cache. With the recent
    conversation sent as the context, the same words after other turns are a new question, and the model hears them."""
    model = FakeModel("vote-up", p=0.124)
    c = client_with(store, model)
    alone = ask(c, "I want a bike path running").json()
    assert alone["action"] is None and alone["by"] == "model" and model.calls == 1
    assert ask(c, "I want a bike path running").json()["cached"] is True and model.calls == 1
    later = ask(c, "I want a bike path running", context="Earlier in this voice conversation, oldest first:\n“the whole length” → Which kind of path should run there?").json()
    assert later["cached"] is False and model.calls == 2
    assert "the whole length" in json.dumps(model.bodies[-1])


# ── the kind said outright, from the voice index of kinds (58), before the cache and the model ──────────────────────────
# Eric, 11/22, tries 4 to 6: "bike path" said without "add", "put" or "place" was unsure locally, the model's pick among
# 143 choices was weak (0.051, 0.124), and that weak answer was kept and reused. A kind the index names outright, among the
# kinds the page offers, is answered locally and never reaches the model.
EXIT12N_CHOICES = [{"id": c["id"], "label": c["label"], "description": c.get("description", ""), "keywords": list(c.get("keywords") or [])} for c in BY_AREA["exit12n"]["choices"]]


@pytest.mark.parametrize("said,kind", [
    ("I want a bike path running", "add:add-bike-lane"), ("a bike path running", "add:add-bike-lane"),
    ("build a bike path", "add:add-bike-lane"), ("make a cycle path", "add:add-bike-lane"), ("a bike path", "add:add-bike-lane"),
    ("I'd like a bike lane", "add:add-bike-lane"), ("we need a protected bike lane", "add:add-protected-bike-lane"),
    ("create a bike path", "add:add-bike-lane"), ("build a footpath", "add:add-a-path"),
])
def test_a_kind_said_outright_is_answered_locally_even_where_the_model_is_weak(store, said, kind):
    model = FakeModel("vote-up", p=0.124)
    c = client_with(store, model)
    r = ask(c, said, choices=EXIT12N_CHOICES).json()
    assert (r["action"], r["by"]) == (kind, "local"), r
    assert r["confidence"] >= 0.6 and model.calls == 0


def test_a_weak_answer_already_kept_does_not_stand_over_a_kind_said_outright(store):
    model = FakeModel("vote-up", p=0.124)
    c = client_with(store, model)
    key = dc.decision_key("exit12n", "action", "I want a bike path running", "", [dc.Choice(**x) for x in EXIT12N_CHOICES], model.model)
    dc.remember(store, key, "exit12n", None, 0.124)  # what try 5 left in the cache
    assert ask(c, "I want a bike path running", choices=EXIT12N_CHOICES).json()["action"] == "add:add-bike-lane"


def test_the_index_never_turns_a_command_a_question_or_a_vague_word_into_a_new_proposal(store):
    model = FakeModel("none", p=0.9)
    c = client_with(store, model)
    for said in ["show me the bike path", "where is the bike lane", "remove the bike lane", "a court", "what about the trees"]:
        r = ask(c, said, choices=EXIT12N_CHOICES).json()
        assert not (r["action"] or "").startswith("add:") or r["by"] != "local", (said, r)


def test_the_model_is_shown_the_kinds_the_words_may_name(store):
    model = FakeModel("none", p=0.9)
    c = client_with(store, model)
    ask(c, "something for people on two wheels", choices=EXIT12N_CHOICES)
    assert model.calls == 1 and "KINDS" in json.dumps(model.bodies[-1])


def test_client_instructions_never_share_a_cached_model_answer(store):
    model=FakeModel('vote-up')
    c=client_with(store,model)
    first=ask(c,'perhaps this one',kind='choice',instructions='Choose the first one.')
    assert first.status_code==200 and model.calls==1
    model.choice='vote-down'
    second=ask(c,'perhaps this one',kind='choice',instructions='Choose the other one.')
    assert second.status_code==200
    assert model.calls==2 and second.json()['choice']=='vote-down'
    assert ask(c,'perhaps this one',kind='choice',instructions='Choose the first one.').json()['choice']=='vote-up'


def test_decision_cache_expires_in_memory_and_after_restart(store,monkeypatch):
    clock=[time.time()]
    monkeypatch.setattr(dc.time,'time',lambda:clock[0])
    model=FakeModel('vote-up');c=client_with(store,model)
    assert ask(c,'perhaps this one',kind='choice').json()['choice']=='vote-up'
    assert ask(c,'perhaps this one',kind='choice').json()['cached'] is True
    clock[0]+=3601
    model.choice='vote-down'
    assert ask(c,'perhaps this one',kind='choice').json()['choice']=='vote-down'
    assert model.calls==2
    clock[0]+=3601
    restarted_model=FakeModel('vote-up');restarted=client_with(store,restarted_model)
    assert ask(restarted,'perhaps this one',kind='choice').json()['choice']=='vote-up'
    assert restarted_model.calls==1


def test_signed_out_visitors_keep_thirty_model_calls_per_network_across_instances(store, monkeypatch):
    # Anonymous visitors need no sign-in; rotating IPv6 addresses inside a /64 retains the daily budget.
    clock = [time.time()]
    monkeypatch.setattr(dc.time, 'time', lambda: clock[0])
    models = [FakeModel('vote-up'), FakeModel('vote-down')]
    clients = []
    for address, model in zip(['2001:db8:42::1', '2001:db8:42::9999'], models):
        app = FastAPI(); app.state.store = store; app.state.decider = dc.Decider(store, model); app.include_router(dc.router)
        clients.append(TestClient(app, client=(address, 1234)))
    assert dc.NETWORK_CALLS_PER_DAY == 30 and dc.NETWORK_DAILY_USD == 0.01
    for i in range(30):
        clock[0] += 61  # this tests the durable daily budget, not a process's minute window
        assert ask(clients[i % 2], f'unclear request {i}', kind='choice').json()['by'] == 'model'
    assert sum(m.calls for m in models) == 30
    assert ask(clients[1], 'a different unclear request', kind='choice').json()['by'] == 'fallback'
    # A different /64 has its own allowance. Forged proxy headers on a direct client cannot change its network.
    app = FastAPI(); app.state.store = store; app.state.decider = dc.Decider(store, models[0]); app.include_router(dc.router)
    other = TestClient(app, client=('2001:db8:43::1', 1234))
    assert ask(other, 'another unclear request', kind='choice').json()['by'] == 'model'
    assert ask(clients[0], 'still unclear', kind='choice', headers={**ORIGIN, 'X-Exit12n-Client-Ip':'203.0.113.99'}).json()['by'] == 'fallback'


def test_network_cent_budget_is_atomic_and_ipv4_mapped_addresses_share_it(store):
    assert dc.model_network('203.0.113.7') == dc.model_network('::ffff:203.0.113.7')
    bucket = 'caller:network-test'
    assert dc.reserve_caller(store, bucket, 0.009, network=True)
    assert not dc.reserve_caller(store, bucket, 0.002, network=True)
    assert dc.spent_today(store, bucket) == pytest.approx(0.009)


def test_aggregate_prompt_is_bounded_before_any_model_call(store):
    model=FakeModel('vote-up');c=client_with(store,model)
    choices=[{'id':str(i),'label':'x'*120,'description':'y'*300,'keywords':['z'*60]*24} for i in range(254)]
    r=ask(c,'perhaps this one',kind='choice',choices=choices)
    assert r.status_code==413
    assert model.calls==0


def test_model_call_budget_is_per_account_and_shared_between_instances(store,monkeypatch):
    monkeypatch.setattr(dc,'CALLER_CALLS_PER_DAY',1)
    model=FakeModel('vote-up');c=client_with(store,model)
    assert ask(c,'perhaps this one',kind='choice').json()['by']=='model'
    second_model=FakeModel('vote-down');second=client_with(store,second_model)
    assert ask(second,'some other unclear request',kind='choice').json()['by']=='fallback'
    assert second_model.calls==0
