"""Admin mode on the server: who is an admin, and a removal that restore gives back whole. Local, fake auth, SQLite."""
import base64
import importlib
import json
import sqlite3
import sys
from urllib.parse import parse_qs, urlsplit

import pytest

A = {"X-Voter-Id": "browser-anonymous-a"}
B = {"X-Voter-Id": "browser-anonymous-b"}
C = {"X-Voter-Id": "browser-anonymous-c"}
BOSS = {"X-Voter-Id": "browser-of-the-boss"}
BENCH = {"id": "proposal-bench-1", "kind": "point", "typeId": "add-bench", "widthM": 2, "color": "#777777", "coords": [[0, 0, 0]]}
TREE = {"id": "proposal-tree-01", "kind": "point", "typeId": "add-tree", "widthM": 3, "color": "#6f9b2c", "coords": [[30, 0, 0]]}
AUTH0 = ("AUTH0_DOMAIN", "AUTH0_CLIENT_ID", "AUTH0_CLIENT_SECRET", "AUTH0_REDIRECT_URI")


def start(tmp_path, monkeypatch, admins: str | None = "Boss@Example.org", auth0: bool = False, domains: str | None = None):
    monkeypatch.setenv("EXIT12N_DB_PATH", str(tmp_path / "test.sqlite"))
    monkeypatch.setenv("EXIT12N_SESSION_SECRET", "local-test-secret")
    monkeypatch.setenv("EXIT12N_ALLOWED_ORIGINS", "https://sphericalharmonics.org")
    monkeypatch.delenv("K_SERVICE", raising=False)
    monkeypatch.delenv("EXIT12N_DATABASE_URL", raising=False)
    for key in AUTH0:
        monkeypatch.delenv(key, raising=False)
    if auth0:
        monkeypatch.delenv("EXIT12N_FAKE_AUTH", raising=False)
        monkeypatch.setenv("AUTH0_DOMAIN", "tenant.example.auth0.com")
        monkeypatch.setenv("AUTH0_CLIENT_ID", "client-123")
        monkeypatch.setenv("AUTH0_CLIENT_SECRET", "shh")
        monkeypatch.setenv("AUTH0_REDIRECT_URI", "http://localhost:5173/api/auth/callback")
    else:
        monkeypatch.setenv("EXIT12N_FAKE_AUTH", "1")
    if admins is None:
        monkeypatch.delenv("EXIT12N_ADMIN_EMAILS", raising=False)
    else:
        monkeypatch.setenv("EXIT12N_ADMIN_EMAILS", admins)
    if domains is None:
        monkeypatch.delenv("EXIT12N_ADMIN_DOMAINS", raising=False)
    else:
        monkeypatch.setenv("EXIT12N_ADMIN_DOMAINS", domains)
    for mod in ["serve_the_votes", "know_the_people", "sign_in_with_city_edit"]:
        sys.modules.pop(mod, None)
    api = importlib.import_module("serve_the_votes")
    from fastapi.testclient import TestClient
    return TestClient(api.app), api


@pytest.fixture
def client(tmp_path, monkeypatch):
    c, api = start(tmp_path, monkeypatch)
    with c:
        yield c, api


def sign_in(c, headers, subject, name="Someone", email=None):
    """The local fake sign-in; `email` stands for a verified Google address. Answers the signed-in headers."""
    ticket = c.post("/api/auth/start", headers=headers).json()["ticket"]
    params = {"ticket": ticket, "sub": subject, "name": name, "returnTo": "http://localhost:53191/"}
    if email is not None:
        params["email"] = email
    answer = c.get("/api/auth/fake", params=params, follow_redirects=False)
    assert answer.status_code == 302, answer.text
    code = parse_qs(urlsplit(answer.headers["location"]).fragment)["signed-in"][0]
    token = c.post("/api/auth/redeem", json={"code": code}, headers=headers).json()["token"]
    return {"X-Voter-Id": headers["X-Voter-Id"] + "-after", "Authorization": "Bearer " + token}


def boss(c):
    return sign_in(c, BOSS, "google-oauth2|boss", "The Boss", "boss@example.org")


