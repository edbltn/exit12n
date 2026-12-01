"""The voice log: one row a line said to the map, written by the page and read only with the key. The record's shape,
its caps, the limit per device, the 90 days, and that no address is kept."""
import json
import os

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import keep_the_votes
import keep_the_voice_log as vl

ORIGIN = {"Origin": "http://localhost:5311"}
KEY = "k" * 43
DAY_MS = 86_400_000


def record(**over) -> dict:
    """A whole record as the page sends it (65-speak-to-the-map/35-record-each-turn.ts)."""
    r = {
        "id": "0b1e6a52-7a0f-4a3e-9c55-1f5f6f0c0a11", "clientAt": 1_794_840_000_000, "session": "s-3f2a9c1e77aa", "device": "d-5b0c9d2e41f3",
        "label": "eric-iphone", "area": "riverside-85-120", "clientBuild": "20261116T143210Z-abc1234", "input": "speech",
        "recognizer": {"lang": "en-US", "final": "the bench by the 96th street steps", "interim": ["the bench", "the bench by the"], "confidence": 0.91, "error": None},
        "heard": "the bench by the 96th street steps",
        "decide": {"action": None, "confidence": 0.2, "by": "fallback", "cached": False, "ms": 142.0, "serverMs": 3.1, "error": None},
        "place": {"status": "place", "id": "stairs-at-w-96th-st", "label": "Stairs at W 96th St", "how": "named", "by": "local", "confidence": 0.95,
                  "score": 7.0, "runnersUp": [{"id": "w-96th-st", "label": "W 96th St", "score": 4.0}], "ms": 150.0, "serverMs": 9.0, "walked": False, "walkMs": None},
        "outcome": {"did": "done", "kind": "go-place", "target": "stairs-at-w-96th-st", "name": "Stairs at W 96th St", "at": [-110, -470],
                    "line": "Going to Stairs at W 96th St", "confirm": None, "source": None, "noted": False},
        "error": None,
        "ms": {"listen": 2100.0, "decide": 142.0, "place": 150.0, "walk": None, "act": 2.0, "total": 2400.0},
        "ua": "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X)", "viewport": {"w": 393, "h": 852, "dpr": 3}, "standalone": False, "locationOn": True,
    }
    r.update(over)
    return r


class Clock:
    def __init__(self, ms: int = 1_794_840_000_500) -> None:
        self.ms = ms

    def __call__(self) -> int:
        return self.ms


@pytest.fixture(params=["sqlite", "postgres"])
def store(request, tmp_path):
    if request.param == "postgres":
        if not os.environ.get("EXIT12N_TEST_DATABASE_URL"):
            pytest.skip("no Postgres for the tests (EXIT12N_TEST_DATABASE_URL)")
        s = keep_the_votes.PostgresStore(os.environ["EXIT12N_TEST_DATABASE_URL"])
        with s._tx(write=True) as cur:
            cur.execute("DELETE FROM voice_log")
        yield s
        s.close()
    else:
        yield keep_the_votes.SqliteStore(tmp_path / "t.sqlite")


def client(store, clock=None, read_key: str = KEY, on: bool = True, **limits) -> TestClient:
    app = FastAPI()
    app.state.store = store
    app.state.voice_log = vl.VoiceLog(store, now_ms=clock or Clock(), read_key=read_key, api_build="api-build-1", on=on, **limits)
    app.include_router(vl.router)
    return TestClient(app)


def post(c: TestClient, r: dict, headers: dict | None = None):
    return c.post("/api/voice/log", content=json.dumps(r), headers={"Content-Type": "application/json", **ORIGIN, **(headers or {})})


def read(c: TestClient, **params) -> list[dict]:
    got = c.get("/api/voice/log", params=params, headers={"X-Voice-Log-Key": KEY})
    assert got.status_code == 200, got.text
    return got.json()["records"]


