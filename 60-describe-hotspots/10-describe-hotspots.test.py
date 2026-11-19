import importlib
import sys
from urllib.parse import parse_qsl, urlsplit

import tales_link


def make_client(tmp_path, monkeypatch):
    monkeypatch.setenv("EXIT12N_DB_PATH", str(tmp_path / "t.sqlite"))
    monkeypatch.setenv("TALES_BASE_URL", "http://localhost:5151")
    for m in ("serve_the_votes", "describe_hotspots"):
        sys.modules.pop(m, None)
    api = importlib.import_module("serve_the_votes")
    from fastapi.testclient import TestClient
    return TestClient(api.app)


SUMMARY = {"hotspotId": "hs-p-abc123", "kind": "point", "rank": 1, "people": 8, "support": 6, "oppose": 1, "both": 1, "submissionsHere": 13, "submissionsInArea": 15,
           "types": [{"typeId": "add-bench", "label": "Add bench", "submissions": 4, "people": 8, "support": 8, "oppose": 0},
                     {"typeId": "add-tree", "label": "Add tree", "submissions": 9, "people": 7, "support": 7, "oppose": 0}]}


def test_link_is_signed_and_prompt_carries_the_stats(tmp_path, monkeypatch):
    c = make_client(tmp_path, monkeypatch)
    r = c.post("/api/hotspots/hs-p-abc123/describe", json=SUMMARY)
    assert r.status_code == 200, r.text
    row = r.json()
    assert row["turn"] == 1 and row["name"] == "#1 Add bench"
    lines = row["prompt"].split("\n")
    assert lines[0] == "Suggest a detailed description for this hotspot."
    assert lines[1].startswith("8 people voted on this (6 for, 1 against, 1 for on some blocks and against on others")
    assert "Other votes here: Add tree (7 people)." in lines
    assert lines[-1] == "13 of 15 drawings in this area belong to this hotspot."
    url = urlsplit(row["room_url"])
    assert url.netloc == "localhost:5151" and url.path == tales_link.LINK_PATH
    params = dict(parse_qsl(url.query, keep_blank_values=True))
    ok, reason = tales_link.verify({params["kid"]: bytes.fromhex("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f")}, params)
    assert ok, reason
    assert params["ext"] == "city-edit:exit12n-local:hs-p-abc123" and params["voters"] == "4" and params["threads"] == "9"
    # Same open turn → same link (snapshot per turn).
    assert c.post("/api/hotspots/hs-p-abc123/describe", json=SUMMARY).json()["room_url"] == row["room_url"]


def test_counts_that_exceed_people_are_refused(tmp_path, monkeypatch):
    c = make_client(tmp_path, monkeypatch)
    r = c.post("/api/hotspots/hs-p-abc123/describe", json={**SUMMARY, "both": 5})
    assert r.status_code == 422


def test_closure_stores_the_description_then_next_turn_is_a_rewrite(tmp_path, monkeypatch):
    c = make_client(tmp_path, monkeypatch)
    c.post("/api/hotspots/hs-p-abc123/describe", json=SUMMARY)
    bad = c.post("/api/hotspots/closed", json={"ext": "city-edit:exit12n-local:hs-p-abc123", "turn": 2, "description": "x"})
    assert bad.status_code == 409
    ok = c.post("/api/hotspots/closed", json={"ext": "city-edit:exit12n-local:hs-p-abc123", "turn": 1, "description": "  Benches under the viaduct.  "})
    assert ok.status_code == 200
    assert c.get("/api/hotspots/hs-p-abc123/description").json()["description"] == "Benches under the viaduct."
    again = c.post("/api/hotspots/hs-p-abc123/describe", json=SUMMARY).json()
    assert again["turn"] == 2 and again["prompt"].startswith("Suggest a rewrite of the description for this hotspot.")
    assert again["description"] == "Benches under the viaduct."


def test_stale_unfinished_turn_asks_for_a_first_description_again(tmp_path, monkeypatch):
    import describe_hotspots, sqlite3
    c = make_client(tmp_path, monkeypatch)
    c.post("/api/hotspots/hs-p-abc123/describe", json=SUMMARY)
    con = sqlite3.connect(tmp_path / "t.sqlite")
    con.execute("UPDATE hotspot_descriptions SET opened_at = opened_at - ?", (2 * 24 * 3600 * 1000,)); con.commit(); con.close()
    again = c.post("/api/hotspots/hs-p-abc123/describe", json=SUMMARY).json()
    assert again["turn"] == 2 and again["prompt"].startswith("Suggest a detailed description for this hotspot.")


def test_without_a_tales_origin_the_step_is_off(tmp_path, monkeypatch):
    monkeypatch.setenv("EXIT12N_DB_PATH", str(tmp_path / "t.sqlite"))
    monkeypatch.delenv("TALES_BASE_URL", raising=False)
    for m in ("serve_the_votes", "describe_hotspots"):
        sys.modules.pop(m, None)
    api = importlib.import_module("serve_the_votes")
    from fastapi.testclient import TestClient
    c = TestClient(api.app)
    assert c.get("/api/hotspots/tales").json() == {"enabled": False}
    assert c.get("/healthz").json()["tales"] is False
    assert c.post("/api/hotspots/hs-p-abc123/describe", json=SUMMARY).status_code == 404


def test_with_a_tales_origin_the_step_says_so(tmp_path, monkeypatch):
    c = make_client(tmp_path, monkeypatch)
    assert c.get("/api/hotspots/tales").json() == {"enabled": True}
    assert c.get("/healthz").json() == {"ok": True, "store": "sqlite", "tales": True, "proxied": False, "build": "", "bundle": "", "voiceLog": False, "accounts": "off"}  # build: the deploy names it (EXIT12N_BUILD); bundle: the fast lane's
    # Cloud Run's front end keeps paths ending in z for itself, so the same answer sits under /api too.
    assert c.get("/api/health").json() == c.get("/healthz").json()