def test_only_a_verified_google_address_is_an_email():
    auth = importlib.import_module("sign_in_with_city_edit")
    email = auth.verified_google_email
    assert email({"sub": "google-oauth2|1", "email": "Boss@Example.org", "email_verified": True}) == "boss@example.org"
    assert email({"sub": "google-oauth2|1", "email": "boss@example.org", "email_verified": False}) is None
    assert email({"sub": "google-oauth2|1", "email": "boss@example.org"}) is None
    assert email({"sub": "google-oauth2|1", "email": "boss@example.org", "email_verified": "true"}) is None  # a boolean, not a word
    # a password sign-up can claim any address: never an email here, verified or not
    assert email({"sub": "auth0|1", "email": "boss@example.org", "email_verified": True}) is None
    assert email({"sub": "google-oauth2|1", "email_verified": True}) is None
    assert email({"sub": "google-oauth2|1", "email": "not an address", "email_verified": True}) is None
    assert email({"sub": "google-oauth2|1", "email": "boss\u212a@example.org", "email_verified": True}) is None  # a Kelvin sign lower-cases to k


def test_the_admin_list_is_read_from_the_environment(monkeypatch):
    auth = importlib.import_module("sign_in_with_city_edit")
    monkeypatch.delenv("EXIT12N_ADMIN_EMAILS", raising=False)
    assert auth.admin_emails() == frozenset()
    monkeypatch.setenv("EXIT12N_ADMIN_EMAILS", " Boss@Example.org , second@example.org,, ")
    assert auth.admin_emails() == {"boss@example.org", "second@example.org"}
    monkeypatch.setenv("EXIT12N_ADMIN_EMAILS", "boss@example.org;Second@example.org third@example.org")  # as the deploy writes it
    assert auth.admin_emails() == {"boss@example.org", "second@example.org", "third@example.org"}
    monkeypatch.delenv("EXIT12N_FAKE_AUTH", raising=False)
    account = {"kind": "account", "email": "boss@example.org", "subject": "google-oauth2|1"}
    assert auth.is_admin(account) is True
    assert auth.is_admin({**account, "email": "other@example.org"}) is False
    assert auth.is_admin({**account, "email": None}) is False
    assert auth.is_admin({**account, "kind": "anon"}) is False  # never without an account
    assert auth.is_admin(None) is False
    monkeypatch.delenv("EXIT12N_ADMIN_EMAILS")
    assert auth.is_admin(account) is False  # no list, no admins


def test_me_says_admin_email_and_votes_and_no_feed_says_an_email(client):
    c, _ = client
    assert c.post("/api/submissions", json=BENCH, headers=A).status_code == 201
    assert c.post("/api/submissions", json=TREE, headers=A).status_code == 201
    signed = boss(c)
    me = c.get("/api/me", headers=signed).json()
    assert me["admin"] is True and me["email"] == "boss@example.org" and me["signedIn"] is True and me["votes"] == 0
    c.post(f"/api/submissions/{BENCH['id']}/vote", json={"dir": 1}, headers=signed)
    c.post(f"/api/submissions/{TREE['id']}/vote", json={"dir": -1}, headers=signed)
    assert c.get("/api/me", headers=signed).json()["votes"] == 2
    c.post(f"/api/submissions/{TREE['id']}/vote", json={"dir": 0}, headers=signed)
    assert c.get("/api/me", headers=signed).json()["votes"] == 1
    assert c.get("/api/auth/session", headers=signed).json()["admin"] is True
    # an author's own + counts as a vote cast; nobody else is an admin
    anon = c.get("/api/me", headers=A).json()
    assert anon["admin"] is False and anon["email"] is None and anon["votes"] == 2
    assert c.get("/api/auth/session", headers=A).json()["admin"] is False
    other = sign_in(c, B, "google-oauth2|other", "Other", "other@example.org")
    assert c.get("/api/me", headers=other).json()["admin"] is False
    no_email = sign_in(c, C, "auth0|password-user", "Claims the name")
    assert c.get("/api/me", headers=no_email).json() == {**c.get("/api/me", headers=no_email).json(), "admin": False, "email": None}
    for path in ("/api/people", "/api/submissions", "/api/joints"):
        assert "example.org" not in c.get(path).text


