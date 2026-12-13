import importlib

import pytest
import os
import sys


def make_client(tmp_path, monkeypatch):
    monkeypatch.setenv("EXIT12N_DB_PATH", str(tmp_path / "t.sqlite"))
    sys.modules.pop("serve_the_votes", None)
    api = importlib.import_module("serve_the_votes")
    from fastapi.testclient import TestClient
    return TestClient(api.app), api


SUB = {"id": "sub-000001", "kind": "point", "typeId": "add-tree", "widthM": 1.5, "shape": "circle", "color": "#6f9b2c", "coords": [[1, 2, 3.5]]}


def test_new_submission_uses_server_time_not_the_client_clock(tmp_path, monkeypatch):
    c, api = make_client(tmp_path, monkeypatch)
    monkeypatch.setattr(api, "now_ms", lambda: 1_700_000_000_000)
    headers = {"X-Voter-Id": "voter-aaaaaaaa"}
    first = c.post("/api/submissions", json={**SUB, "createdAt": 9_000_000_000_000_000}, headers=headers)
    assert first.status_code == 201 and first.json()["createdAt"] == 1_700_000_000_000
    # A lost response may be retried with a different browser clock without losing ownership or becoming a conflict.
    retry = c.post("/api/submissions", json={**SUB, "createdAt": -9_000_000_000_000_000}, headers=headers)
    assert retry.status_code == 201 and retry.json()["createdAt"] == 1_700_000_000_000


def test_submit_vote_and_ownership(tmp_path, monkeypatch):
    c, api = make_client(tmp_path, monkeypatch)
    a = {"X-Voter-Id": "voter-aaaaaaaa"}
    b = {"X-Voter-Id": "voter-bbbbbbbb"}
    assert c.post("/api/submissions", json=SUB).status_code == 400  # no identity
    r = c.post("/api/submissions", json=SUB, headers=a)
    assert r.status_code == 201
    sub = r.json()
    assert sub["authorId"] == api.hash_id("voter-aaaaaaaa") and "voter-aaaaaaaa" not in str(sub)
    assert sub["votes"] == [{"voterId": sub["authorId"], "dir": 1, "phase": 0}]  # placed with its author's +, in the POST
    assert c.post("/api/submissions", json=SUB, headers=a).status_code == 201  # the author's retry: acknowledged as saved
    assert c.post("/api/submissions", json={**SUB, "widthM": 2}, headers=a).status_code == 409  # another drawing under that id
    assert c.post("/api/submissions", json=SUB, headers=b).status_code == 409  # someone else's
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
    # a rectangle: a square with its length (along its turned Y axis) carried by the PUT and read back; a bad one refused
    long = c.put("/api/submissions/sub-000001", json={**edited, "shape": "square", "lengthM": 6.5}, headers=a).json()
    assert long["lengthM"] == 6.5 and long["widthM"] == 4 and c.get("/api/submissions").json()[0]["lengthM"] == 6.5
    assert c.put("/api/submissions/sub-000001", json={**edited, "lengthM": 0}, headers=a).status_code == 422
    assert c.put("/api/submissions/sub-000001", json={**edited, "lengthM": 101}, headers=a).status_code == 422
    assert c.put("/api/submissions/sub-000001", json=edited, headers=a).json()["lengthM"] is None
    assert c.delete("/api/submissions/sub-000001", headers=b).status_code == 403
    assert c.delete("/api/submissions/sub-000001", headers=a).status_code == 204
    assert c.get("/api/submissions").json() == []


def test_a_rectangle_is_posted_with_its_length(tmp_path, monkeypatch):
    c, _ = make_client(tmp_path, monkeypatch)
    a = {"X-Voter-Id": "voter-aaaaaaaa"}
    r = c.post("/api/submissions", json={**SUB, "shape": "square", "widthM": 4, "lengthM": 8}, headers=a)
    assert r.status_code == 201 and r.json()["lengthM"] == 8
    # its retry is the same drawing; another length under that id is not
    assert c.post("/api/submissions", json={**SUB, "shape": "square", "widthM": 4, "lengthM": 8}, headers=a).status_code == 201
    assert c.post("/api/submissions", json={**SUB, "shape": "square", "widthM": 4, "lengthM": 9}, headers=a).status_code == 409
    assert c.get("/api/export.geojson").json()["features"][0]["properties"]["lengthM"] == 8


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


def test_other_votes_lock_content_and_changes_fork(tmp_path, monkeypatch):
    c, _ = make_client(tmp_path, monkeypatch)
    a = {"X-Voter-Id": "voter-aaaaaaaa"}
    b = {"X-Voter-Id": "voter-bbbbbbbb"}
    c.post("/api/submissions", json=SUB, headers=a)
    assert c.post("/api/submissions/sub-000001/vote", json={"dir": 1}, headers=b).json()["othersVoted"] is True
    # others voted: content is locked, but an unchanged retry succeeds
    refused = c.put("/api/submissions/sub-000001", json={**SUB, "widthM": 3}, headers=a)
    assert refused.status_code == 409 and "others have voted" in refused.text
    assert c.put("/api/submissions/sub-000001", json=SUB, headers=a).status_code == 200
    assert c.put("/api/submissions/sub-000001", json={**SUB, "widthM": 4}, headers=b).status_code == 403
    # b's change is a new drawing of b's, with b's +, that says where it came from
    fork = c.post("/api/submissions", json={**SUB, "id": "fork-000001", "widthM": 4, "forkedFrom": "sub-000001"}, headers=b)
    assert fork.status_code == 201
    f = fork.json()
    assert f["forkedFrom"] == "sub-000001" and f["authorId"] != c.get("/api/submissions").json()[0]["authorId"] and len(f["votes"]) == 1
    assert c.post("/api/submissions", json={**SUB, "id": "fork-000002", "forkedFrom": "nope-0000"}, headers=b).status_code == 400
    orig = next(s for s in c.get("/api/submissions").json() if s["id"] == "sub-000001")
    assert orig["widthM"] == SUB["widthM"] and len(orig["votes"]) == 2
    assert c.delete("/api/submissions/sub-000001", headers=a).status_code == 204


TREE = {"kind": "tree", "id": "tree:10.0:20.0", "footprint": {"x": 10, "y": 20, "radiusM": 4}}
COURT = {"kind": "court", "id": "area:court:0badf00d", "footprint": {"x": 14, "y": 7.5, "radiusM": 11.57, "ring": [[0, 0], [28, 0], [28, 15], [0, 15]]}}
REMOVE = {"id": "rm-0000001", "kind": "point", "typeId": "remove-tree", "widthM": 8, "shape": "circle", "color": "#aa3377", "coords": [[10, 20, 7]], "existing": TREE}
MOVE = {"id": "mv-0000001", "kind": "point", "typeId": "move-tree", "widthM": 8, "shape": "circle", "color": "#aa3377", "coords": [[30, 40, 5]], "existing": TREE, "from": [10, 20, 7]}


