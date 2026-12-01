"""Local account flow: no Auth0 network and no live database."""
import importlib
import sys
from urllib.parse import parse_qs, urlsplit

import pytest

A = {"X-Voter-Id": "browser-anonymous-a"}
B = {"X-Voter-Id": "browser-anonymous-b"}
SUB = {"id": "proposal-0001", "kind": "point", "typeId": "add-bench", "widthM": 2, "color": "#777777", "coords": [[0, 0, 0]]}


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("EXIT12N_DB_PATH", str(tmp_path / "test.sqlite"))
    monkeypatch.setenv("EXIT12N_FAKE_AUTH", "1")
    monkeypatch.setenv("EXIT12N_SESSION_SECRET", "local-test-secret")
    monkeypatch.delenv("K_SERVICE", raising=False)
    monkeypatch.delenv("EXIT12N_DATABASE_URL", raising=False)
    for key in ["AUTH0_DOMAIN", "AUTH0_CLIENT_ID", "AUTH0_CLIENT_SECRET", "AUTH0_REDIRECT_URI"]:
        monkeypatch.delenv(key, raising=False)
    for mod in ["serve_the_votes", "know_the_people", "sign_in_with_city_edit"]:
        sys.modules.pop(mod, None)
    api = importlib.import_module("serve_the_votes")
    from fastapi.testclient import TestClient
    with TestClient(api.app) as c:
        yield c, api


def sign_in(c, headers, subject="subject-1", name="Account name"):
    ticket = c.post("/api/auth/start", headers=headers)
    assert ticket.status_code == 200, ticket.text
    answer = c.get("/api/auth/fake", params={"ticket": ticket.json()["ticket"], "sub": subject, "name": name, "returnTo": "http://localhost:53191/?kept=1"}, follow_redirects=False)
    assert answer.status_code == 302, answer.text
    q = parse_qs(urlsplit(answer.headers["location"]).fragment)
    assert "signed-in" in q
    redeem = c.post("/api/auth/redeem", json={"code": q["signed-in"][0]}, headers=headers)
    assert redeem.status_code == 200, redeem.text
    return redeem.json(), q["signed-in"][0]


def test_new_subject_promotes_without_rewriting_rows_and_revokes_on_logout(client):
    c, api = client
    placed = c.post("/api/submissions", json=SUB, headers=A).json()
    before = c.get("/api/me", headers=A).json()
    account, code = sign_in(c, A)
    assert account["rotateDevice"] is True and account["userId"] == placed["authorId"] == before["userId"]
    token = account["token"]
    signed = {**B, "Authorization": "Bearer " + token}
    assert c.get("/api/me", headers=signed).json() == {**before, "signedIn": True, "name": "Account name"}
    assert c.get("/api/submissions").json()[0]["authorId"] == placed["authorId"]
    assert c.get("/api/me", headers=A).json() == {"detail": "signed in elsewhere: sign in again"}
    assert c.get("/api/me", headers=A).status_code == 401
    assert c.put("/api/submissions/" + SUB["id"], json=SUB, headers=A).status_code == 401
    assert c.post("/api/auth/redeem", json={"code": code}, headers=B).status_code == 401
    assert c.post("/api/auth/logout", headers=signed).status_code == 200
    assert c.get("/api/me", headers=signed).json() == {"detail": "session ended"}
    with api.app.state.store._tx() as cur:
        assert token not in str(api.app.state.store._all(cur, "SELECT * FROM sessions"))
        assert code not in str(api.app.state.store._all(cur, "SELECT * FROM sign_in_codes"))


def test_existing_account_preserves_anonymous_rows_and_account_name(client):
    c, api = client
    first, _ = sign_in(c, A, name="First account name")
    anon = c.post("/api/submissions", json=SUB, headers=B).json()
    anon_me = c.get("/api/me", headers=B).json()
    existing, _ = sign_in(c, B, name="Provider changed name")
    assert existing["rotateDevice"] is False and existing["userId"] == first["userId"]
    assert existing["name"] == "First account name"
    assert c.get("/api/me", headers=B).json() == anon_me
    signed = {**B, "Authorization": "Bearer " + existing["token"]}
    assert c.get("/api/me", headers=signed).json()["authorId"] != anon["authorId"]
    assert c.delete("/api/submissions/" + SUB["id"], headers=signed).status_code == 403
    assert c.post("/api/auth/logout", headers=signed).status_code == 200
    assert c.get("/api/me", headers=B).json() == anon_me