def test_no_admin_list_means_no_admin(tmp_path, monkeypatch):
    c, _ = start(tmp_path, monkeypatch, admins=None)
    with c:
        assert c.post("/api/submissions", json=BENCH, headers=A).status_code == 201
        signed = boss(c)
        assert c.get("/api/me", headers=signed).json()["admin"] is False
        assert c.delete(f"/api/admin/submissions/{BENCH['id']}", headers=signed).status_code == 403
        assert [s["id"] for s in c.get("/api/submissions").json()] == [BENCH["id"]]


def test_the_server_refuses_everyone_but_an_admin(client):
    c, _ = client
    assert c.post("/api/submissions", json=BENCH, headers=A).status_code == 201
    other = sign_in(c, B, "google-oauth2|other", "Other", "other@example.org")
    for who in (A, C, other):  # its author, a stranger, a signed-in account that is not on the list
        assert c.delete(f"/api/admin/submissions/{BENCH['id']}", headers=who).status_code == 403
        assert c.post(f"/api/admin/submissions/{BENCH['id']}/restore", headers=who).status_code == 403
    assert c.delete(f"/api/admin/submissions/{BENCH['id']}").status_code in (400, 403)  # no identity at all
    assert [s["id"] for s in c.get("/api/submissions").json()] == [BENCH["id"]]
    # a signed-out admin is nobody: the session is the proof, not the browser
    signed = boss(c)
    c.post("/api/auth/logout", headers=signed)
    assert c.delete(f"/api/admin/submissions/{BENCH['id']}", headers=signed).status_code == 401
    assert [s["id"] for s in c.get("/api/submissions").json()] == [BENCH["id"]]


def rows(path, table, where_id):
    con = sqlite3.connect(path)
    con.row_factory = sqlite3.Row
    try:
        return sorted(json.dumps(dict(r), sort_keys=True) for r in con.execute(f"SELECT * FROM {table} WHERE submission_id = ?", (where_id,)))
    finally:
        con.close()


def test_an_admin_removes_any_proposal_and_restore_gives_it_back_with_its_votes(client, tmp_path):
    c, _ = client
    db = tmp_path / "test.sqlite"
    # A places a bench (phase 1), then a tree (so A is at phase 3); B places nothing and votes; C has placed once and votes at phase 2
    assert c.post("/api/submissions", json=BENCH, headers=A).status_code == 201
    assert c.post("/api/submissions", json=TREE, headers=A).status_code == 201
    assert c.post("/api/submissions", json={**TREE, "id": "proposal-tree-02", "coords": [[60, 0, 0]]}, headers=C).status_code == 201
    c.post(f"/api/submissions/{BENCH['id']}/vote", json={"dir": 1}, headers=B)
    c.post(f"/api/submissions/{BENCH['id']}/vote", json={"dir": -1}, headers=C)
    joint = c.post("/api/joints", json={"members": [BENCH["id"], TREE["id"]]}, headers=B).json()
    assert c.put(f"/api/joints/{joint['id']}/votes", json={"submissionIds": [BENCH["id"], TREE["id"]], "dir": 1}, headers=C).status_code == 200
    before = {s["id"]: s for s in c.get("/api/submissions").json()}
    before_rows = {t: rows(db, t, BENCH["id"]) for t in ("votes", "placements", "joint_votes")}
    assert len(before_rows["votes"]) == 3 and len(before_rows["placements"]) == 1 and len(before_rows["joint_votes"]) == 1
    phases = {k: c.get("/api/me", headers=h).json()["phase"] for k, h in (("a", A), ("b", B), ("c", C))}
    joints_before = c.get("/api/joints").json()

    signed = boss(c)
    assert c.delete(f"/api/admin/submissions/{BENCH['id']}", headers=signed).status_code == 204
    assert BENCH["id"] not in {s["id"] for s in c.get("/api/submissions").json()}
    assert all(rows(db, t, BENCH["id"]) == [] for t in before_rows)
    assert c.delete(f"/api/admin/submissions/{BENCH['id']}", headers=signed).status_code == 404  # already gone
    assert c.delete("/api/admin/submissions/no-such-proposal", headers=signed).status_code == 404

    back = c.post(f"/api/admin/submissions/{BENCH['id']}/restore", headers=signed)
    assert back.status_code == 200, back.text
    after = {s["id"]: s for s in c.get("/api/submissions").json()}
    assert after == before and back.json() == before[BENCH["id"]]
    assert {t: rows(db, t, BENCH["id"]) for t in before_rows} == before_rows   # every vote with its phase and time
    assert c.get("/api/joints").json() == joints_before
    assert {k: c.get("/api/me", headers=h).json()["phase"] for k, h in (("a", A), ("b", B), ("c", C))} == phases  # no phase moved

    # restoring what is there is a conflict; what was never removed has no copy
    assert c.post(f"/api/admin/submissions/{BENCH['id']}/restore", headers=signed).status_code == 409
    assert c.post(f"/api/admin/submissions/{TREE['id']}/restore", headers=signed).status_code == 409
    assert c.post("/api/admin/submissions/no-such-proposal/restore", headers=signed).status_code == 404
    # redo: removed again, restored again, still whole
    assert c.delete(f"/api/admin/submissions/{BENCH['id']}", headers=signed).status_code == 204
    assert c.post(f"/api/admin/submissions/{BENCH['id']}/restore", headers=signed).status_code == 200
    assert {s["id"]: s for s in c.get("/api/submissions").json()} == before
    assert {t: rows(db, t, BENCH["id"]) for t in before_rows} == before_rows