def test_changes_to_what_is_there_carry_the_thing_and_are_checked(tmp_path, monkeypatch):
    c, api = make_client(tmp_path, monkeypatch)
    if "existing" not in api.SubmissionIn.model_fields:
        pytest.skip("the API does not carry `existing` yet (audit/needs-move-remove-api.md, the api-store worker)")
    a = {"X-Voter-Id": "voter-aaaaaaaa"}
    b = {"X-Voter-Id": "voter-bbbbbbbb"}
    post = lambda body, who=a: c.post("/api/submissions", json=body, headers=who).status_code  # noqa: E731
    # a change names the thing it is about, of the kind its type says, with an id of that kind, sitting on it
    assert post({**REMOVE, "existing": None}) == 400
    assert post({**REMOVE, "existing": {**TREE, "kind": "court"}}) == 400
    assert post({**REMOVE, "existing": {**TREE, "id": "area:court:deadbeef"}}) == 400
    assert post({**REMOVE, "existing": {**TREE, "id": "tree:1;DROP"}}) == 422
    assert post({**REMOVE, "existing": {**TREE, "kind": "bench"}}) == 422
    assert post({**REMOVE, "coords": [[40, 20, 7]]}) == 400  # a removal sits where the thing is
    assert post({**REMOVE, "from": [10, 20, 7]}) == 400  # a removal has no from
    assert post({**REMOVE, "kind": "line", "coords": [[10, 20, 7], [12, 20, 7]]}) == 400  # a change is a point
    assert post({**MOVE, "from": None}) == 400  # a move says where the thing stands today
    assert post({**MOVE, "from": [50, 50, 1]}) == 400  # and that is on the thing
    assert post({**SUB, "id": "plain-00001", "existing": TREE}) == 400  # an ordinary proposal is about nothing that is there
    assert post({**SUB, "id": "plain-00002", "from": [1, 2, 3]}) == 400
    r = c.post("/api/submissions", json=REMOVE, headers=a)
    assert r.status_code == 201
    saved = r.json()
    assert saved["from"] is None and saved["existing"]["kind"] == "tree" and saved["existing"]["id"] == TREE["id"]
    assert {k: saved["existing"]["footprint"][k] for k in ("x", "y", "radiusM")} == TREE["footprint"] and saved["existing"]["footprint"].get("ring") is None
    assert saved["votes"] == [{"voterId": saved["authorId"], "dir": 1, "phase": saved["phase"]}]  # the author's auto-vote, as for any drawing
    assert c.post("/api/submissions", json=MOVE, headers=a).status_code == 201
    court = {**REMOVE, "id": "rm-0000002", "typeId": "remove-court", "widthM": 23.14, "coords": [[14, 7.5, 2]], "existing": COURT}
    assert post(court) == 201
    listed = {s["id"]: s for s in c.get("/api/submissions").json()}
    assert listed["mv-0000001"]["from"] == [10, 20, 7] and listed["mv-0000001"]["existing"]["id"] == TREE["id"]
    assert listed["rm-0000002"]["existing"]["footprint"]["ring"] == COURT["footprint"]["ring"]
    # a second identity votes against the removal; the note is locked until that vote is withdrawn
    assert sum(v["dir"] for v in c.post("/api/submissions/rm-0000001/vote", json={"dir": -1}, headers=b).json()["votes"]) == 0
    assert c.put("/api/submissions/rm-0000001", json={**REMOVE, "note": "it blocks the view"}, headers=a).status_code == 409
    c.post("/api/submissions/rm-0000001/vote", json={"dir": 0}, headers=b)
    edited = c.put("/api/submissions/rm-0000001", json={**REMOVE, "note": "it blocks the view"}, headers=a).json()
    assert edited["note"] == "it blocks the view" and edited["existing"]["id"] == TREE["id"]
    assert c.put("/api/submissions/rm-0000001", json={**REMOVE, "existing": None}, headers=a).status_code == 400
    # the export carries the thing and the from
    feats = {f["properties"]["id"]: f for f in c.get("/api/export.geojson").json()["features"]}
    assert feats["rm-0000001"]["properties"]["existing"]["id"] == TREE["id"]
    assert feats["mv-0000001"]["properties"]["from"] == [10, 20, 7]
    assert feats["sub-000001"]["properties"]["existing"] is None if "sub-000001" in feats else True


# ── the audit of 2026-11-01: geometry, bounds, races, and what happens after the commit ────────────
import json
import sqlite3
import threading
from concurrent.futures import ThreadPoolExecutor

A = {"X-Voter-Id": "voter-aaaaaaaa"}
B = {"X-Voter-Id": "voter-bbbbbbbb"}
JSON = {"Content-Type": "application/json"}


def test_a_road_is_closed_to_cars_by_a_remove_road_along_its_line(tmp_path, monkeypatch):
    """A road (a driveable way of streets.json) is a thing that is there: its removal is a line along the way, carrying the
    way as `existing` {kind: road, id: way:<id>}; a tree's id under the road kind is refused."""
    c, _ = make_client(tmp_path, monkeypatch)
    a = {"X-Voter-Id": "voter-aaaaaaaa"}
    road = {"kind": "road", "id": "way:5668966", "footprint": {"x": 50, "y": 0, "radiusM": 3.25, "path": [[0, 0], [100, 0]]}}
    body = {"id": "rm-road-001", "kind": "line", "typeId": "remove-road", "widthM": 6.5, "color": "#aa3377", "coords": [[0, 0, 3], [100, 0, 3]],
            "waypoints": [[0, 0, 3], [100, 0, 3]], "label": "Close the road to cars", "existing": road}
    r = c.post("/api/submissions", json=body, headers=a)
    assert r.status_code == 201, r.text
    assert r.json()["existing"]["kind"] == "road" and r.json()["existing"]["id"] == "way:5668966"
    assert c.post("/api/submissions", json={**body, "id": "rm-road-002", "existing": {**road, "id": "tree:10.0:20.0"}}, headers=a).status_code == 400
    assert c.post("/api/submissions", json={**body, "id": "rm-road-003", "kind": "point", "coords": [[50, 0, 3]], "waypoints": None}, headers=a).status_code == 400  # a road's change is a line
    assert c.post("/api/submissions", json={**body, "id": "mv-road-001", "typeId": "move-road", "from": [50, 0, 3]}, headers=a).status_code == 400  # a road is closed, never moved

def test_a_bike_lane_goes_down_on_a_downvoted_road_removal(tmp_path, monkeypatch):
    """Eric, 11/22 11:10: a downvoted road removal kept a bike path off. The server never judges what lies under a new
    drawing: the bike lane along the closed road's strip is saved like any other, and the removal keeps its votes."""
    c, _ = make_client(tmp_path, monkeypatch)
    a, b, e = ({"X-Voter-Id": f"voter-{x * 8}"} for x in "abe")
    road = {"kind": "road", "id": "way:5668966", "footprint": {"x": 50, "y": 0, "radiusM": 3.25, "path": [[0, 0], [100, 0]]}}
    removal = {"id": "rm-road-001", "kind": "line", "typeId": "remove-road", "widthM": 6.5, "color": "#aa3377", "coords": [[0, 0, 3], [100, 0, 3]],
               "waypoints": [[0, 0, 3], [100, 0, 3]], "label": "Close it to cars", "existing": road}
    assert c.post("/api/submissions", json=removal, headers=a).status_code == 201
    for who in (b, e):
        assert c.post("/api/submissions/rm-road-001/vote", json={"dir": -1}, headers=who).status_code == 200
    lane = {"id": "lane-000001", "kind": "line", "typeId": "add-bike-lane", "widthM": 2, "color": "#22aa77", "coords": [[10, 0, 3], [90, 0, 3]],
            "waypoints": [[10, 0, 3], [90, 0, 3]]}
    r = c.post("/api/submissions", json=lane, headers=e)
    assert r.status_code == 201, r.text
    feed = {s["id"]: s for s in c.get("/api/submissions").json()}
    assert set(feed) == {"rm-road-001", "lane-000001"}
    assert sum(v["dir"] for v in feed["rm-road-001"]["votes"]) == -1 and sum(v["dir"] for v in feed["lane-000001"]["votes"]) == 1


def test_a_piece_of_a_long_road_is_closed_by_its_own_id(tmp_path, monkeypatch):
    """A way longer than 200 m is cut into pieces (30-draw-proposals/65's SEGMENT_M), each a road of its own: way:<id>:<k>
    (the Henry Hudson Parkway, 2026-11-02). Only a road is cut: a walk path's piece, or a piece that is not a number, is refused."""
    c, _ = make_client(tmp_path, monkeypatch)
    a = {"X-Voter-Id": "voter-aaaaaaaa"}
    road = {"kind": "road", "id": "way:22941409:5", "footprint": {"x": 50, "y": 0, "radiusM": 4.875, "path": [[0, 0], [100, 0]]}}
    body = {"id": "rm-seg-001", "kind": "line", "typeId": "remove-road", "widthM": 9.75, "color": "#aa3377", "coords": [[0, 0, 3], [100, 0, 3]],
            "waypoints": [[0, 0, 3], [100, 0, 3]], "label": "Close it to cars", "existing": road}
    r = c.post("/api/submissions", json=body, headers=a)
    assert r.status_code == 201, r.text
    assert r.json()["existing"]["id"] == "way:22941409:5"
    assert c.post("/api/submissions", json={**body, "id": "rm-seg-002", "existing": {**road, "id": "way:1:x"}}, headers=a).status_code == 400
    path = {**road, "kind": "path", "id": "way:1:0"}
    assert c.post("/api/submissions", json={**body, "id": "rm-seg-003", "typeId": "remove-path", "existing": path}, headers=a).status_code == 400


def raw_post(c, body: str, who=A):
    """POST a body as text: JSON syntax (NaN, Infinity, 1e400) that json= would never produce."""
    return c.post("/api/submissions", content=body, headers={**who, **JSON})