def test_callback_only_issues_a_pending_code_until_the_right_browser_redeems(client):
    """A transplanted ticket must not attach its sign-in identity to another browser's row."""
    c, api = client
    ticket = c.post("/api/auth/start", headers=A).json()["ticket"]
    callback = c.get("/api/auth/fake", params={"ticket": ticket, "sub": "attacker-subject", "name": "Attacker name", "email": "attacker@example.org"}, follow_redirects=False)
    code = parse_qs(urlsplit(callback.headers["location"]).fragment)["signed-in"][0]
    device = api.hash_id(A["X-Voter-Id"])
    with api.app.state.store._tx() as cur:
        user = api.app.state.store._one(cur, "SELECT * FROM users WHERE id=?", (device,))
        assert user["kind"] == "anon" and user["subject"] is None and user["email"] is None
        assert api.app.state.store._one(cur, "SELECT * FROM people WHERE device_id=?", (device,)) is None
    assert c.post("/api/auth/redeem", json={"code": code}, headers=B).status_code == 401
    with api.app.state.store._tx() as cur:
        user = api.app.state.store._one(cur, "SELECT * FROM users WHERE id=?", (device,))
        assert user["kind"] == "anon" and user["subject"] is None and user["email"] is None
    assert c.post("/api/auth/redeem", json={"code": code}, headers=A).status_code == 200


def test_codes_expire_and_sessions_end_after_90_days(client):
    c, api = client
    signed, _ = sign_in(c, A)
    headers = {**B, "Authorization": "Bearer " + signed["token"]}
    with api.app.state.store._tx(write=True) as cur:
        cur.execute("UPDATE sessions SET created_at=0")
    assert c.get("/api/me", headers=headers).status_code == 401
    assert c.get("/api/me", headers={**B, "Authorization": "Bearer unknown"}).json() == {"detail": "session ended"}
    assert c.post("/api/auth/redeem", json={"code": "unknown"}, headers=B).status_code == 401
    ticket = c.post("/api/auth/start", headers=B).json()["ticket"]
    response = c.get("/api/auth/fake", params={"ticket": ticket, "sub": "other", "name": "Name"}, follow_redirects=False)
    code = parse_qs(urlsplit(response.headers["location"]).fragment)["signed-in"][0]
    with api.app.state.store._tx(write=True) as cur:
        cur.execute("UPDATE sign_in_codes SET expires_at=0")
    assert c.post("/api/auth/redeem", json={"code": code}, headers=B).status_code == 401


@pytest.mark.parametrize("cloud", ["cloud-run-name", ""])
def test_fake_auth_is_refused_whenever_k_service_is_set(client, monkeypatch, cloud):
    c, _ = client
    ticket = c.post("/api/auth/start", headers=A).json()["ticket"]
    monkeypatch.setenv("K_SERVICE", cloud)
    assert c.get("/api/auth/fake", params={"ticket": ticket, "sub": "attacker"}, follow_redirects=False).status_code == 404
    assert c.get("/api/health").json()["accounts"] == "off"


def test_fake_auth_requires_explicit_flag_and_authorization_is_cors_allowed(client, monkeypatch):
    c, _ = client
    assert c.get("/api/health").json()["accounts"] == "fake"
    assert c.get("/api/auth/session", headers=A).json() == {"enabled": True, "signedIn": False, "name": None, "fake": True, "admin": False}
    monkeypatch.setenv("EXIT12N_FAKE_AUTH", "0")
    assert c.get("/api/auth/fake?sub=attacker", follow_redirects=False).status_code == 404
    r = c.options("/api/me", headers={"Origin": "http://localhost:53191", "Access-Control-Request-Method": "GET", "Access-Control-Request-Headers": "Authorization,X-Voter-Id"})
    assert r.status_code == 200 and "authorization" in r.headers["access-control-allow-headers"].lower()