def test_the_owner_still_removes_their_own_and_that_is_not_restorable(client):
    c, _ = client
    assert c.post("/api/submissions", json=BENCH, headers=A).status_code == 201
    assert c.delete(f"/api/submissions/{BENCH['id']}", headers=A).status_code == 204
    assert c.post(f"/api/admin/submissions/{BENCH['id']}/restore", headers=boss(c)).status_code == 404


def fake_id_token(claims: dict) -> str:
    part = lambda d: base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip("=")  # noqa: E731
    return f"{part({'alg': 'RS256'})}.{part(claims)}.sig"


def real_sign_in(c, api, monkeypatch, headers, claims, connection=None):
    auth = importlib.import_module("sign_in_with_city_edit")
    monkeypatch.setattr(auth, "_post_form", lambda url, data: {"id_token": fake_id_token(claims)})
    ticket = c.post("/api/auth/start", headers=headers).json()["ticket"]
    params = {"ticket": ticket, "returnTo": "https://sphericalharmonics.org/exit12n/"}
    if connection:
        params["connection"] = connection
    r = c.get("/api/auth/login", params=params, follow_redirects=False)
    if r.status_code != 302:
        return r, None
    q = {k: v[0] for k, v in parse_qs(urlsplit(r.headers["location"]).query).items()}
    ok = c.get("/api/auth/callback", params={"state": q["state"], "code": "the-code"}, follow_redirects=False)
    code = parse_qs(urlsplit(ok.headers["location"]).fragment)["signed-in"][0]
    token = c.post("/api/auth/redeem", json={"code": code}, headers=headers).json()["token"]
    return q, {"X-Voter-Id": headers["X-Voter-Id"] + "-after", "Authorization": "Bearer " + token}


def test_sign_in_with_google_goes_straight_to_google_and_keeps_the_verified_email(tmp_path, monkeypatch):
    c, api = start(tmp_path, monkeypatch, auth0=True)
    with c:
        q, signed = real_sign_in(c, api, monkeypatch, BOSS, {"sub": "google-oauth2|7", "name": "The Boss", "email": "Boss@Example.org", "email_verified": True}, "google")
        assert q["connection"] == "google-oauth2"
        me = c.get("/api/me", headers=signed).json()
        assert me["admin"] is True and me["email"] == "boss@example.org"
        # without a connection it is the tenant's own page, as before; an unknown one is refused
        q, _ = real_sign_in(c, api, monkeypatch, A, {"sub": "google-oauth2|8", "name": "A", "email": "a@example.org", "email_verified": True})
        assert "connection" not in q
        refused, _ = real_sign_in(c, api, monkeypatch, B, {"sub": "x"}, "evil")
        assert refused.status_code == 400


