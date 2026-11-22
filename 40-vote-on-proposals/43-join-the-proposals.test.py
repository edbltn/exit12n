"""HTTP contract for phases, joint votes, feed cache invalidation and reversible takes."""
import importlib
import json
import sys

import pytest

A = {"X-Voter-Id": "voter-aaaaaaaa"}
B = {"X-Voter-Id": "voter-bbbbbbbb"}
SUB = {"id": "proposal-0001", "kind": "point", "typeId": "add-bench", "widthM": 2, "color": "#777777", "coords": [[0, 0, 0]]}


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("EXIT12N_DB_PATH", str(tmp_path / "votes.sqlite"))
    monkeypatch.delenv("EXIT12N_DATABASE_URL", raising=False)
    sys.modules.pop("serve_the_votes", None)
    api = importlib.import_module("serve_the_votes")
    from fastapi.testclient import TestClient
    with TestClient(api.app) as c:
        yield c, api


def test_http_instead_undo_and_conditional_votes_do_not_change_lifetime_phase(client):
    c, api = client
    mine = c.post("/api/submissions", json=SUB, headers=A).json()
    target = c.post("/api/submissions", json={**SUB, "id": "proposal-0002"}, headers=B).json()
    assert mine["phase"] == 0 and mine["votes"][0]["phase"] == 0
    assert c.get("/api/me", headers=A).json()["phase"] == 1
    assert c.get("/api/joints").json() == []
    made = c.post("/api/joints", json={"members": [target["id"], mine["id"], mine["id"]]}, headers=A)
    assert made.status_code == 200
    joint = made.json()
    assert c.post("/api/joints", json={"members": [mine["id"], target["id"]]}, headers=B).json() == joint
    assert c.get("/api/joints").json() == [joint]
    voted = c.put(f"/api/joints/{joint['id']}/votes", json={"submissionIds": joint["members"], "dir": 1}, headers=A)
    assert voted.status_code == 200 and [v["phase"] for v in voted.json()["votes"]] == [1, 1]
    assert c.get("/api/joints").json() == [voted.json()]
    assert c.put(f"/api/joints/{joint['id']}/votes", json={"submissionIds": ["missing"], "dir": 1}, headers=A).status_code == 400
    before = c.get("/api/submissions").json()
    pair = c.post(f"/api/submissions/{mine['id']}/instead", json={"target": target["id"]}, headers=A)
    assert pair.status_code == 200 and pair.json()["mine"]["votes"] == []
    assert c.get("/api/submissions").json() != before
    assert c.get("/api/me", headers=A).json()["phase"] == 1
    assert c.post(f"/api/submissions/{mine['id']}/instead", json={"target": target["id"]}, headers=A).json() == pair.json()
    undo = c.delete(f"/api/submissions/{mine['id']}/instead", params={"target": target["id"]}, headers=A)
    assert undo.status_code == 200 and undo.json()["mine"]["votes"] == [{**v, "phase": 1} for v in mine["votes"]]
    assert c.delete(f"/api/submissions/{mine['id']}/instead", params={"target": target["id"]}, headers=A).json() == undo.json()
    assert c.delete(f"/api/submissions/{mine['id']}", headers=A).status_code == 204
    # Member sets persist, but votes on a deleted member are removed.
    after = c.get("/api/joints").json()[0]
    assert after["members"] == joint["members"]
    assert [v["submissionId"] for v in after["votes"]] == [target["id"]]


@pytest.mark.parametrize("case,status", [("unknown", 404), ("not-mine", 409), ("own-target", 409), ("type", 400), ("old", 409), ("voted", 409)])
def test_http_instead_guards_leave_rows_unchanged(client, case, status):
    c, api = client
    c.post("/api/submissions", json=SUB, headers=A)
    c.post("/api/submissions", json={**SUB, "id": "proposal-0002", "typeId": "add-tree" if case == "type" else "add-bench"}, headers=A if case == "own-target" else B)
    if case == "old":
        with api.app.state.store._tx(write=True) as cur:
            cur.execute("UPDATE submissions SET created_at=0 WHERE id='proposal-0001'")
    if case == "voted":
        c.post("/api/submissions/proposal-0001/vote", json={"dir": -1}, headers=B)
    before = api.app.state.store.list_submissions()
    response = c.post("/api/submissions/proposal-0001/instead", json={"target": "unknown" if case == "unknown" else "proposal-0002"}, headers=B if case == "not-mine" else A)
    assert response.status_code == status, response.text
    assert api.app.state.store.list_submissions() == before