def test_deploy_refuses_fake_auth_before_any_cloud_command(tmp_path):
    import os
    import subprocess
    from pathlib import Path
    marker = tmp_path / "cloud-command"
    fake = tmp_path / "gcloud"
    fake.write_text('#!/bin/sh\ntouch "' + str(marker) + '"\nexit 99\n')
    fake.chmod(0o755)
    env = {**os.environ, "EXIT12N_FAKE_AUTH": "1", "PATH": str(tmp_path) + os.pathsep + os.environ["PATH"]}
    script = Path(__file__).resolve().parents[1] / "70-deploy-the-prototype/20-deploy-the-api.sh"
    answer = subprocess.run(["bash", str(script), "--env", "staging", "--provision-only"], env=env, capture_output=True, text=True)
    assert answer.returncode == 2 and "local-only" in answer.stderr
    assert not marker.exists()


def test_auth0_logout_return_to_is_origin_and_path_only(monkeypatch):
    """Auth0 compares returnTo with its Allowed Logout URLs (https://exit12n.org/, https://sphericalharmonics.org/exit12n/):
    the page's query and fragment would make it refuse, so only the origin and path go (Eric, 11/22)."""
    from urllib.parse import parse_qs, urlsplit
    sys.modules.pop("sign_in_with_city_edit", None)
    auth = importlib.import_module("sign_in_with_city_edit")
    monkeypatch.setenv("AUTH0_DOMAIN", "tenant.example.auth0.com")
    monkeypatch.setenv("AUTH0_CLIENT_ID", "client-123")
    monkeypatch.delenv("AUTH0_LOGOUT_RETURN_URL", raising=False)
    assert auth.logout_url("https://exit12n.org/?p=abc") is None   # unset: signing out here signs nobody out of Google
    monkeypatch.setenv("AUTH0_LOGOUT_RETURN_URL", "https://exit12n.org/")
    sent = lambda page: parse_qs(urlsplit(auth.logout_url(page)).query)
    assert sent("https://exit12n.org/?p=abc&tip=0#signed-in=x") == {"client_id": ["client-123"], "returnTo": ["https://exit12n.org/"]}
    assert sent("https://sphericalharmonics.org/exit12n/?name=Maya")["returnTo"] == ["https://sphericalharmonics.org/exit12n/"]
    assert sent("https://EXIT12N.org/")["returnTo"] == ["https://exit12n.org/"]
    # no absolute page to go back to (safe_return_to's "/"): the configured address, itself cut to origin and path
    assert sent("/")["returnTo"] == ["https://exit12n.org/"]
    assert sent("")["returnTo"] == ["https://exit12n.org/"]
    monkeypatch.setenv("AUTH0_LOGOUT_RETURN_URL", "https://exit12n.org/?from=config")
    assert sent("/")["returnTo"] == ["https://exit12n.org/"]


def test_domain_membership_never_grants_admin_without_an_explicit_address(monkeypatch):
    import sign_in_with_city_edit as auth
    monkeypatch.setenv('EXIT12N_ADMIN_EMAILS','listed@example.org')
    monkeypatch.setenv('EXIT12N_ADMIN_DOMAINS','example.org')
    domain_only={'id':'domain-only','kind':'account','subject':'google-oauth2|security-domain','email':'unlisted@example.org'}
    assert auth.is_admin(domain_only) is False
    assert auth.is_admin({**domain_only,'email':'listed@example.org'}) is True


def test_explicit_admin_sessions_expire_in_eight_hours_and_ordinary_sessions_remain(monkeypatch, tmp_path):
    import sign_in_with_city_edit as auth
    from keep_the_votes import SqliteStore
    monkeypatch.setenv('EXIT12N_ADMIN_EMAILS','listed@example.org')
    store=SqliteStore(tmp_path/'admin-age.sqlite')
    created=1_000_000
    for user,email in [('listed-admin','listed@example.org'),('ordinary-user','visitor@example.org')]:
        with store._tx(write=True) as cur:
            store._user(cur, user, created)
            cur.execute(store._q("UPDATE users SET kind='account',subject=?,email=? WHERE id=?"),('google-oauth2|'+user,email,user))
            cur.execute(store._q('INSERT INTO sessions(token_hash,user_id,created_at,last_seen) VALUES (?,?,?,?)'),(auth.secret_hash(user+'-token'),user,created,created))
    assert auth.session_user(store,'listed-admin-token',created+8*3600*1000-1) is not None
    assert auth.session_user(store,'listed-admin-token',created+8*3600*1000) is None
    assert auth.session_user(store,'ordinary-user-token',created+8*3600*1000) is not None