def test_a_password_sign_up_claiming_the_admin_address_is_no_admin(tmp_path, monkeypatch):
    c, api = start(tmp_path, monkeypatch, auth0=True)
    with c:
        assert c.post("/api/submissions", json=BENCH, headers=A).status_code == 201
        for n, claims in enumerate(({"sub": "auth0|5", "name": "Mallory", "email": "boss@example.org", "email_verified": True},
                                    {"sub": "google-oauth2|9", "name": "Unverified", "email": "boss@example.org", "email_verified": False})):
            _, signed = real_sign_in(c, api, monkeypatch, {"X-Voter-Id": f"browser-mallory-{n}"}, claims)
            me = c.get("/api/me", headers=signed).json()
            assert me["admin"] is False and me["email"] is None
            assert c.delete(f"/api/admin/submissions/{BENCH['id']}", headers=signed).status_code == 403


def test_an_admin_whose_address_stops_being_verified_stops_being_one(tmp_path, monkeypatch):
    c, api = start(tmp_path, monkeypatch, auth0=True)
    with c:
        _, signed = real_sign_in(c, api, monkeypatch, BOSS, {"sub": "google-oauth2|7", "name": "The Boss", "email": "boss@example.org", "email_verified": True})
        assert c.get("/api/me", headers=signed).json()["admin"] is True
        # the same account signs in again with another address: the email follows the provider, and the old session with it
        _, again = real_sign_in(c, api, monkeypatch, {"X-Voter-Id": "browser-boss-second"}, {"sub": "google-oauth2|7", "name": "The Boss", "email": "moved@example.org", "email_verified": True})
        assert c.get("/api/me", headers=again).json()["email"] == "moved@example.org"
        assert c.get("/api/me", headers=signed).json()["admin"] is False


def removal(store) -> None:
    """What both stores must do: a removal takes the proposal and everything on it, a restore gives the same rows back."""
    from remove_as_admin import NoCopy, StillThere
    sub = {"id": "sub-000001", "kind": "line", "typeId": "add-bike-lane", "widthM": 1.5, "shape": None, "color": "#00a650",
           "coords": [[0, 0, 1], [1, 0, 1.5]], "waypoints": [[0, 0, 1], [1, 0, 1.5]], "createdAt": None, "note": "a lane, with a note"}
    other = {**sub, "id": "sub-000002", "note": None}
    store.add_submission(sub, "author-a", "ip-1", 1000)
    store.add_submission(other, "author-a", "ip-1", 1500)
    store.cast_vote("sub-000001", "dev-b", "ip-2", -1, 2000)
    joint = store.save_joint(["sub-000001", "sub-000002"], 2500)
    store.vote_joint(joint["id"], ["sub-000001", "sub-000002"], "dev-c", 1, 3000)
    before, joints = store.list_submissions(), store.list_joints()
    assert store.votes_cast("author-a") == 2 and store.votes_cast("dev-b") == 1 and store.votes_cast("dev-c") == 2 and store.votes_cast("nobody") == 0
    with pytest.raises(StillThere):
        store.admin_restore("sub-000001", 3500)
    assert store.admin_remove("sub-000001", "the-admin", 4000) is True and store.admin_remove("sub-000001", "the-admin", 4001) is False
    assert [s["id"] for s in store.list_submissions()] == ["sub-000002"] and store.votes_cast("dev-c") == 1
    assert store.admin_restore("sub-000001", 5000) == next(s for s in before if s["id"] == "sub-000001")
    assert store.list_submissions() == before and store.list_joints() == joints
    assert store.user_state("author-a")["placements"] == 2  # the lifetime count never moved
    with pytest.raises(NoCopy):
        store.admin_restore("never-removed", 6000)
    # an owner's own delete after a restore leaves nothing to restore
    assert store.delete_submission("sub-000001", "author-a") is True
    with pytest.raises(NoCopy):
        store.admin_restore("sub-000001", 7000)