# ── the record ───────────────────────────────────────────────────────────
def test_where_a_new_proposal_came_from_and_whether_it_has_a_note_are_kept_and_never_the_coordinates(store):
    c = client(store, Clock(1_794_840_000_500))
    sent = record(id="turn-src-aaaaaaaaaaaaa", outcome={"did": "asked", "kind": "add", "target": "drinking-fountain", "name": "Drinking fountain", "at": None, "line": "Put a new Drinking fountain here?",
                                                    "confirm": "pending", "source": "gps", "noted": True})
    assert post(c, sent).status_code == 204
    got = next(r for r in read(c) if r["id"] == sent["id"])
    assert got["outcome"]["source"] == "gps" and got["outcome"]["noted"] is True and got["outcome"]["at"] is None
    bad = record(id="turn-src2-aaaaaaaaaaaa", outcome={**sent["outcome"], "source": "49.1234,-73.9876"})
    assert post(c, bad).status_code == 422  # only the five named sources
    assert post(c, record(id="turn-ref-aaaaaaaaaaaaa", outcome={**sent["outcome"], "did": "refused", "line": "Location is off for this page: tap the map where you are instead", "confirm": None, "source": None})).status_code == 204


def test_a_record_is_kept_whole_with_the_servers_time_and_build(store):
    c = client(store, Clock(1_794_840_000_500))
    assert post(c, record()).status_code == 204
    [got] = read(c)
    assert got["at"] == 1_794_840_000_500 and got["apiBuild"] == "api-build-1"
    sent = record()
    for k in ("id", "clientAt", "session", "device", "label", "area", "clientBuild", "input", "heard", "recognizer", "decide", "place", "outcome", "ms",
              "ua", "viewport", "standalone", "locationOn"):
        assert got[k] == sent[k], k
    assert got["failed"] is False and got["beyondIndex"] is False  # the index found the place by itself, whatever the action's answer beside it


def test_beyond_the_index_is_when_the_model_decided_what_happened(store):
    c = client(store, per_device_per_min=100, per_address_per_min=100)
    walked = record(id="turn-walk-aaaaaaaaaaaa")
    walked["place"].update(walked=True, walkMs=300.0, by="model", how="walk")
    added = record(id="turn-add-aaaaaaaaaaaaa", outcome={"did": "asked", "kind": "add", "target": "add-bench", "name": "bench", "at": [1, 2], "line": "Put a new bench at the steps?", "confirm": "pending"})
    for r in (walked, added):
        assert post(c, r).status_code == 204
    assert {r["id"]: r["beyondIndex"] for r in read(c)} == {"turn-walk-aaaaaaaaaaaa": True, "turn-add-aaaaaaaaaaaaa": True}  # the walk; an action the fallback chose


def test_no_address_is_kept(store):
    c = client(store)
    assert post(c, record(), {"X-Forwarded-For": "203.0.113.77"}).status_code == 204
    with store._tx() as cur:
        cur.execute("SELECT * FROM voice_log")
        row = dict(cur.fetchone())
    assert not any("ip" in k.lower() or "addr" in k.lower() for k in row)
    assert "203.0.113.77" not in json.dumps(row, default=str) and "testclient" not in json.dumps(row, default=str)


def test_a_position_cannot_be_sent(store):
    """What the record has no field for is not kept: a page that sent coordinates or audio would find them dropped."""
    c = client(store)
    assert post(c, record(position={"lat": 40.8, "lon": -73.97}, audio="UklGRg==")).status_code == 204
    [got] = read(c)
    assert "position" not in got and "audio" not in got and "40.8" not in json.dumps(got)


@pytest.mark.parametrize("bad", [
    {"id": "short"}, {"device": "x"}, {"label": "Eric's iPhone"}, {"label": "a" * 33}, {"input": "telepathy"}, {"area": "../etc"},
    {"heard": "x" * 501}, {"ua": "x" * 301}, {"clientBuild": "x" * 81},
    {"outcome": {"did": "exploded", "line": ""}}, {"outcome": {"did": "done", "line": "x" * 201}},
    {"recognizer": {"lang": "en-US", "final": "x", "interim": ["a"] * 9, "confidence": 0.5}},
    {"place": {"status": "place", "id": "a", "label": "A", "how": "named", "by": "local", "confidence": 1.0, "runnersUp": [{"id": "a", "label": "A", "score": 1.0}] * 6, "walked": False}},
])
def test_a_field_over_its_cap_or_out_of_shape_is_refused(store, bad):
    c = client(store)
    assert post(c, record(**bad)).status_code == 422
    assert read(c) == []