def test_non_finite_or_malformed_coordinates_are_refused_and_nothing_is_saved(tmp_path, monkeypatch):
    """A-01: every coordinate is a finite metre within the board; anything else is 422 and leaves no row."""
    c, api = make_client(tmp_path, monkeypatch)
    for bad in ("NaN", "Infinity", "-Infinity", "1e400", '"1"', "null"):
        r = raw_post(c, json.dumps({**SUB, "id": f"bad-{abs(hash(bad))}"}).replace("[1, 2, 3.5]", f"[{bad}, 2, 3.5]"))
        assert r.status_code == 422, (bad, r.status_code, r.text[:200])
    for coords in ([[1, 2]], [[1, 2, 3, 4]], [[]], [["a", "b", "c"]], [[api.BOARD_HALF_M + 1, 0, 0]], [[0, -api.BOARD_HALF_M - 1, 0]], [[0, 0, 1e9]], []):
        assert c.post("/api/submissions", json={**SUB, "coords": coords}, headers=A).status_code == 422, coords
    line = {**SUB, "id": "line-000009", "kind": "line", "coords": [[0, 0, 1], [1, 0, 1]]}
    assert raw_post(c, json.dumps({**line, "waypoints": [[0, 0, 1], [1, 0, 1]]}).replace("[1, 0, 1]]}", "[1e400, 0, 1]]}")).status_code == 422
    assert c.post("/api/submissions", json={**line, "waypoints": [[0, 0], [1, 0]]}, headers=A).status_code == 422
    assert c.get("/api/submissions").json() == []
    assert c.post("/api/submissions", json=SUB, headers=A).status_code == 201


def test_a_poisoned_row_hides_itself_and_the_feed_stays_whole(tmp_path, monkeypatch):
    """A-01: a row with non-finite geometry already in the database (from before the check) is dropped from the feed
    and the export, logged once; every healthy row and its votes stay visible; the bad row and its votes stay stored."""
    c, api = make_client(tmp_path, monkeypatch)
    assert c.post("/api/submissions", json=SUB, headers=A).status_code == 201
    assert c.post("/api/submissions/sub-000001/vote", json={"dir": 1}, headers=B).status_code == 200
    con = sqlite3.connect(tmp_path / "t.sqlite")
    con.execute("INSERT INTO submissions (id, kind, type_id, width_m, shape, color, coords, waypoints, author_id, created_at, updated_at)"
                " VALUES ('bad-000001', 'point', 'add-tree', 1.5, 'circle', '#6f9b2c', '[[Infinity, 2, 3.5]]', NULL, 'someone', 1, 1)")
    con.execute("INSERT INTO votes (submission_id,device_id,ip_hash,dir,cast_at) VALUES ('bad-000001', 'someone', 'ip', 1, 1)")
    con.commit()
    con.close()
    feed = c.get("/api/submissions")
    assert feed.status_code == 200
    assert [(s["id"], len(s["votes"])) for s in feed.json()] == [("sub-000001", 2)]
    export = c.get("/api/export.geojson")
    assert export.status_code == 200 and [f["properties"]["id"] for f in export.json()["features"]] == ["sub-000001"]
    health = c.get("/api/health")
    assert health.status_code == 200
    assert health.headers["x-exit12n-build"] == api.BUILD
    assert health.headers["x-exit12n-revision"] == os.environ.get("K_REVISION", "")
    con = sqlite3.connect(tmp_path / "t.sqlite")
    assert con.execute("SELECT count(*) FROM votes WHERE submission_id = 'bad-000001'").fetchone()[0] == 1
    con.close()


def test_waypoints_and_the_shape_of_a_drawing_are_bounded(tmp_path, monkeypatch):
    """A-08: waypoints have a cap like coords; a point is one coordinate with no waypoints, a line at least two of each."""
    c, api = make_client(tmp_path, monkeypatch)
    line = {"id": "line-000001", "kind": "line", "typeId": "add-a-path", "widthM": 2, "color": "#9a9719", "coords": [[0, 0, 1], [1, 0, 1], [2, 0, 1]]}
    assert c.post("/api/submissions", json={**line, "waypoints": [[0, 0, 1]] * (api.MAX_WAYPOINTS + 1)}, headers=A).status_code == 422
    assert c.post("/api/submissions", json={**line, "waypoints": [[0, 0, 1]]}, headers=A).status_code == 422  # one waypoint is no line
    assert c.post("/api/submissions", json={**line, "coords": [[0, 0, 1]]}, headers=A).status_code == 422  # a line of one vertex
    assert c.post("/api/submissions", json={**SUB, "coords": [[1, 2, 3], [4, 5, 6]]}, headers=A).status_code == 422  # a point of two
    assert c.post("/api/submissions", json={**SUB, "waypoints": [[1, 2, 3], [4, 5, 6]]}, headers=A).status_code == 422  # a point with waypoints
    assert c.get("/api/submissions").json() == []
    assert c.post("/api/submissions", json={**line, "waypoints": [[0, 0, 1], [2, 0, 1]]}, headers=A).status_code == 201
    assert c.post("/api/submissions", json=SUB, headers=A).status_code == 201


def test_a_body_over_the_cap_is_refused_as_it_streams_in(tmp_path, monkeypatch):
    """A-08: a request body over BODY_LIMIT bytes is 413, counted as it arrives, with or without a Content-Length."""
    c, api = make_client(tmp_path, monkeypatch)
    big = json.dumps({**SUB, "note": "x" * (api.BODY_LIMIT + 16)}).encode()
    assert c.post("/api/submissions", content=big, headers={**A, **JSON}).status_code == 413

    def chunks():
        for i in range(0, len(big), 64 * 1024):
            yield big[i:i + 64 * 1024]

    assert c.post("/api/submissions", content=chunks(), headers={**A, **JSON}).status_code == 413
    assert c.get("/api/submissions").json() == []
    assert c.post("/api/submissions", json=SUB, headers=A).status_code == 201  # the cap leaves a normal POST alone


def test_a_replayed_post_is_acknowledged_and_a_different_one_refused(tmp_path, monkeypatch):
    """A-05 (replay policy): the same author sending the same drawing again (a retry) gets it back as saved, 201;
    the same id with another payload, or from someone else, is a conflict."""
    c, _ = make_client(tmp_path, monkeypatch)
    first = c.post("/api/submissions", json=SUB, headers=A)
    again = c.post("/api/submissions", json=SUB, headers=A)
    assert first.status_code == again.status_code == 201 and again.json() == first.json()
    assert c.post("/api/submissions", json={**SUB, "widthM": 9}, headers=A).status_code == 409
    assert c.post("/api/submissions", json=SUB, headers=B).status_code == 409
    assert len(c.get("/api/submissions").json()) == 1


def test_two_posts_of_one_id_at_once_answer_201_and_409(tmp_path, monkeypatch):
    """A-05: two creates of one id from two people at the same moment: one saved, one conflict, never a 500."""
    c, _ = make_client(tmp_path, monkeypatch)
    with ThreadPoolExecutor(2) as pool:
        codes = sorted(r.status_code for r in pool.map(lambda who: c.post("/api/submissions", json=SUB, headers=who), (A, B)))
    assert codes == [201, 409]
    assert len(c.get("/api/submissions").json()) == 1


def test_the_owner_check_lives_in_the_write(tmp_path, monkeypatch):
    """A-06: an authorised edit that pauses while its row is deleted and the id re-used by someone else is refused
    at the write (403), and the new owner's drawing is untouched."""
    c, api = make_client(tmp_path, monkeypatch)
    assert c.post("/api/submissions", json=SUB, headers=A).status_code == 201
    store = api.app.state.store
    real = store.update_submission
    reached, go = threading.Event(), threading.Event()

    def held(*args, **kw):
        reached.set()
        go.wait(5)
        return real(*args, **kw)

    monkeypatch.setattr(store, "update_submission", held)
    with ThreadPoolExecutor(1) as pool:
        pending = pool.submit(c.put, "/api/submissions/sub-000001", json={**SUB, "note": "alice's late edit"}, headers=A)
        assert reached.wait(5)
        assert c.delete("/api/submissions/sub-000001", headers=A).status_code == 204
        recreated = c.post("/api/submissions", json={**SUB, "note": "bob's drawing"}, headers=B).json()
        go.set()
        late = pending.result(10)
    assert late.status_code == 403, late.text
    now = c.get("/api/submissions").json()
    assert [(s["id"], s["authorId"], s["note"]) for s in now] == [("sub-000001", recreated["authorId"], "bob's drawing")]
    assert c.put("/api/submissions/gone-000001", json=SUB, headers=A).status_code == 404