def test_sqlite_removes_and_restores(tmp_path):
    from keep_the_votes import SqliteStore
    removal(SqliteStore(tmp_path / "t.sqlite"))


def test_postgres_removes_and_restores():
    """In a schema of its own, dropped afterwards."""
    import os
    import uuid
    dsn = os.environ.get("EXIT12N_TEST_DATABASE_URL")
    if not dsn:
        pytest.skip("EXIT12N_TEST_DATABASE_URL names no Postgres to test against")
    import psycopg
    from keep_the_votes import PostgresStore
    schema = f"exit12n_test_{uuid.uuid4().hex[:8]}"
    with psycopg.connect(dsn, autocommit=True) as con:
        con.execute(f"CREATE SCHEMA {schema}")
    try:
        store = PostgresStore(f"{dsn}{'&' if '?' in dsn else '?'}options=-csearch_path%3D{schema}")
        try:
            removal(store)
            assert store.migrate() == []
        finally:
            store.close()
    finally:
        with psycopg.connect(dsn, autocommit=True) as con:
            con.execute(f"DROP SCHEMA {schema} CASCADE")


def test_a_sign_in_code_only_works_in_the_browser_that_asked_for_it(client):
    """The code comes back in the page's address; whoever else reads it (another page, a log, a shoulder) holds nothing:
    with admin mode a session is worth stealing."""
    c, _ = client
    ticket = c.post("/api/auth/start", headers=BOSS).json()["ticket"]
    answer = c.get("/api/auth/fake", params={"ticket": ticket, "sub": "boss", "name": "The Boss", "email": "boss@example.org", "returnTo": "http://localhost:53191/"}, follow_redirects=False)
    code = parse_qs(urlsplit(answer.headers["location"]).fragment)["signed-in"][0]
    assert c.post("/api/auth/redeem", json={"code": code}, headers=A).status_code == 401      # another browser
    assert c.post("/api/auth/redeem", json={"code": code}).status_code == 401                 # no browser named at all
    mine = c.post("/api/auth/redeem", json={"code": code}, headers=BOSS)                      # a wrong try did not burn it
    assert mine.status_code == 200 and mine.json()["token"]
    assert c.post("/api/auth/redeem", json={"code": code}, headers=BOSS).status_code == 401   # once only


def test_the_stand_in_fills_a_missing_address_for_a_session_that_has_none(client):
    """A stand-in session made without ?fakeEmail (or before the email column) has no address and so is no admin; the page's
    ?fakeEmail names one, and this fills it at once, for this account only."""
    c, _ = client
    h = sign_in(c, BOSS, "google-oauth2|boss", "The Boss")          # signed in with no address
    me = c.get("/api/me", headers=h).json()
    assert me["signedIn"] and me["email"] is None and me["admin"] is False
    assert c.post("/api/auth/fake-email", params={"email": "boss@example.org"}, headers=h).status_code == 200
    me = c.get("/api/me", headers=h).json()
    assert me["email"] == "boss@example.org" and me["admin"] is True


def test_the_stand_in_fills_nothing_for_a_visitor_or_in_a_real_tenant(tmp_path, monkeypatch):
    c, _ = start(tmp_path, monkeypatch)
    with c:
        assert c.post("/api/auth/fake-email", params={"email": "boss@example.org"}, headers=A).status_code == 401   # not signed in
    c, _ = start(tmp_path, monkeypatch, auth0=True)
    with c:
        assert c.post("/api/auth/fake-email", params={"email": "boss@example.org"}, headers=A).status_code == 404   # no stand-in


# ── the production rule (Eric, 11/22 10:13): a verified Google address at an admin domain, or on the list; nothing else ──
SH = "sphericalharmonics.org"
LIST = "eric@sphericalharmonics.org;someone.listed@gmail.com"   # the list's shape; Eric's own addresses never sit in git


def google(sub, email, verified=True, name="Someone"):
    return {"sub": "google-oauth2|" + sub, "name": name, "email": email, "email_verified": verified}


def admin_after(c, api, monkeypatch, voter, claims):
    _, signed = real_sign_in(c, api, monkeypatch, {"X-Voter-Id": voter}, claims, "google")
    me = c.get("/api/me", headers=signed).json()
    return me["admin"], c.get("/api/auth/session", headers=signed).json()["admin"]