def test_a_body_over_the_cap_is_refused_as_it_streams(store):
    c = client(store)
    big = json.dumps(record()) + " " * vl.MAX_BODY_BYTES
    got = c.post("/api/voice/log", content=big, headers={"Content-Type": "application/json", **ORIGIN})
    assert got.status_code == 413 and read(c) == []
    # and with no honest Content-Length (chunked)
    got = c.post("/api/voice/log", content=iter([big[:4000].encode(), big[4000:].encode()]), headers={"Content-Type": "application/json", **ORIGIN})
    assert got.status_code == 413 and read(c) == []


def test_a_whole_record_fits_under_the_cap():
    longest = record(heard="x" * 500, ua="u" * 300, recognizer={"lang": "en-US", "final": "x" * 500, "interim": ["y" * 200] * 5, "confidence": 0.5, "error": None})
    longest["place"]["runnersUp"] = [{"id": "p" * 80, "label": "L" * 120, "score": 1.0}] * 5
    assert len(json.dumps(longest)) < vl.MAX_BODY_BYTES


# ── who may write, and that nobody reads without the key ────────────────
def test_only_a_page_the_api_allows_may_write(store):
    c = client(store)
    r = json.dumps(record())
    assert c.post("/api/voice/log", content=r, headers={"Content-Type": "application/json"}).status_code == 403
    assert c.post("/api/voice/log", content=r, headers={"Content-Type": "application/json", "Origin": "https://evil.example"}).status_code == 403
    assert read(c) == []


def test_nothing_reads_the_log_without_the_key(store):
    c = client(store)
    post(c, record())
    assert c.get("/api/voice/log").status_code == 404
    assert c.get("/api/voice/log", headers={"X-Voice-Log-Key": "wrong"}).status_code == 404
    assert c.get("/api/voice/log", headers={"X-Voice-Log-Key": KEY, **ORIGIN}).status_code == 404  # never from a page, even with the key
    assert c.get("/api/voice/log", params={"key": KEY}).status_code == 404  # the key is a header, never a query
    assert len(read(c)) == 1


def test_with_no_key_set_there_is_no_reading_at_all(store):
    c = client(store, read_key="")
    post(c, record())
    assert c.get("/api/voice/log", headers={"X-Voice-Log-Key": ""}).status_code == 404
    assert c.get("/api/voice/log", headers={"X-Voice-Log-Key": KEY}).status_code == 404


# ── the same turn sent again (its Confirm tapped, or a queued retry) ─────
def test_the_same_turn_sent_again_replaces_its_row(store):
    c = client(store)
    asked = record(outcome={"did": "asked", "kind": "add", "target": "add-bench", "name": "bench", "at": [10, 20], "line": "Put a new bench here?", "confirm": "pending"})
    assert post(c, asked).status_code == 204
    done = {**asked, "outcome": {**asked["outcome"], "confirm": "confirmed", "line": "Placed: adjust it on the map"}}
    assert post(c, done).status_code == 204
    [got] = read(c)
    assert got["outcome"]["confirm"] == "confirmed"


def test_another_device_cannot_replace_a_row(store):
    c = client(store)
    assert post(c, record()).status_code == 204
    assert post(c, record(device="d-somebody-else-1", heard="rewritten")).status_code == 204  # answered alike, changes nothing
    [got] = read(c)
    assert got["device"] == "d-5b0c9d2e41f3" and got["heard"] != "rewritten"


# ── the limits ───────────────────────────────────────────────────────────
def test_a_device_is_limited_per_minute_and_another_is_not_held_up(store):
    c = client(store, per_device_per_min=3, per_address_per_min=100)
    codes = [post(c, record(id=f"turn-{i:04d}-aaaaaaaaaaaa")).status_code for i in range(5)]
    assert codes == [204, 204, 204, 429, 429]
    assert post(c, record(id="turn-other-aaaaaaaaaaa", device="d-another-device")).status_code == 204
    assert len(read(c)) == 4