def test_joint_bad_requests_and_missing_ids(client):
    c, _ = client
    c.post("/api/submissions", json=SUB, headers=A)
    for members in [[SUB["id"], SUB["id"]], [SUB["id"], "missing"], [str(i) for i in range(51)]]:
        assert c.post("/api/joints", json={"members": members}, headers=A).status_code == 400
    assert c.put("/api/joints/unknown/votes", json={"submissionIds": [], "dir": 1}, headers=A).status_code == 404


def test_link_replaces_my_direct_vote_atomically_and_preserves_zero_vote_proposals(client):
    c, api = client
    c.post('/api/submissions', json=SUB, headers=A)
    c.post('/api/submissions', json={**SUB, 'id': 'proposal-0002'}, headers=B)
    result = c.post('/api/submissions/proposal-0001/link', json={'target': 'proposal-0002'}, headers=A)
    assert result.status_code == 200, result.text
    data = result.json()
    assert data['mine']['votes'] == []
    assert {v['submissionId'] for v in data['joint']['votes']} == {'proposal-0001', 'proposal-0002'}
    assert all(v['voterId'] == data['mine']['authorId'] for v in data['joint']['votes'])
    assert len(c.get('/api/submissions').json()) == 2
    assert c.get('/api/me', headers=A).json()['phase'] == 1
    assert c.post('/api/submissions/proposal-0001/link', json={'target': 'proposal-0002'}, headers=A).json() == data
    assert c.get('/api/joints').json() == [data['joint']]


def test_link_never_withdraws_the_object_i_placed_and_leaves_it_at_0_plus_1_linked(client):
    """Eric, 11/21: linking unvotes but recasts it as a linked vote, as one operation, so the placed object is never removed."""
    c, api = client
    mine = c.post('/api/submissions', json=SUB, headers=A).json()
    c.post('/api/submissions', json={**SUB, 'id': 'proposal-0002'}, headers=B)
    me = c.get('/api/me', headers=A).json()
    assert 'proposal-0001' in me.get('placementIds', ['proposal-0001'])
    result = c.post('/api/submissions/proposal-0001/link', json={'target': 'proposal-0002'}, headers=A).json()
    row = next(r for r in c.get('/api/submissions').json() if r['id'] == 'proposal-0001')
    assert row == result['mine']
    assert row['votes'] == [] and row['conditionalVotes'] == 1          # 0 direct, 1 linked: it stands, listed
    after = c.get('/api/me', headers=A).json()
    assert after['phase'] == me['phase']                                  # no turn spent, none given back
    assert after.get('placementIds') == me.get('placementIds')            # still my placement: not withdrawn


@pytest.mark.parametrize('target,headers,status', [('missing', A, 404), ('proposal-0001', A, 400), ('proposal-0002', B, 409)])
def test_link_guards_are_atomic(client, target, headers, status):
    c, api = client
    c.post('/api/submissions', json=SUB, headers=A)
    c.post('/api/submissions', json={**SUB, 'id': 'proposal-0002'}, headers=B)
    before = c.get('/api/submissions').json()
    assert c.post('/api/submissions/proposal-0001/link', json={'target': target}, headers=headers).status_code == status
    assert c.get('/api/submissions').json() == before
    assert c.get('/api/joints').json() == []


def test_link_makes_both_of_my_votes_conditional(client):
    c, api = client
    mine = c.post('/api/submissions', json=SUB, headers=A).json()
    c.post('/api/submissions', json={**SUB, 'id': 'proposal-0002'}, headers=B)
    c.post('/api/submissions/proposal-0002/vote', json={'dir': 1}, headers=A)
    result = c.post('/api/submissions/proposal-0001/link', json={'target': 'proposal-0002'}, headers=A).json()
    for row in [result['mine'], result['target']]:
        assert not any(v['voterId'] == mine['authorId'] for v in row['votes'])
        assert row['conditionalVotes'] == 1