def test_a_failed_name_lookup_after_the_commit_still_answers_201(tmp_path, monkeypatch):
    """A-03 (the name part): once the drawing and its vote are committed, a failed name lookup is logged and the
    answer is still 201 with the drawing; a retry is acknowledged, not refused."""
    c, api = make_client(tmp_path, monkeypatch)

    def unreachable(*_):
        raise RuntimeError("the people table could not be read")

    monkeypatch.setattr(api, "row_of", unreachable)
    r = c.post("/api/submissions", json=SUB, headers=A)
    assert r.status_code == 201 and r.json()["votes"] == [{"voterId": r.json()["authorId"], "dir": 1, "phase": 0}]
    assert c.post("/api/submissions", json=SUB, headers=A).status_code == 201
    assert len(c.get("/api/submissions").json()) == 1


def _import_in_a_subprocess(env: dict) -> "subprocess.CompletedProcess":
    """Import the API module in a fresh interpreter with exactly these variables on top of a clean environment."""
    import subprocess
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    base = {"PATH": os.environ.get("PATH", ""), "HOME": os.environ.get("HOME", ""),
            "PYTHONPATH": os.pathsep.join(os.path.join(root, d) for d in ("10-fetch-the-ground", "40-vote-on-proposals"))}
    return subprocess.run([sys.executable, "-c", "import serve_the_votes"], env={**base, **env}, capture_output=True, text=True, timeout=60)


def test_production_refuses_to_start_without_an_identity_salt(tmp_path):
    """A silently different salt detaches every browser from its drawings and lets everyone vote again, so a
    production service (EXIT12N_ENV=prod, or any Postgres) must refuse to start without VOTE_IDENTITY_SALT."""
    db = str(tmp_path / "votes.sqlite")
    for env in ({"EXIT12N_ENV": "prod", "EXIT12N_DB_PATH": db}, {"EXIT12N_DATABASE_URL": "postgresql://nobody@127.0.0.1:1/none"}):
        r = _import_in_a_subprocess(env)
        assert r.returncode != 0, f"started without a salt under {env}"
        assert "VOTE_IDENTITY_SALT" in r.stderr
    ok = _import_in_a_subprocess({"EXIT12N_ENV": "prod", "EXIT12N_DB_PATH": db, "VOTE_IDENTITY_SALT": "a-real-salt"})
    assert ok.returncode == 0, ok.stderr[-500:]
    local = _import_in_a_subprocess({"EXIT12N_DB_PATH": db})
    assert local.returncode == 0, local.stderr[-500:]  # local development keeps the built-in salt


def test_the_app_stops_the_presence_hub_at_shutdown(tmp_path, monkeypatch):
    """The hub's ticker, announcement pump and bus end with the app (its lifespan), not with the process."""
    from fastapi.testclient import TestClient
    monkeypatch.setenv("EXIT12N_DB_PATH", str(tmp_path / "t.sqlite"))
    sys.modules.pop("serve_the_votes", None)
    api = importlib.import_module("serve_the_votes")
    hub = api.app.state.live
    with TestClient(api.app) as client:
        with client.websocket_connect("/api/live") as ws:  # a page joining starts the ticker
            hello = ws.receive_json()
            assert hello["t"] == "hello"
            assert hub._started and hub._ticker is not None
    assert hub._started is False and hub._ticker is None, "the hub kept running after the app shut down"


# ── the feed answered from one serialisation (load relief, 2026-11-03) ────────────────────────────────
# At 100 open pages every event made every page re-read the whole list; the instance now keeps the last answer's
# bytes and drops them on any write here, on any placed/changed it hears from another instance, while it cannot
# hear them, and after FEED_MAX_AGE_S.
import asyncio
import time

ROAD = {"kind": "road", "id": "way:5668966", "footprint": {"x": 50, "y": 0, "radiusM": 3.25, "path": [[0, 0], [100, 0]]}}


def counting(api, monkeypatch, slow_s: float = 0.0, during=None) -> list:
    """Count the store's list queries (one per serialisation of the feed); `during` runs inside the first one."""
    store, calls = api.app.state.store, []
    real = store.list_submissions

    def counted():
        calls.append(1)
        rows = real()
        if slow_s:
            time.sleep(slow_s)
        if during is not None and len(calls) == 1:
            during()
        return rows

    monkeypatch.setattr(store, "list_submissions", counted)
    return calls


def a_varied_room(c) -> None:
    """Every shape the feed carries: a named, turned, noted point with a non-ASCII label; a line with waypoints; a
    removal and a move of what is there; a road closed along its way (a footprint with a path); a court (with a ring);
    a fork; votes up and down."""
    bodies = [
        {**SUB, "label": "José’s reading garden — 2", "rotationDeg": 30.5, "note": "under the viaduct", "createdAt": 5},
        {"id": "line-000001", "kind": "line", "typeId": "add-bike-lane", "widthM": 1.5, "color": "#00a650",
         "coords": [[0, 0, 1], [1, 0.25, 1.5], [2, 0, 2]], "waypoints": [[0, 0, 1], [2, 0, 2]]},
        REMOVE, MOVE,
        {"id": "rm-road-001", "kind": "line", "typeId": "remove-road", "widthM": 6.5, "color": "#aa3377", "coords": [[0, 0, 3], [100, 0, 3]],
         "waypoints": [[0, 0, 3], [100, 0, 3]], "label": "Close the road to cars", "existing": ROAD},
        {"id": "rm-court-01", "kind": "point", "typeId": "remove-court", "widthM": 20, "shape": "square", "color": "#aa3377", "coords": [[14, 7.5, 2]], "existing": COURT},
    ]
    for b in bodies:
        assert c.post("/api/submissions", json=b, headers=A).status_code == 201
    assert c.post("/api/submissions", json={**SUB, "id": "fork-000001", "forkedFrom": SUB["id"], "widthM": 3}, headers=B).status_code == 201
    assert c.post(f"/api/submissions/{SUB['id']}/vote", json={"dir": -1}, headers=B).status_code == 200
    assert c.post("/api/submissions/line-000001/vote", json={"dir": 1}, headers=B).status_code == 200


def test_two_reads_are_one_serialisation_with_the_same_bytes_as_before(tmp_path, monkeypatch):
    """The cached answer is byte for byte what the route answered before the cache (FastAPI validating the rows
    against list[SubmissionOut] and dumping them), so the client's zod schema and the checks read the same thing."""
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    c, api = make_client(tmp_path, monkeypatch)
    a_varied_room(c)
    before = FastAPI()
    before.get("/api/submissions", response_model=list[api.SubmissionOut])(lambda: api.healthy(api.app.state.store.list_submissions()))
    old = TestClient(before).get("/api/submissions")
    calls = counting(api, monkeypatch)
    first, second = c.get("/api/submissions"), c.get("/api/submissions")
    assert len(calls) == 1, "the second read built the list again"
    assert first.status_code == second.status_code == 200
    assert first.content == second.content == old.content
    assert first.headers["content-type"] == old.headers["content-type"] == "application/json"
    assert len(first.json()) == 7 and "José’s".encode() in first.content


def test_every_write_here_drops_the_feed(tmp_path, monkeypatch):
    c, api = make_client(tmp_path, monkeypatch)
    calls = counting(api, monkeypatch)
    read = lambda: c.get("/api/submissions").json()  # noqa: E731
    assert read() == [] and read() == [] and len(calls) == 1
    assert c.post("/api/submissions", json=SUB, headers=A).status_code == 201
    assert [s["id"] for s in read()] == [SUB["id"]] and len(calls) == 2
    assert c.put(f"/api/submissions/{SUB['id']}", json={**SUB, "widthM": 4}, headers=A).status_code == 200
    assert read()[0]["widthM"] == 4 and len(calls) == 3
    assert c.post(f"/api/submissions/{SUB['id']}/vote", json={"dir": 1}, headers=B).status_code == 200
    assert len(read()[0]["votes"]) == 2 and len(calls) == 4
    assert c.delete(f"/api/submissions/{SUB['id']}", headers=A).status_code == 204
    assert read() == [] and read() == [] and len(calls) == 5
    # refused writes change nothing, and keep the feed
    assert c.delete(f"/api/submissions/{SUB['id']}", headers=A).status_code == 404
    assert c.post("/api/submissions", json={**SUB, "coords": [[1, 2]]}, headers=A).status_code == 422
    assert read() == [] and len(calls) == 5


