import importlib
import os
import sys


def make_client(tmp_path, monkeypatch):
    monkeypatch.setenv("EXIT12N_DB_PATH", str(tmp_path / "t.sqlite"))
    sys.modules.pop("serve_the_votes", None)
    api = importlib.import_module("serve_the_votes")
    from fastapi.testclient import TestClient
    return TestClient(api.app), api


SUB = {"id": "sub-000001", "kind": "point", "typeId": "add-tree", "widthM": 1.5, "shape": "circle", "color": "#6f9b2c", "coords": [[1, 2, 3.5]]}


def test_submit_vote_and_ownership(tmp_path, monkeypatch):
    c, api = make_client(tmp_path, monkeypatch)
    a = {"X-Voter-Id": "voter-aaaaaaaa"}
    b = {"X-Voter-Id": "voter-bbbbbbbb"}
    assert c.post("/api/submissions", json=SUB).status_code == 400  # no identity
    r = c.post("/api/submissions", json=SUB, headers=a)
    assert r.status_code == 201
    sub = r.json()
    assert sub["authorId"] == api.hash_id("voter-aaaaaaaa") and "voter-aaaaaaaa" not in str(sub)
    assert sub["votes"] == [{"voterId": sub["authorId"], "dir": 1}]  # placed with its author's +, in the POST
    assert c.post("/api/submissions", json=SUB, headers=a).status_code == 409
    # votes: one per device, replaced on change, removed on 0
    assert sum(v["dir"] for v in c.post("/api/submissions/sub-000001/vote", json={"dir": 1}, headers=a).json()["votes"]) == 1
    assert sum(v["dir"] for v in c.post("/api/submissions/sub-000001/vote", json={"dir": 1}, headers=b).json()["votes"]) == 2
    assert sum(v["dir"] for v in c.post("/api/submissions/sub-000001/vote", json={"dir": -1}, headers=a).json()["votes"]) == 0
    assert sum(v["dir"] for v in c.post("/api/submissions/sub-000001/vote", json={"dir": 0}, headers=b).json()["votes"]) == -1
    # only the author edits or deletes
    edited = {**SUB, "widthM": 4}
    assert c.put("/api/submissions/sub-000001", json=edited, headers=b).status_code == 403
    assert c.put("/api/submissions/sub-000001", json=edited, headers=a).json()["widthM"] == 4
    # the place-and-shape popup turns a shape and names a "create your own" proposal
    turned = c.put("/api/submissions/sub-000001", json={**edited, "rotationDeg": 45, "label": "Reading garden"}, headers=a).json()
    assert turned["rotationDeg"] == 45 and turned["label"] == "Reading garden"
    assert c.put("/api/submissions/sub-000001", json={**edited, "rotationDeg": 900}, headers=a).status_code == 422
    assert c.delete("/api/submissions/sub-000001", headers=b).status_code == 403
    assert c.delete("/api/submissions/sub-000001", headers=a).status_code == 204
    assert c.get("/api/submissions").json() == []


def test_lines_round_trip(tmp_path, monkeypatch):
    c, _ = make_client(tmp_path, monkeypatch)
    line = {"id": "line-000001", "kind": "line", "typeId": "add-bike-lane", "widthM": 1.5, "color": "#00a650",
            "coords": [[0, 0, 1], [1, 0, 1.5], [2, 0, 2]], "waypoints": [[0, 0, 1], [2, 0, 2]]}
    r = c.post("/api/submissions", json=line, headers={"X-Voter-Id": "voter-cccccccc"})
    assert r.status_code == 201
    got = c.get("/api/submissions").json()[0]
    assert got["coords"] == line["coords"] and got["waypoints"] == line["waypoints"] and got["shape"] is None


def test_ip_counting_collapses_devices_behind_one_address(tmp_path, monkeypatch):
    monkeypatch.setenv("VOTE_COUNT_IDENTITY", "ip")
    c, _ = make_client(tmp_path, monkeypatch)
    c.post("/api/submissions", json=SUB, headers={"X-Voter-Id": "voter-aaaaaaaa"})
    for v in ("voter-aaaaaaaa", "voter-bbbbbbbb", "voter-cccccccc"):  # same test-client address
        c.post("/api/submissions/sub-000001/vote", json={"dir": 1}, headers={"X-Voter-Id": v})
    votes = c.get("/api/submissions").json()[0]["votes"]
    assert len(votes) == 1 and votes[0]["dir"] == 1
    me = c.get("/api/me", headers={"X-Voter-Id": "voter-bbbbbbbb"}).json()
    assert votes[0]["voterId"] == me["countingId"] != me["authorId"]


def test_the_author_always_edits_and_others_fork(tmp_path, monkeypatch):
    c, _ = make_client(tmp_path, monkeypatch)
    a = {"X-Voter-Id": "voter-aaaaaaaa"}
    b = {"X-Voter-Id": "voter-bbbbbbbb"}
    c.post("/api/submissions", json=SUB, headers=a)
    assert c.post("/api/submissions/sub-000001/vote", json={"dir": 1}, headers=b).json()["othersVoted"] is True
    # others voted: still the author's to change and delete
    assert c.put("/api/submissions/sub-000001", json={**SUB, "widthM": 3}, headers=a).json()["widthM"] == 3
    assert c.put("/api/submissions/sub-000001", json={**SUB, "widthM": 4}, headers=b).status_code == 403
    # b's change is a new drawing of b's, with b's +, that says where it came from
    fork = c.post("/api/submissions", json={**SUB, "id": "fork-000001", "widthM": 4, "forkedFrom": "sub-000001"}, headers=b)
    assert fork.status_code == 201
    f = fork.json()
    assert f["forkedFrom"] == "sub-000001" and f["authorId"] != c.get("/api/submissions").json()[0]["authorId"] and len(f["votes"]) == 1
    assert c.post("/api/submissions", json={**SUB, "id": "fork-000002", "forkedFrom": "nope-0000"}, headers=b).status_code == 400
    orig = next(s for s in c.get("/api/submissions").json() if s["id"] == "sub-000001")
    assert orig["widthM"] == 3 and len(orig["votes"]) == 2
    assert c.delete("/api/submissions/sub-000001", headers=a).status_code == 204