def test_http_turn_zero_and_explicit_placement_undo_redo(client):
    c, _ = client
    assert c.get('/api/me', headers=A).json()['phase'] == 0
    sub = c.post('/api/submissions', json=SUB, headers=A).json()
    assert sub['phase'] == 0
    path = '/api/submissions/' + sub['id'] + '/placement'
    assert c.put(path, json={'active': False}, headers=B).status_code == 409
    for _ in range(2):
        assert c.put(path, json={'active': False}, headers=A).json()['phase'] == 0
    for _ in range(2):
        assert c.put(path, json={'active': True}, headers=A).json()['phase'] == 1
    assert c.get('/api/me', headers=A).json()['phase'] == 1
    assert c.post('/api/submissions/' + sub['id'] + '/vote', json={'dir':0}, headers=A).status_code == 200
    assert c.get('/api/me', headers=A).json()['phase'] == 1



def _mine(c, sid):
    """My direct votes on a proposal, and the linked votes it counts, as the page reads them."""
    row = next(s for s in c.get("/api/submissions").json() if s["id"] == sid)
    me = c.get("/api/me", headers=A).json()["userId"]
    return [v["dir"] for v in row["votes"] if v["voterId"] == me], row["conditionalVotes"]


def test_a_voted_proposal_toggled_off_and_on_in_a_joint_goes_from_direct_to_linked(client):
    """The joint view's switch (Eric, 11/21): a direct + shows toggled, off takes it back, on again casts a linked vote."""
    c, api = client
    c.post("/api/submissions", json=SUB, headers=A)                                 # my placement carries my +
    c.post("/api/submissions", json={**SUB, "id": "proposal-0002"}, headers=B)
    joint = c.post("/api/joints", json={"members": ["proposal-0001", "proposal-0002"]}, headers=A).json()
    assert _mine(c, "proposal-0001") == ([1], 0)
    assert c.post("/api/submissions/proposal-0001/vote", json={"dir": 0}, headers=A).status_code == 200   # off
    assert _mine(c, "proposal-0001") == ([], 0)
    on = c.put(f"/api/joints/{joint['id']}/votes", json={"submissionIds": ["proposal-0001"], "dir": 1}, headers=A)   # on again
    assert on.status_code == 200
    assert [v["submissionId"] for v in on.json()["votes"]] == ["proposal-0001"]
    assert _mine(c, "proposal-0001") == ([], 1)                                     # linked, not direct
    off = c.put(f"/api/joints/{joint['id']}/votes", json={"submissionIds": ["proposal-0001"], "dir": 0}, headers=A)
    assert off.json()["votes"] == [] and _mine(c, "proposal-0001") == ([], 0)
    assert c.get("/api/joints").json() == [off.json()]                              # the joint itself stays


def test_a_direct_and_a_linked_vote_stand_side_by_side_and_each_is_taken_back_on_its_own(client):
    c, api = client
    c.post("/api/submissions", json=SUB, headers=A)
    c.post("/api/submissions", json={**SUB, "id": "proposal-0002"}, headers=B)
    joint = c.post("/api/joints", json={"members": ["proposal-0001", "proposal-0002"]}, headers=A).json()
    c.put(f"/api/joints/{joint['id']}/votes", json={"submissionIds": ["proposal-0001"], "dir": 1}, headers=A)
    assert _mine(c, "proposal-0001") == ([1], 1)
    c.post("/api/submissions/proposal-0001/vote", json={"dir": 0}, headers=A)
    assert _mine(c, "proposal-0001") == ([], 1)
    c.put(f"/api/joints/{joint['id']}/votes", json={"submissionIds": ["proposal-0001"], "dir": 0}, headers=A)
    assert _mine(c, "proposal-0001") == ([], 0)