def test_an_event_from_another_instance_drops_the_feed_and_a_ghost_does_not(tmp_path, monkeypatch):
    c, api = make_client(tmp_path, monkeypatch)
    hub = api.app.state.live
    c.post("/api/submissions", json=SUB, headers=A)
    calls = counting(api, monkeypatch)
    c.get("/api/submissions"); c.get("/api/submissions")
    assert len(calls) == 1
    # another instance's write reaches this one as a NOTIFY the hub delivers
    asyncio.run(hub._deliver({"t": "ghost", "who": "elsewhere", "name": "Bo", "x": 1, "y": 2, "typeId": "add-bench", "label": "", "turn": 0, "shape": "circle", "r": 1}))
    c.get("/api/submissions")
    assert len(calls) == 1, "a ghost is not a change to the drawings"
    for msg in ({"t": "changed", "kind": "vote", "id": SUB["id"]}, {"t": "changed", "kind": "deleted", "id": "x"},
                {"t": "placed", "id": "p1", "kind": "point", "typeId": "add-tree", "color": "#6f9b2c", "x": 1, "y": 2, "name": None}):
        n = len(calls)
        asyncio.run(hub._deliver(msg))
        c.get("/api/submissions"); c.get("/api/submissions")
        assert len(calls) == n + 1, msg


def test_the_feed_is_kept_only_while_this_instance_hears_the_others(tmp_path, monkeypatch):
    """Across instances the feed is only as fresh as the NOTIFYs this instance hears: before its listener is up (an
    instance with no page open never starts one) and while it is down, every read goes to the store; going down or
    coming back drops what was kept (events in the gap are lost)."""
    import share_the_presence as live
    c, api = make_client(tmp_path, monkeypatch)

    class Bus:
        async def start(self, deliver, state=None): self.state = state
        async def send(self, msg): return None
        async def stop(self): return None

    hub = live.Hub(Bus(), changed=api.app.state.feed.drop)
    monkeypatch.setattr(api.app.state, "live", hub)
    calls = counting(api, monkeypatch)
    twice = lambda: (c.get("/api/submissions"), c.get("/api/submissions"))  # noqa: E731
    assert not hub.hears_the_others
    twice()
    assert len(calls) == 2, "kept before the listener was up"
    asyncio.run(hub._bus_state(True))
    assert hub.hears_the_others
    twice()
    assert len(calls) == 3
    asyncio.run(hub._bus_state(False))
    twice()
    assert len(calls) == 5, "kept while the listener was down"
    asyncio.run(hub._bus_state(True))
    twice()
    assert len(calls) == 6
    assert live.Hub(live.LocalBus()).hears_the_others  # one process: nothing to miss


def test_a_read_that_raced_a_write_does_not_keep_the_old_list(tmp_path, monkeypatch):
    c, api = make_client(tmp_path, monkeypatch)

    def a_write_lands():  # what a write route does once its store call has committed
        api.app.state.store.add_submission({**SUB, "id": "late-000001"}, "dev", "ip", 1)
        api.app.state.feed.drop()

    calls = counting(api, monkeypatch, during=a_write_lands)
    assert c.get("/api/submissions").json() == []  # read before the write committed
    assert [s["id"] for s in c.get("/api/submissions").json()] == ["late-000001"]
    assert len(calls) == 2


def test_the_feed_is_rebuilt_after_its_max_age(tmp_path, monkeypatch):
    """A backstop for what no event announces: an announcement the sender's full queue dropped, a row changed by hand."""
    c, api = make_client(tmp_path, monkeypatch)
    now = [100.0]
    monkeypatch.setattr(api.app.state.feed, "clock", lambda: now[0])
    calls = counting(api, monkeypatch)
    c.get("/api/submissions")
    now[0] += api.FEED_MAX_AGE_S - 0.1
    c.get("/api/submissions")
    assert len(calls) == 1
    now[0] += 0.2
    c.get("/api/submissions")
    assert len(calls) == 2


def test_reads_that_miss_together_never_wait_on_one_another(tmp_path, monkeypatch):
    """Each builds the list (as before the feed was kept). With a slow store and a write landing during every build
    (so no build is kept), eight reads at once take about one build's time, not eight queued behind each other; the
    next quiet reads are answered from one build."""
    c, api = make_client(tmp_path, monkeypatch)
    c.post("/api/submissions", json=SUB, headers=A)
    store, feed, calls = api.app.state.store, api.app.state.feed, []
    real, busy = store.list_submissions, [True]

    def slow_and_written_to():
        calls.append(1)
        rows = real()
        time.sleep(0.5)
        if busy[0]:
            feed.drop()  # a write committed meanwhile
        return rows

    monkeypatch.setattr(store, "list_submissions", slow_and_written_to)
    t = time.perf_counter()
    with ThreadPoolExecutor(8) as pool:
        got = list(pool.map(lambda _: c.get("/api/submissions"), range(8)))
    assert time.perf_counter() - t < 2.0, "the reads waited on one another"
    assert all(r.status_code == 200 and r.content == got[0].content for r in got)
    busy[0] = False
    n = len(calls)
    c.get("/api/submissions"); c.get("/api/submissions")
    assert len(calls) == n + 1


def test_the_export_origin_is_the_areas_when_one_is_named(tmp_path, monkeypatch):
    c, api = make_client(tmp_path, monkeypatch)
    ground = tmp_path / "10-fetch-the-ground" / "data"
    (ground / "somewhere").mkdir(parents=True)
    (ground / "heights.json").write_text('{"origin": {"lat": 40.81765, "lon": -73.961037}}')
    (ground / "somewhere" / "heights.json").write_text('{"origin": {"lat": 40.8008, "lon": -73.9736}}')
    monkeypatch.setattr(api, "HERE", tmp_path / "40-vote-on-proposals")
    monkeypatch.delenv("EXIT12N_AREA", raising=False)
    assert api._origin() == (40.81765, -73.961037)
    monkeypatch.setenv("EXIT12N_AREA", "somewhere")
    assert api._origin() == (40.8008, -73.9736)


def _jpeg(size=(120, 80)) -> bytes:
    import io
    from PIL import Image
    out = io.BytesIO()
    Image.new("RGB", size, (10, 90, 160)).save(out, "JPEG")
    return out.getvalue()


def test_a_drawings_author_keeps_one_photo_and_only_the_author(tmp_path, monkeypatch):
    monkeypatch.setenv("EXIT12N_AREA", "riverside-85-120")
    monkeypatch.setenv("EXIT12N_PHOTO_DIR", str(tmp_path / "photos"))
    c, api = make_client(tmp_path, monkeypatch)
    a, b = {"X-Voter-Id": "voter-aaaaaaaa"}, {"X-Voter-Id": "voter-bbbbbbbb"}
    sid = c.post("/api/submissions", json=SUB, headers=a).json()["id"]
    assert c.get("/api/photos").json() == {"ids": []}
    assert c.get(f"/api/submissions/{sid}/photo").status_code == 404
    assert c.put(f"/api/submissions/{sid}/photo", content=_jpeg(), headers=b).status_code == 403
    assert c.put("/api/submissions/nobody-here/photo", content=_jpeg(), headers=a).status_code == 404
    assert c.put(f"/api/submissions/{sid}/photo", content=_jpeg(), headers=a).status_code == 204
    assert c.get("/api/photos").json() == {"ids": [sid]}
    got = c.get(f"/api/submissions/{sid}/photo")
    assert got.status_code == 200 and got.headers["content-type"] == "image/jpeg" and got.content[:2] == b"\xff\xd8"


def test_a_photo_that_is_not_a_photo_or_too_big_is_refused_and_nothing_is_kept(tmp_path, monkeypatch):
    monkeypatch.setenv("EXIT12N_AREA", "riverside-85-120")
    monkeypatch.setenv("EXIT12N_PHOTO_DIR", str(tmp_path / "photos"))
    c, api = make_client(tmp_path, monkeypatch)
    a = {"X-Voter-Id": "voter-aaaaaaaa"}
    sid = c.post("/api/submissions", json=SUB, headers=a).json()["id"]
    assert c.put(f"/api/submissions/{sid}/photo", content=b"<svg onload=alert(1)/>", headers=a).status_code == 415
    assert c.put(f"/api/submissions/{sid}/photo", content=b"\xff\xd8" + b"0" * 1_600_000, headers=a).status_code == 413
    assert c.get("/api/photos").json() == {"ids": []}