def test_an_address_is_limited_whatever_device_it_names(store):
    c = client(store, per_device_per_min=100, per_address_per_min=3)
    codes = [post(c, record(id=f"turn-{i:04d}-aaaaaaaaaaaa", device=f"d-device-number-{i}")).status_code for i in range(5)]
    assert codes == [204, 204, 204, 429, 429]


def test_a_device_is_limited_per_day_even_when_its_short_window_has_reset(store):
    clock = Clock(1_794_840_000_000)
    c = client(store, clock, per_device_per_min=100, per_address_per_min=100, per_device_per_day=3)
    for i in range(3):
        assert post(c, record(id=f"turn-day-{i:04d}-aaaaaaaaaaaa")).status_code == 204
        clock.ms += 61_000
    assert post(c, record(id="turn-day-over-aaaaaaaaaaaa")).status_code == 429
    clock.ms += DAY_MS
    assert post(c, record(id="turn-day-next-aaaaaaaaaaaa")).status_code == 204


# ── ninety days, and a ceiling on the table ──────────────────────────────
def test_rows_older_than_ninety_days_are_deleted(store):
    clock = Clock(1_794_840_000_000)
    c = client(store, clock)
    post(c, record(id="turn-old-aaaaaaaaaaaaa"))
    clock.ms += 89 * DAY_MS
    post(c, record(id="turn-mid-aaaaaaaaaaaaa"))
    assert {r["id"] for r in read(c, n=10)} == {"turn-old-aaaaaaaaaaaaa", "turn-mid-aaaaaaaaaaaaa"}
    clock.ms += 2 * DAY_MS  # the first is now 91 days old; the next write sweeps
    post(c, record(id="turn-new-aaaaaaaaaaaaa"))
    assert {r["id"] for r in read(c, n=10)} == {"turn-mid-aaaaaaaaaaaaa", "turn-new-aaaaaaaaaaaaa"}


def test_the_sweep_runs_at_most_once_an_hour_and_on_a_read(store):
    clock = Clock(1_794_840_000_000)
    c = client(store, clock)
    post(c, record(id="turn-old-aaaaaaaaaaaaa"))
    clock.ms += 91 * DAY_MS
    assert read(c, n=10) == []  # a read never shows a row past its 90 days, swept or not


def test_the_table_has_a_ceiling(store):
    clock = Clock(1_794_840_000_000)
    c = client(store, clock, max_rows=3, per_device_per_min=100, per_address_per_min=100)
    for i in range(5):
        clock.ms += 3_700_000  # each write is past the hour, so each sweeps
        post(c, record(id=f"turn-{i:04d}-aaaaaaaaaaaa"))
    assert [r["id"] for r in read(c, n=10)] == ["turn-0004-aaaaaaaaaaaa", "turn-0003-aaaaaaaaaaaa", "turn-0002-aaaaaaaaaaaa"]