def test_verified_sphericalharmonics_google_is_admin(tmp_path, monkeypatch):
    c, api = start(tmp_path, monkeypatch, admins=None, auth0=True, domains=SH)
    with c:
        assert admin_after(c, api, monkeypatch, "browser-sh-colleague", google("101", "colleague@sphericalharmonics.org")) == (True, True)
        assert c.post("/api/submissions", json=BENCH, headers=A).status_code == 201
        _, signed = real_sign_in(c, api, monkeypatch, {"X-Voter-Id": "browser-sh-second"}, google("102", "second@sphericalharmonics.org"), "google")
        assert c.delete(f"/api/admin/submissions/{BENCH['id']}", headers=signed).status_code == 204


def test_mixed_case_sphericalharmonics_is_admin(tmp_path, monkeypatch):
    c, api = start(tmp_path, monkeypatch, admins=None, auth0=True, domains="SphericalHarmonics.ORG")
    with c:
        assert admin_after(c, api, monkeypatch, "browser-sh-case", google("103", "Eric.B@SphericalHarmonics.Org")) == (True, True)


def test_unverified_sphericalharmonics_is_not_admin(tmp_path, monkeypatch):
    c, api = start(tmp_path, monkeypatch, admins=LIST, auth0=True, domains=SH)
    with c:
        for n, verified in enumerate((False, None, "true", 1)):
            claims = google(f"20{n}", "eric@sphericalharmonics.org", verified)
            if verified is None:
                del claims["email_verified"]
            assert admin_after(c, api, monkeypatch, f"browser-unverified-{n}", claims) == (False, False), verified
        # a password sign-up (not Google) whose address the tenant marks verified: still no admin, on the domain or the list
        assert admin_after(c, api, monkeypatch, "browser-password", {"sub": "auth0|5", "name": "Mallory", "email": "eric@sphericalharmonics.org", "email_verified": True}) == (False, False)


def test_name_only_with_a_sphericalharmonics_looking_name_is_not_admin(tmp_path, monkeypatch):
    c, api = start(tmp_path, monkeypatch, admins=LIST, auth0=True, domains=SH)
    with c:
        assert c.put("/api/me", json={"name": "eric@sphericalharmonics.org"}, headers=A).status_code == 200
        for headers in (A, {**A, "X-Email": "eric@sphericalharmonics.org", "X-Admin": "1"}):
            me = c.get("/api/me", headers=headers).json()
            assert me["admin"] is False and me["email"] is None and me["signedIn"] is False
            assert c.get("/api/auth/session", headers=headers).json()["admin"] is False
        assert c.post("/api/submissions", json=BENCH, headers=B).status_code == 201
        assert c.delete(f"/api/admin/submissions/{BENCH['id']}", headers={**A, "X-Email": "eric@sphericalharmonics.org"}).status_code == 403
        # ?fakeEmail= means nothing outside the local stand-in: its routes are not there with a real tenant
        assert c.get("/api/auth/fake", params={"sub": "x", "email": "eric@sphericalharmonics.org"}).status_code == 404
        assert c.post("/api/auth/fake-email", params={"email": "eric@sphericalharmonics.org"}, headers=A).status_code == 404


@pytest.mark.parametrize("email", [
    "eric@sub.sphericalharmonics.org",           # a subdomain
    "eric@sphericalharmonics.org.evil.com",      # the domain as a prefix of another
    "eric@evilsphericalharmonics.org",           # the domain as a suffix of another
    "eric@sphericalharmonics.org.",              # a trailing dot
    "eric@sph\u0435ricalharmonics.org",          # a Cyrillic e
    "eric@sphericalharmonics.org@gmail.com",     # two at signs
    "eric%sphericalharmonics.org@gmail.com",     # the domain inside the local part
    "\"eric@sphericalharmonics.org\"@gmail.com",  # a quoted local part
    "Eric <eric@sphericalharmonics.org>",        # a display name
    "eric@spherical harmonics.org",              # a space
    "eric@sphericalharmonics.org\n",              # a line break
])
def test_look_alike_domains_are_not_admin(tmp_path, monkeypatch, email):
    c, api = start(tmp_path, monkeypatch, admins=None, auth0=True, domains=SH)
    with c:
        assert admin_after(c, api, monkeypatch, "browser-look-alike", google("301", email)) == (False, False)