def test_photo_routes_are_a_park_areas_and_absent_on_exit12n(tmp_path, monkeypatch):
    monkeypatch.delenv("EXIT12N_AREA", raising=False)
    monkeypatch.setenv("EXIT12N_PHOTO_DIR", str(tmp_path / "photos"))
    c, api = make_client(tmp_path, monkeypatch)
    a = {"X-Voter-Id": "voter-aaaaaaaa"}
    sid = c.post("/api/submissions", json=SUB, headers=a).json()["id"]
    assert c.get("/api/photos").status_code == 404
    assert c.put(f"/api/submissions/{sid}/photo", content=_jpeg(), headers=a).status_code == 404
    assert c.get(f"/api/submissions/{sid}/photo").status_code == 404


def test_a_body_that_outruns_its_cap_is_refused_and_an_odd_id_is_not_a_crash(tmp_path, monkeypatch):
    monkeypatch.setenv("EXIT12N_AREA", "riverside-85-120")
    c, api = make_client(tmp_path, monkeypatch)
    a = {"X-Voter-Id": "voter-aaaaaaaa"}
    sid = c.post("/api/submissions", json=SUB, headers=a).json()["id"]
    assert c.put(f"/api/submissions/{sid}/photo", content=b"\xff\xd8" + b"0" * 1_600_000, headers=a).status_code == 413
    short = {**SUB, "id": "sub-0001"}
    c.post("/api/submissions", json=short, headers=a)
    assert c.put("/api/submissions/sub-0001/photo", content=_jpeg(), headers=a).status_code in (204, 404)


def test_a_park_building_can_be_proposed_for_removal_and_never_moved(tmp_path, monkeypatch):
    c, api = make_client(tmp_path, monkeypatch)
    a = {"X-Voter-Id": "voter-aaaaaaaa"}
    existing = {"kind": "building", "id": "area:building:0a1b2c3d", "footprint": {"x": 5.0, "y": 5.0, "radiusM": 4.0}}
    removal = {"id": "sub-bld-0001", "kind": "point", "typeId": "remove-building", "widthM": 8, "shape": "circle", "color": "#888888", "coords": [[5.0, 5.0, 3.0]], "existing": existing}
    assert c.post("/api/submissions", json=removal, headers=a).status_code == 201
    assert c.post("/api/submissions", json={**removal, "id": "sub-bld-0002", "existing": {**existing, "id": "area:court:0a1b2c3d"}}, headers=a).status_code == 400   # a court's id on a building's removal
    assert c.post("/api/submissions", json={**removal, "id": "sub-bld-0003", "typeId": "move-building", "from": [5.0, 5.0, 3.0]}, headers=a).status_code == 400  # never moved
    assert c.post("/api/submissions", json={**removal, "id": "sub-bld-0004", "coords": [[500.0, 5.0, 3.0]]}, headers=a).status_code == 400          # sits on the building


def test_a_photo_is_served_with_an_etag_and_answers_304_to_it(tmp_path, monkeypatch):
    monkeypatch.setenv("EXIT12N_AREA", "riverside-85-120")
    monkeypatch.setenv("EXIT12N_PHOTO_DIR", str(tmp_path / "photos"))
    c, api = make_client(tmp_path, monkeypatch)
    a = {"X-Voter-Id": "voter-aaaaaaaa"}
    sid = c.post("/api/submissions", json=SUB, headers=a).json()["id"]
    assert c.put(f"/api/submissions/{sid}/photo", content=_jpeg(), headers=a).status_code == 204
    first = c.get(f"/api/submissions/{sid}/photo")
    etag = first.headers["etag"]
    assert first.headers["cache-control"].startswith("private") and etag
    assert c.get(f"/api/submissions/{sid}/photo", headers={"If-None-Match": etag}).status_code == 304
    assert c.put(f"/api/submissions/{sid}/photo", content=_jpeg((200, 100)), headers=a).status_code == 204
    assert c.get(f"/api/submissions/{sid}/photo").headers["etag"] != etag      # a changed photo is a new one


def test_a_drawing_id_with_a_trailing_newline_is_no_id(tmp_path, monkeypatch):
    monkeypatch.setenv("EXIT12N_AREA", "riverside-85-120")
    monkeypatch.setenv("EXIT12N_PHOTO_DIR", str(tmp_path / "photos"))
    c, api = make_client(tmp_path, monkeypatch)
    a = {"X-Voter-Id": "voter-aaaaaaaa"}
    sid = c.post("/api/submissions", json=SUB, headers=a).json()["id"]
    assert c.put(f"/api/submissions/{sid}%0A/photo", content=_jpeg(), headers=a).status_code in (404, 422)


# ── a size within its type's limits (proposal-sizes.json, the table the page clamps with) ─────────────────────────────
def test_a_size_set_outside_its_types_limits_is_refused(tmp_path, monkeypatch):
    monkeypatch.delenv("EXIT12N_AREA", raising=False)
    c, api = make_client(tmp_path, monkeypatch)
    a = {"X-Voter-Id": "voter-aaaaaaaa"}
    post = lambda n, **over: c.post("/api/submissions", json={**SUB, "id": f"size-{n:06d}", **over}, headers=a)  # noqa: E731
    tree = api.SIZES["types"]["add-tree"]  # the table is the page's too: a tree's crown from 1 m to its largest (20 m as this is written)
    lo, hi = tree["min"], tree["max"]
    assert lo == 1 and 15 <= hi < 40
    huge = post(1, widthM=40)
    assert huge.status_code == 422 and huge.json()["detail"] == f"add-tree: widthM 40 is outside {lo:g} to {hi:g} m"
    assert post(2, widthM=hi).status_code == 201 and post(3, widthM=lo).status_code == 201
    assert post(4, widthM=0.5).status_code == 422
    assert post(5, widthM=hi + 1e-10).status_code == 201  # a clamp's float, not a size past the limit
    long = post(6, typeId="food-truck", shape="square", widthM=9, lengthM=12)
    assert long.status_code == 422 and "lengthM 12" in long.json()["detail"] and "5 to 9 m" in long.json()["detail"]
    assert post(7, typeId="food-truck", shape="square", widthM=9, lengthM=6).status_code == 201
    # the smallest size is for the longer side: a bench 1.8 m long and 0.6 m deep, a court 24 m long and 11 m wide
    assert post(20, typeId="add-bench", shape="square", widthM=1.8, lengthM=0.6).status_code == 201
    assert post(21, typeId="tennis-court", shape="square", widthM=11, lengthM=24).status_code == 201
    assert post(22, typeId="add-bench", shape="square", widthM=1.0, lengthM=0.6).status_code == 422   # its longer side is under a bench's 1.2 m
    assert post(23, typeId="add-bench", shape="square", widthM=1.8, lengthM=0.1).status_code == 422   # under any point's 0.3 m
    # a type of one size is that size both ways
    assert post(24, typeId="add-pedestrian-signal", widthM=3).status_code == 201
    assert post(25, typeId="add-pedestrian-signal", shape="square", widthM=3, lengthM=1).status_code == 422
    assert post(26, typeId="add-pedestrian-signal", widthM=4).status_code == 422
    # no row for the type, or a row of the other kind: the general check, as before
    assert post(8, typeId="some-area-pin", widthM=60).status_code == 201
    assert post(9, typeId="some-area-pin", widthM=101).status_code == 422
    line = {"kind": "line", "shape": None, "coords": [[0, 0, 0], [5, 0, 0]], "waypoints": [[0, 0, 0], [5, 0, 0]]}
    assert post(10, typeId="add-tree", widthM=20, **line).status_code == 201  # a named path resolved to a place's type
    assert post(11, typeId="widen-sidewalk", widthM=30, **line).status_code == 422 and post(12, typeId="widen-sidewalk", widthM=10, **line).status_code == 201