# ── reading: newest first, by device, by time, the ones that went wrong ──
def test_reading_filters(store):
    clock = Clock(1_794_840_000_000)
    c = client(store, clock, per_device_per_min=100, per_address_per_min=100)
    fine = record(id="turn-fine-aaaaaaaaaaaa", decide={"action": "layer:trees:off", "confidence": 0.9, "by": "local", "cached": False, "ms": 12.0, "serverMs": 1.0, "error": None}, place=None)
    lost = record(id="turn-lost-aaaaaaaaaaaa", label=None, device="d-a-visitor-phone", place=None,
                  outcome={"did": "not-understood", "kind": None, "target": None, "name": None, "at": None, "line": "not sure what to do with that", "confirm": None})
    model = record(id="turn-model-aaaaaaaaaaa", decide={"action": "go:x", "confidence": 0.8, "by": "model", "cached": False, "ms": 420.0, "serverMs": 400.0, "error": None}, place=None)
    silent = record(id="turn-quiet-aaaaaaaaaaa", heard="", recognizer={"lang": "en-US", "final": "", "interim": [], "confidence": None, "error": "no-speech"}, decide=None, place=None,
                    error="no-speech", outcome={"did": "error", "kind": None, "target": None, "name": None, "at": None, "line": "Didn't catch that", "confirm": None})
    for r in (fine, lost, model, silent):
        clock.ms += 60_000
        assert post(c, r).status_code == 204
    assert [r["id"] for r in read(c)] == ["turn-quiet-aaaaaaaaaaa", "turn-model-aaaaaaaaaaa", "turn-lost-aaaaaaaaaaaa", "turn-fine-aaaaaaaaaaaa"]
    assert [r["id"] for r in read(c, n=2)] == ["turn-quiet-aaaaaaaaaaa", "turn-model-aaaaaaaaaaa"]
    assert [r["id"] for r in read(c, device="eric-iphone")] == ["turn-quiet-aaaaaaaaaaa", "turn-model-aaaaaaaaaaa", "turn-fine-aaaaaaaaaaaa"]  # by its label
    assert [r["id"] for r in read(c, device="d-a-visitor-phone")] == ["turn-lost-aaaaaaaaaaaa"]  # or by its id
    assert [r["id"] for r in read(c, problems=1)] == ["turn-quiet-aaaaaaaaaaa", "turn-model-aaaaaaaaaaa", "turn-lost-aaaaaaaaaaaa"]
    start = 1_794_840_000_000
    assert [r["id"] for r in read(c, since=start + 90_000, until=start + 200_000)] == ["turn-model-aaaaaaaaaaa", "turn-lost-aaaaaaaaaaaa"]
    assert [r["failed"] for r in read(c)] == [True, False, True, False]
    assert [r["beyondIndex"] for r in read(c)] == [False, True, True, False]  # the lost line fell to the fallback: the model was wanted


def test_reading_caps_how_many(store):
    c = client(store, per_device_per_min=1000, per_address_per_min=1000)
    assert c.get("/api/voice/log", params={"n": 100_000}, headers={"X-Voice-Log-Key": KEY}).status_code == 422


# ── off unless the environment turns it on ───────────────────────────────
def test_where_the_log_is_off_nothing_is_kept_and_nothing_answers(store):
    """Review 2: the log is Riverside's (and staging's); an environment that has not turned it on keeps nothing."""
    c = client(store, on=False)
    assert post(c, record()).status_code == 404
    assert c.get("/api/voice/log", headers={"X-Voice-Log-Key": KEY}).status_code == 404
    with store._tx() as cur:
        cur.execute("SELECT COUNT(*) AS n FROM voice_log")  # the table may exist; it stays empty
        assert dict(cur.fetchone())["n"] == 0
    assert post(client(store, on=True), record()).status_code == 204


def test_the_switch_is_one_word_in_the_environment_and_off_without_it():
    assert vl.is_on({"EXIT12N_VOICE_LOG": "on"}) is True
    for env in ({}, {"EXIT12N_VOICE_LOG": ""}, {"EXIT12N_VOICE_LOG": "off"}, {"EXIT12N_VOICE_LOG": "1"}, {"EXIT12N_VOICE_LOG": "true"}):
        assert vl.is_on(env) is False, env


def test_the_ceiling_is_swept_by_count_as_well_as_by_the_hour(store):
    """Review 2, finding 7: an hour is a long time for a flood; the table is brought back under its ceiling every so many rows."""
    clock = Clock(1_794_840_000_000)
    c = client(store, clock, max_rows=5, sweep_every_rows=10, per_device_per_min=1000, per_address_per_min=1000)
    for i in range(30):
        clock.ms += 1000  # 30 rows in 30 seconds: the hourly sweep never comes due
        assert post(c, record(id=f"turn-{i:04d}-aaaaaaaaaaaa")).status_code == 204
    with store._tx() as cur:
        cur.execute("SELECT COUNT(*) AS n FROM voice_log")
        assert dict(cur.fetchone())["n"] <= 5 + 10  # never more than the ceiling and one sweep's worth over it


def test_daily_device_limit_cannot_grow_under_rotating_unsigned_ids():
    from keep_the_voice_log import DailyWindow
    clock = [0]
    window = DailyWindow(500, lambda: clock[0])
    for i in range(10_000): assert window.allow(str(i))
    assert not window.allow('next-new-id')
    assert len(window.seen) == 10_000
    assert window.allow('0')  # existing devices retain their remaining allowance
    clock[0] += DAY_MS
    assert window.allow('next-new-id')
    assert len(window.seen) == 1