def test_the_gmail_on_the_list_is_admin(tmp_path, monkeypatch):
    c, api = start(tmp_path, monkeypatch, admins=LIST, auth0=True, domains=SH)
    with c:
        assert admin_after(c, api, monkeypatch, "browser-listed-gmail", google("401", "Someone.Listed@gmail.com")) == (True, True)
        assert admin_after(c, api, monkeypatch, "browser-other-gmail", google("402", "someone.else@gmail.com")) == (False, False)
        assert admin_after(c, api, monkeypatch, "browser-listed-unverified", google("403", "someone.listed@gmail.com", False)) == (False, False)


def test_with_the_list_empty_and_the_domain_unset_nobody_is_admin(tmp_path, monkeypatch):
    c, api = start(tmp_path, monkeypatch, admins=None, auth0=True, domains=None)
    with c:
        assert admin_after(c, api, monkeypatch, "browser-nobody-1", google("501", "eric@sphericalharmonics.org")) == (False, False)
        assert admin_after(c, api, monkeypatch, "browser-nobody-2", google("502", "someone.listed@gmail.com")) == (False, False)


def test_a_stored_email_that_was_never_verified_is_not_admin(tmp_path, monkeypatch):
    """The kept address is written only from a verified Google sign-in; a row that holds a matching one some other way
    (a password account, an old row, a hand edit) is still no admin: is_admin asks for the Google subject too."""
    c, api = start(tmp_path, monkeypatch, admins=LIST, auth0=True, domains=SH)
    with c:
        _, signed = real_sign_in(c, api, monkeypatch, {"X-Voter-Id": "browser-password-2"}, {"sub": "auth0|6", "name": "P", "email": "eric@sphericalharmonics.org", "email_verified": True})
        me = c.get("/api/me", headers=signed).json()
        assert me["admin"] is False and me["email"] is None   # the callback kept no address
        db = sqlite3.connect(tmp_path / "test.sqlite")
        db.execute("UPDATE users SET email='eric@sphericalharmonics.org' WHERE subject='auth0|6'")
        db.commit(); db.close()
        assert c.get("/api/me", headers=signed).json()["admin"] is False
        assert c.get("/api/auth/session", headers=signed).json()["admin"] is False


def test_the_rule_in_one_place(monkeypatch):
    auth = importlib.import_module("sign_in_with_city_edit")
    monkeypatch.delenv("EXIT12N_FAKE_AUTH", raising=False)
    monkeypatch.delenv("EXIT12N_ADMIN_EMAILS", raising=False)
    monkeypatch.setenv("EXIT12N_ADMIN_DOMAINS", " SphericalHarmonics.org ; @Example.ORG, *.evil.org bad_domain  ")
    assert auth.admin_domains() == {"sphericalharmonics.org", "example.org"}   # a wildcard or a malformed entry counts for nothing
    who = lambda email, subject="google-oauth2|1", kind="account": {"kind": kind, "email": email, "subject": subject}
    assert auth.is_admin(who("eric@sphericalharmonics.org")) is True
    assert auth.is_admin(who("eric@sub.sphericalharmonics.org")) is False
    assert auth.is_admin(who("eric@x.evil.org")) is False
    assert auth.is_admin(who("eric@sphericalharmonics.org", subject="auth0|1")) is False   # not a Google sign-in
    assert auth.is_admin(who("eric@sphericalharmonics.org", subject=None)) is False
    assert auth.is_admin(who("eric@sphericalharmonics.org", kind="anon")) is False
    assert auth.is_admin(who("@sphericalharmonics.org")) is False
    assert auth.is_admin(who("a@b@sphericalharmonics.org")) is False
    monkeypatch.setenv("EXIT12N_ADMIN_DOMAINS", "")
    assert auth.is_admin(who("eric@sphericalharmonics.org")) is False