def test_a_stored_size_outside_the_limits_stays_and_only_a_new_size_is_checked(tmp_path, monkeypatch):
    monkeypatch.delenv("EXIT12N_AREA", raising=False)
    c, api = make_client(tmp_path, monkeypatch)
    a, b = {"X-Voter-Id": "voter-aaaaaaaa"}, {"X-Voter-Id": "voter-bbbbbbbb"}
    with c:
        old = {**SUB, "id": "old-tree-01", "widthM": 40, "waypoints": None, "note": None}   # from before the limits: straight to the store
        api.app.state.store.add_submission(old, api.hash_id("voter-aaaaaaaa"), "ip", 1000)
        put = lambda **over: c.put("/api/submissions/old-tree-01", json={**SUB, "id": "old-tree-01", "widthM": 40, **over}, headers=a)  # noqa: E731
        moved = put(coords=[[9, 9, 3.5]], rotationDeg=30, note="moved, not resized")
        assert moved.status_code == 200 and moved.json()["widthM"] == 40 and moved.json()["coords"] == [[9, 9, 3.5]]
        assert c.post("/api/submissions/old-tree-01/vote", json={"dir": -1}, headers=b).status_code == 200
        assert put(widthM=30).status_code == 422          # a new size, still outside
        assert put(typeId="public-art").status_code == 422  # another type takes its own limits: the old size is no pass for it
        assert put(widthM=12).status_code == 409
        assert c.post("/api/submissions/old-tree-01/vote", json={"dir": 0}, headers=b).status_code == 200
        assert put(widthM=12).status_code == 200 and put(widthM=40).status_code == 422  # once inside, 40 is a new size again
        # a fork that only moves an old oversize proposal keeps its size; one that sets another size is checked
        api.app.state.store.add_submission({**old, "id": "old-tree-02"}, api.hash_id("voter-aaaaaaaa"), "ip", 2000)
        fork = lambda n, **over: c.post("/api/submissions", json={**SUB, "id": f"fork-{n:06d}", "widthM": 40, "forkedFrom": "old-tree-02", "coords": [[20, 2, 3.5]], **over}, headers=b)  # noqa: E731
        assert fork(1).status_code == 201 and fork(2, widthM=33).status_code == 422 and fork(3, widthM=9).status_code == 201
        assert fork(1).status_code == 201  # the retry of a saved drawing is acknowledged, not measured again


def test_an_area_keeps_the_general_check_and_every_row_is_well_formed(tmp_path, monkeypatch):
    monkeypatch.setenv("EXIT12N_AREA", "riverside-85-120")   # Riverside's API is unchanged: its page gives its types their own sizes
    c, api = make_client(tmp_path, monkeypatch)
    a = {"X-Voter-Id": "voter-aaaaaaaa"}
    assert c.post("/api/submissions", json={**SUB, "widthM": 40}, headers=a).status_code == 201
    rows = api.SIZES["types"]
    assert len(rows) >= 80 and all(r["kind"] in ("point", "line") and 0 < r["min"] <= r["max"] <= 100 for r in rows.values())


def me_phase(c, h):
    return c.get("/api/me", headers=h).json()["phase"]


def place(c, h, n):
    r = c.post("/api/submissions", json={**SUB, "id": f"sub-turn-{n:04d}"}, headers=h)
    assert r.status_code == 201, r.text
    return r.json()


def test_place_then_remove_then_place_advances_the_turn_each_time(tmp_path, monkeypatch):
    """Eric, 11/21: "I removed an object I had placed and placed another, but it did not advance the turn". The card's
    remove is my + taken back (a vote of 0) and a delete is the author's own: neither lowers the turn (R7), so the
    second placement shows the turn one higher than the first."""
    c, _ = make_client(tmp_path, monkeypatch)
    h = {"X-Voter-Id": "voter-aaaaaaaa"}
    assert me_phase(c, h) == 0
    one = place(c, h, 1)
    assert one["phase"] == 0 and me_phase(c, h) == 1
    assert c.post(f"/api/submissions/{one['id']}/vote", json={"dir": 0}, headers=h).status_code == 200  # the card's remove
    assert me_phase(c, h) == 1
    two = place(c, h, 2)
    assert two["phase"] == 1 and me_phase(c, h) == 2
    assert c.delete(f"/api/submissions/{two['id']}", headers=h).status_code == 204  # the author's delete
    assert me_phase(c, h) == 2
    three = place(c, h, 3)
    assert three["phase"] == 2 and me_phase(c, h) == 3


def test_place_undo_redo_by_the_route_the_page_calls(tmp_path, monkeypatch):
    c, _ = make_client(tmp_path, monkeypatch)
    for h in ({"X-Voter-Id": "voter-aaaaaaaa"},):
        one = place(c, h, 1)
        r = c.put(f"/api/submissions/{one['id']}/placement", json={"active": False}, headers=h)
        assert r.status_code == 200 and r.json()["phase"] == 0 and me_phase(c, h) == 0
        r = c.put(f"/api/submissions/{one['id']}/placement", json={"active": True}, headers=h)
        assert r.status_code == 200 and r.json()["phase"] == 1 and me_phase(c, h) == 1


@pytest.mark.parametrize("email", ["boss@example.org", "visitor@example.org"])
def test_a_signed_in_visitor_and_an_admin_count_turns_the_same_way(tmp_path, monkeypatch, email):
    """The preview is tried signed in with the stand-in route, as an admin (boss@example.org): place, remove, place, then
    Undo and Redo of the last placement take the turn 1, 1, 2, 1, 2 with no refusal (R1, R6, R7)."""
    from urllib.parse import parse_qs, urlsplit
    monkeypatch.setenv("EXIT12N_FAKE_AUTH", "1")
    monkeypatch.setenv("EXIT12N_SESSION_SECRET", "x" * 40)
    monkeypatch.setenv("EXIT12N_ADMIN_EMAILS", "boss@example.org")
    c, api = make_client(tmp_path, monkeypatch)
    import know_the_people as people
    if not any(getattr(r, "path", "") == "/api/people" for r in api.app.routes):
        api.app.include_router(people.router)
    browser = {"X-Voter-Id": "voter-aaaaaaaa"}
    ticket = c.post("/api/auth/start", headers=browser).json()["ticket"]
    back = c.get("/api/auth/fake", params={"sub": "turn-1", "ticket": ticket, "email": email}, follow_redirects=False)
    code = parse_qs(urlsplit(back.headers["location"]).fragment)["signed-in"][0]
    token = c.post("/api/auth/redeem", json={"code": code}, headers=browser).json()["token"]
    h = {"X-Voter-Id": "voter-bbbbbbbb", "Authorization": "Bearer " + token}
    assert c.get("/api/me", headers=h).json()["admin"] is (email == "boss@example.org")
    turns = []
    a = place(c, h, 1); turns.append(me_phase(c, h))
    assert c.post(f"/api/submissions/{a['id']}/vote", json={"dir": 0}, headers=h).status_code == 200; turns.append(me_phase(c, h))
    b = place(c, h, 2); turns.append(me_phase(c, h))
    assert c.put(f"/api/submissions/{b['id']}/placement", json={"active": False}, headers=h).status_code == 200; turns.append(me_phase(c, h))
    assert c.put(f"/api/submissions/{b['id']}/placement", json={"active": True}, headers=h).status_code == 200; turns.append(me_phase(c, h))
    assert turns == [1, 1, 2, 1, 2] and [a["phase"], b["phase"]] == [0, 1]


def test_a_proposal_at_116th_and_riverside_is_accepted(tmp_path, monkeypatch):
    """Eric, 11/22: he stood at W 116th St and Riverside Drive (40.8094, -73.9654: local x -367.6, y -918.4) and must be
    able to place there. The server keeps no rule of where; it takes it."""
    c, _ = make_client(tmp_path, monkeypatch)
    r = c.post("/api/submissions", json={**SUB, "id": "sub-116th-rd", "coords": [[-367.6, -918.4, 12.0]]}, headers={"X-Voter-Id": "voter-eric-116"})
    assert r.status_code == 201, r.text


