"""X-01: no anonymous vote without a server-issued credential; enrolment is bounded across instances."""
import importlib
import sys
from concurrent.futures import ThreadPoolExecutor

from fastapi.testclient import TestClient

SUB = {"id": "security-tree-01", "kind": "point", "typeId": "add-tree", "widthM": 1.5, "shape": "circle", "color": "#666666", "coords": [[1, 2, 3.5]]}


def client(tmp_path, monkeypatch):
    monkeypatch.setenv("EXIT12N_DB_PATH", str(tmp_path / "t.sqlite"))
    monkeypatch.setenv("EXIT12N_DEVICE_PROOFS", "on")
    sys.modules.pop("serve_the_votes", None)
    api = importlib.import_module("serve_the_votes")
    return TestClient(api.app), api


def enrol(c, voter="browser-existing-01", ip="2001:db8:1::1"):
    return c.post("/api/device", headers={"X-Voter-Id": voter, "X-Forwarded-For": f"1.2.3.4, {ip}"})


def test_unsigned_id_cannot_cast_or_place_and_signed_device_can(tmp_path, monkeypatch):
    c, api = client(tmp_path, monkeypatch)
    h = {"X-Voter-Id": "browser-existing-01"}
    assert c.post("/api/submissions", json=SUB, headers=h).status_code == 401
    issued = enrol(c)
    assert issued.status_code == 200, issued.text
    h["X-Device-Token"] = issued.json()["token"]
    assert c.post("/api/submissions", json=SUB, headers=h).status_code == 201
    for n in range(10):
        assert c.post(f"/api/submissions/{SUB['id']}/vote", json={"dir": 1}, headers={"X-Voter-Id": f"made-up-browser-{n}"}).status_code == 401
    assert len(c.get("/api/submissions").json()[0]["votes"]) == 1
    assert c.get("/api/me", headers={**h, "X-Voter-Id": "another-browser-01"}).status_code == 401
    assert c.get("/api/me", headers={**h, "X-Device-Token": h["X-Device-Token"][:-1] + "!"}).status_code == 401


def test_issue_limit_uses_last_hop_and_ipv6_64_and_is_durable(tmp_path, monkeypatch):
    c, api = client(tmp_path, monkeypatch)
    import issue_device_ids as ids
    monkeypatch.setattr(ids, "ISSUES_PER_HOUR", 2)
    assert enrol(c, "browser-first-01", "2001:db8:1::1").status_code == 200
    assert enrol(c, "browser-second-01", "2001:db8:1::2").status_code == 200
    # Another API instance sees the same database counter, and spoofed leftmost hops do not help.
    c2 = TestClient(api.app)
    assert enrol(c2, "browser-third-01", "2001:db8:1::ffff").status_code == 429
    assert enrol(c2, "browser-third-01", "2001:db8:2::1").status_code == 200
    # Retrying an enrolled browser cannot consume another identity or another quota slot.
    assert enrol(c, "browser-first-01", "2001:db8:1::1").status_code == 200


def test_existing_anonymous_browser_keeps_ownership_votes_and_turns(tmp_path, monkeypatch):
    c, api = client(tmp_path, monkeypatch)
    voter = "browser-existing-01"
    device = api.hash_id(voter)
    api.app.state.store.add_submission(SUB, device, "old-ip", 1000)
    old = api.app.state.store.user_state(device)
    proof = enrol(c, voter).json()["token"]
    h = {"X-Voter-Id": voter, "X-Device-Token": proof}
    me = c.get("/api/me", headers=h)
    assert me.status_code == 200
    assert me.json()["authorId"] == device and me.json()["phase"] == old["placements"]
    assert c.post(f"/api/submissions/{SUB['id']}/vote", json={"dir": -1}, headers=h).status_code == 200
    assert c.put(f"/api/submissions/{SUB['id']}", json={**SUB, "note": "still mine"}, headers=h).status_code == 200
    assert len(c.get("/api/submissions").json()[0]["votes"]) == 1


def test_client_address_ignores_spoofed_first_hop(tmp_path, monkeypatch):
    _, api = client(tmp_path, monkeypatch)
    from hold_back_a_flood import client_ip
    assert client_ip({"client": ("127.0.0.1", 1), "headers": [(b"x-forwarded-for", b"198.51.100.9, 203.0.113.4")]}) == "203.0.113.4"


def test_simultaneous_enrolments_share_a_single_budget(tmp_path, monkeypatch):
    c, api = client(tmp_path, monkeypatch)
    import issue_device_ids as ids
    monkeypatch.setattr(ids, "ISSUES_PER_HOUR", 3)
    with ThreadPoolExecutor(6) as pool:
        statuses = list(pool.map(lambda n: enrol(c, f"parallel-browser-{n}").status_code, range(6)))
    assert statuses.count(200) == 3 and statuses.count(429) == 3


def test_signed_in_voter_needs_no_anonymous_credential(tmp_path, monkeypatch):
    c, api = client(tmp_path, monkeypatch)
    import sign_in_with_city_edit as auth
    store = api.app.state.store
    user = api.hash_id("existing-account-browser")
    with store._tx(write=True) as cur:
        store._user(cur, user, api.now_ms())
        cur.execute(store._q("UPDATE users SET kind='account',subject=? WHERE id=?"), ("google-oauth2|security-test", user))
    token = "security-test-session-token"
    with store._tx(write=True) as cur:
        cur.execute(store._q("INSERT INTO sessions(token_hash,user_id,created_at,last_seen) VALUES (?,?,?,?)"), (auth.secret_hash(token), user, api.now_ms(), api.now_ms()))
    r = c.post("/api/submissions", json=SUB, headers={"X-Voter-Id": "new-account-browser-01", "Authorization": "Bearer " + token})
    assert r.status_code == 201 and r.json()["authorId"] == user


def test_postgres_instances_share_enrolment_budget(tmp_path, monkeypatch):
    import os
    import uuid
    import pytest
    dsn = os.environ.get("EXIT12N_TEST_DATABASE_URL")
    if not dsn:
        pytest.skip("throwaway Postgres unavailable")
    import psycopg
    from keep_the_votes import PostgresStore
    import issue_device_ids as ids
    schema = "security_devices_" + uuid.uuid4().hex
    with psycopg.connect(dsn, autocommit=True) as con:
        con.execute(f"CREATE SCHEMA {schema}")
        scoped = f"{dsn}{'&' if '?' in dsn else '?'}options=-csearch_path%3D{schema}"
        stores = [PostgresStore(scoped), PostgresStore(scoped)]
        try:
            c, api = client(tmp_path, monkeypatch)
            monkeypatch.setattr(ids, "ISSUES_PER_HOUR", 2)
            api.app.state.store = stores[0]
            assert enrol(c, "postgres-browser-01").status_code == 200
            api.app.state.store = stores[1]
            assert enrol(c, "postgres-browser-02").status_code == 200
            assert enrol(c, "postgres-browser-03").status_code == 429
            assert enrol(c, "postgres-browser-01").status_code == 200
        finally:
            for store in stores:
                store.close()
            con.execute(f"DROP SCHEMA {schema} CASCADE")