def test_the_feed_carries_the_city_seed_as_a_system_vote_and_people_votes_keep_their_shape(tmp_path, monkeypatch):
    from seed_city_proposals import seed_city_proposals
    c, api = make_client(tmp_path, monkeypatch)
    source = "https://montreal.ca/articles/reunification-du-parc-du-pere-marquette-97239"
    seed_city_proposals(api.app.state.store, {"cityProposals": [{
        "id": "mtl-city-1", "kind": "point", "typeId": "add-tree", "widthM": 6, "shape": "circle", "color": "#808080",
        "coords": [[0, 0, 0]], "createdAt": 1796054400000, "note": "City plan.", "label": "Trees", "source": source}]})
    a = {"X-Voter-Id": "voter-aaaaaaaa"}
    feed = c.get("/api/submissions").json()
    assert [row["votes"] for row in feed] == [[{"voterId": "system:ville-de-montreal", "dir": 1, "phase": 0, "systemSeed": {"source": source}}]]
    assert feed[0]["othersVoted"] is False and feed[0]["authorId"] == "system:ville-de-montreal"
    # a person's + and its undo leave the seed, and the person's vote has no seed key
    voted = c.post("/api/submissions/mtl-city-1/vote", json={"dir": 1}, headers=a).json()
    human = [v for v in voted["votes"] if v["voterId"] != "system:ville-de-montreal"]
    assert human == [{"voterId": api.hash_id("voter-aaaaaaaa"), "dir": 1, "phase": human[0]["phase"]}]
    assert voted["othersVoted"] is True
    undone = c.post("/api/submissions/mtl-city-1/vote", json={"dir": 0}, headers=a).json()
    assert [v["voterId"] for v in undone["votes"]] == ["system:ville-de-montreal"] and undone["othersVoted"] is False
    # nobody but the city changes or deletes it, and a person's account totals do not count the seed
    assert c.put("/api/submissions/mtl-city-1", json={**SUB, "id": "mtl-city-1"}, headers=a).status_code == 403
    assert c.delete("/api/submissions/mtl-city-1", headers=a).status_code == 403
    assert api.app.state.store.votes_cast(api.hash_id("voter-aaaaaaaa")) == 0
"""X-02: bound stored geometry and the feed before untrusted drawings can exhaust memory."""
import importlib
import sys
from concurrent.futures import ThreadPoolExecutor

import pytest
from fastapi.testclient import TestClient

BOUNDED_SUB = {"id": "bounded-line-01", "kind": "line", "typeId": "add-bike-lane", "widthM": 1.5, "color": "#666666", "coords": [[0, 0, 0], [10, 0, 0]]}


def bounded_client(tmp_path, monkeypatch):
    monkeypatch.setenv("EXIT12N_DB_PATH", str(tmp_path / "t.sqlite"))
    sys.modules.pop("serve_the_votes", None)
    api = importlib.import_module("serve_the_votes")
    return TestClient(api.app), api


def test_oversized_geometry_is_refused_and_normal_densified_line_is_simplified(tmp_path, monkeypatch):
    c, api = bounded_client(tmp_path, monkeypatch)
    h = {"X-Voter-Id": "bounded-author-01"}
    r = c.post("/api/submissions", json={**BOUNDED_SUB, "coords": [[i, 0, 0] for i in range(3000)]}, headers=h)
    assert r.status_code == 422
    original = [[i / 10, 0, 0] for i in range(1120)]
    r = c.post("/api/submissions", json={**BOUNDED_SUB, "coords": original}, headers=h)
    assert r.status_code == 201
    assert r.json()["coords"] == [original[0], original[-1]]
    assert c.post("/api/submissions", json={**BOUNDED_SUB, "coords": original}, headers=h).status_code == 201
    assert c.get("/api/export.geojson").status_code == 200


def test_quota_failure_rolls_back_placement_and_author_cannot_grow_an_existing_row(tmp_path, monkeypatch):
    c, api = bounded_client(tmp_path, monkeypatch)
    import keep_the_votes as kv
    monkeypatch.setattr(kv, "AUTHOR_STORAGE_BYTES", 800)
    h = {"X-Voter-Id": "bounded-author-01"}
    r = c.post("/api/submissions", json=BOUNDED_SUB, headers=h)
    assert r.status_code == 201
    before = c.get("/api/me", headers=h).json()["phase"]
    r = c.put('/api/submissions/' + BOUNDED_SUB['id'], json={**BOUNDED_SUB, "note": "x" * 500}, headers=h)
    assert r.status_code == 429
    assert c.get("/api/submissions").json()[0]["note"] is None
    assert c.get("/api/me", headers=h).json()["phase"] == before


def test_global_row_budget_is_atomic_under_concurrent_authors(tmp_path, monkeypatch):
    c, api = bounded_client(tmp_path, monkeypatch)
    import keep_the_votes as kv
    monkeypatch.setattr(kv, "GLOBAL_SUBMISSIONS", 3)
    with ThreadPoolExecutor(6) as pool:
        statuses = list(pool.map(lambda n: c.post('/api/submissions', json={**BOUNDED_SUB, "id": f"bounded-line-{n:02d}"}, headers={"X-Voter-Id": f"bounded-author-{n:02d}"}).status_code, range(6)))
    assert statuses.count(201) == 3 and statuses.count(429) == 3
    assert len(c.get("/api/submissions").json()) == 3


def test_feed_vote_query_has_no_parameter_per_submission(tmp_path, monkeypatch):
    _, api = bounded_client(tmp_path, monkeypatch)
    store = api.app.state.store
    for n in range(12):
        store.add_submission({**BOUNDED_SUB, "id": f"join-line-{n:03d}"}, f"author-{n}", "ip", n + 1)
    queries = []
    real = store._all
    def watched(cur, sql, args=()):
        if 'FROM votes' in sql:
            queries.append((sql, args))
        return real(cur, sql, args)
    monkeypatch.setattr(store, '_all', watched)
    assert len(store.list_submissions()) == 12
    assert queries and all(len(args) <= 1 for _, args in queries)
    assert any('JOIN' in sql.upper() for sql, _ in queries)


def test_author_row_and_global_byte_budgets(tmp_path, monkeypatch):
    c, api = bounded_client(tmp_path, monkeypatch)
    import keep_the_votes as kv
    monkeypatch.setattr(kv, "AUTHOR_SUBMISSIONS", 1)
    h = {"X-Voter-Id": "bounded-author-01"}
    assert c.post('/api/submissions', json=BOUNDED_SUB, headers=h).status_code == 201
    assert c.post('/api/submissions', json={**BOUNDED_SUB, 'id':'bounded-line-02'}, headers=h).status_code == 429
    monkeypatch.setattr(kv, "GLOBAL_STORAGE_BYTES", 800)
    assert c.post('/api/submissions', json={**BOUNDED_SUB, 'id':'bounded-line-03'}, headers={'X-Voter-Id':'bounded-author-02'}).status_code == 429
    assert len(c.get('/api/submissions').json()) == 1


def test_postgres_quota_rolls_back_across_instances(tmp_path, monkeypatch):
    import os
    import uuid
    dsn = os.environ.get('EXIT12N_TEST_DATABASE_URL')
    if not dsn:
        pytest.skip('throwaway Postgres unavailable')
    import psycopg
    import keep_the_votes as kv
    schema = 'bounded_' + uuid.uuid4().hex
    with psycopg.connect(dsn, autocommit=True) as con:
        con.execute(f'CREATE SCHEMA {schema}')
        scoped = f"{dsn}{'&' if '?' in dsn else '?'}options=-csearch_path%3D{schema}"
        stores = [kv.PostgresStore(scoped), kv.PostgresStore(scoped)]
        try:
            monkeypatch.setattr(kv, 'GLOBAL_SUBMISSIONS', 2)
            def add(n):
                try:
                    stores[n % 2].add_submission({**BOUNDED_SUB, 'id':f'pg-line-{n:04d}'}, f'author-{n}', 'ip', n+1)
                    return 'saved'
                except kv.StorageQuota:
                    return 'full'
            with ThreadPoolExecutor(6) as pool:
                results = list(pool.map(add, range(6)))
            assert results.count('saved') == 2 and results.count('full') == 4
            assert len(stores[0].list_submissions()) == 2
        finally:
            for store in stores:
                store.close()
            con.execute(f'DROP SCHEMA {schema} CASCADE')


def test_trace_context_is_never_extracted_even_with_a_future_provider(tmp_path, monkeypatch):
    from opentelemetry import propagate
    c, api = make_client(tmp_path, monkeypatch)
    # A non-NoOp provider would activate native tracing if this app left the default enabled.
    api.app._telemetry['tracer_provider'] = object()
    def forbidden(*args, **kwargs):
        raise AssertionError('untrusted trace context reached the extractor')
    monkeypatch.setattr(propagate, 'extract', forbidden)
    assert c.get('/api/health', headers={'traceparent': 'untrusted-context'}).status_code == 200
