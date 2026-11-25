import base64
import importlib
import json
import sys
from urllib.parse import parse_qs, urlsplit

import pytest

AUTH_ENV = ("AUTH0_DOMAIN", "AUTH0_CLIENT_ID", "AUTH0_CLIENT_SECRET", "AUTH0_REDIRECT_URI", "AUTH0_LOGOUT_RETURN_URL", "EXIT12N_SESSION_SECRET")
A = {"X-Voter-Id": "voter-aaaaaaaa"}
B = {"X-Voter-Id": "voter-bbbbbbbb"}


def make_client(tmp_path, monkeypatch, auth0: bool = False):
    """The votes app with this router mounted as 50-serve-the-votes.py mounts it."""
    monkeypatch.setenv("EXIT12N_DB_PATH", str(tmp_path / "t.sqlite"))
    for name in AUTH_ENV:
        monkeypatch.delenv(name, raising=False)
    if auth0:
        monkeypatch.setenv("AUTH0_DOMAIN", "tenant.example.auth0.com")
        monkeypatch.setenv("AUTH0_CLIENT_ID", "client-123")
        monkeypatch.setenv("AUTH0_CLIENT_SECRET", "shh")
        monkeypatch.setenv("AUTH0_REDIRECT_URI", "http://localhost:5173/api/auth/callback")
    monkeypatch.setenv("EXIT12N_ALLOWED_ORIGINS", "https://sphericalharmonics.org")
    for mod in ("serve_the_votes", "know_the_people", "sign_in_with_city_edit"):
        sys.modules.pop(mod, None)
    api = importlib.import_module("serve_the_votes")
    people = importlib.import_module("know_the_people")
    if not any(getattr(r, "path", "") == "/api/people" for r in api.app.routes):
        api.app.include_router(people.router)
    from fastapi.testclient import TestClient
    return TestClient(api.app), api, people


def test_clean_name_trims_strips_and_cuts():
    people = importlib.import_module("know_the_people")
    assert people.clean_name("  Maya \n\t Lopez  ") == "Maya Lopez"
    assert people.clean_name("a‮b​c\x00d") == "a b c d"  # bidi override, zero width, NUL
    assert people.clean_name("<b>Bo</b>") == "<b>Bo</b>"  # kept as text, escaped where shown
    assert len(people.clean_name("x" * 100)) == 32
    assert people.clean_name("​ \x07") == ""


def test_names_are_kept_per_device_and_listed_by_both_hashes(tmp_path, monkeypatch):
    c, api, _ = make_client(tmp_path, monkeypatch)
    assert c.put("/api/me", json={"name": "Maya"}).status_code == 400  # no identity
    assert c.put("/api/me", json={"name": " ​ "}, headers=A).status_code == 422
    r = c.put("/api/me", json={"name": "  Maya  Lopez "}, headers=A)
    assert r.status_code == 200 and r.json() == {"name": "Maya Lopez", "signedIn": False}
    c.put("/api/me", json={"name": "Amber Capybara"}, headers=B)
    c.put("/api/me", json={"name": "Maya L."}, headers=A)  # renamed, still one row
    names = c.get("/api/people").json()["names"]
    assert names[api.hash_id("voter-aaaaaaaa")] == "Maya L." and names[api.hash_id("voter-bbbbbbbb")] == "Amber Capybara"
    assert "voter-aaaaaaaa" not in json.dumps(names)


def test_ip_counting_names_the_counting_hash(tmp_path, monkeypatch):
    monkeypatch.setenv("VOTE_COUNT_IDENTITY", "ip")
    c, _, _ = make_client(tmp_path, monkeypatch)
    c.put("/api/me", json={"name": "Maya"}, headers=A)
    me = c.get("/api/me", headers=A).json()
    names = c.get("/api/people").json()["names"]
    assert names[me["countingId"]] == "Maya" and names[me["authorId"]] == "Maya"


def test_sign_in_is_off_until_configured(tmp_path, monkeypatch):
    c, _, _ = make_client(tmp_path, monkeypatch)
    assert c.get("/api/auth/session", headers=A).json() == {"enabled": False, "signedIn": False, "name": None, "fake": False, "admin": False}
    assert c.post("/api/auth/start", headers=A).status_code == 404
    assert c.get("/api/auth/login", follow_redirects=False).status_code == 404
    assert c.get("/api/auth/callback", follow_redirects=False).status_code == 404


def fake_id_token(claims: dict) -> str:
    part = lambda d: base64.urlsafe_b64encode(json.dumps(d).encode()).decode().rstrip("=")  # noqa: E731
    return f"{part({'alg': 'RS256'})}.{part(claims)}.sig"


def test_sign_in_round_trip_with_the_tenant_mocked(tmp_path, monkeypatch):
    c, api, people = make_client(tmp_path, monkeypatch, auth0=True)
    auth = people.auth
    sent: list[dict] = []

    def fake_post(url: str, data: dict) -> dict:
        sent.append({"url": url, **data})
        return {"id_token": fake_id_token({"sub": "google-oauth2|42", "name": "Maya Lopez", "email": "maya@example.org"})}
    monkeypatch.setattr(auth, "_post_form", fake_post)

    assert c.get("/api/auth/session", headers=A).json() == {"enabled": True, "signedIn": False, "name": None, "fake": False, "admin": False}
    c.put("/api/me", json={"name": "Amber Capybara"}, headers=A)
    ticket = c.post("/api/auth/start", headers=A).json()["ticket"]
    assert c.get("/api/auth/login", params={"ticket": "forged.value"}, follow_redirects=False).status_code == 400
    # login: to the tenant with PKCE and a state; the state, verifier, way home and device in a signed cookie
    r = c.get("/api/auth/login", params={"ticket": ticket, "returnTo": "https://sphericalharmonics.org/exit12n/?x=1"}, follow_redirects=False)
    assert r.status_code == 302
    to = urlsplit(r.headers["location"])
    q = {k: v[0] for k, v in parse_qs(to.query).items()}
    assert to.netloc == "tenant.example.auth0.com" and to.path == "/authorize"
    assert q["client_id"] == "client-123" and q["redirect_uri"] == "http://localhost:5173/api/auth/callback"
    assert q["scope"] == "openid profile email" and q["code_challenge_method"] == "S256" and "audience" not in q
    assert "HttpOnly" in r.headers["set-cookie"] and "samesite=lax" in r.headers["set-cookie"].lower()
    # a callback whose state does not match is a failed sign-in, and nothing is tied
    bad = c.get("/api/auth/callback", params={"state": "other", "code": "abc"}, follow_redirects=False)
    assert bad.headers["location"] == "https://sphericalharmonics.org/exit12n/?x=1#sign-in-failed" and not sent
    # a cookie is needed: sent again (the failed callback deleted it), then the real one
    r = c.get("/api/auth/login", params={"ticket": ticket, "returnTo": "https://sphericalharmonics.org/exit12n/?x=1"}, follow_redirects=False)
    state = parse_qs(urlsplit(r.headers["location"]).query)["state"][0]
    ok = c.get("/api/auth/callback", params={"state": state, "code": "the-code"}, follow_redirects=False)
    assert ok.headers["location"].startswith("https://sphericalharmonics.org/exit12n/?x=1#signed-in=")
    code = parse_qs(urlsplit(ok.headers["location"]).fragment)["signed-in"][0]
    assert c.post("/api/auth/redeem", json={"code": code}, headers=B).status_code == 401  # only the browser that asked
    redeemed = c.post("/api/auth/redeem", json={"code": code}, headers=A).json()
    assert redeemed["rotateDevice"] is True
    signed_headers = {**B, "Authorization": "Bearer " + redeemed["token"]}
    assert c.get("/api/me", headers=A).status_code == 401
    assert sent[0]["url"] == "https://tenant.example.auth0.com/oauth/token" and sent[0]["code"] == "the-code"
    assert sent[0]["client_secret"] == "shh" and len(sent[0]["code_verifier"]) >= 43
    assert c.get("/api/auth/session", headers=signed_headers).json() == {"enabled": True, "signedIn": True, "name": "Maya Lopez", "fake": False, "admin": False}
    assert c.get("/api/people").json()["names"][api.hash_id("voter-aaaaaaaa")] == "Maya Lopez"
    assert people.subject_of(api.app.state.store, api.hash_id("voter-aaaaaaaa")) == "google-oauth2|42"
    assert c.get("/api/auth/session", headers=B).json()["signedIn"] is False  # another browser is not signed in
    # renaming keeps the account; signing out unties it (no federated logout unless its URL is set)
    assert c.put("/api/me", json={"name": "Maya"}, headers=signed_headers).json() == {"name": "Maya", "signedIn": True}
    assert c.post("/api/auth/logout", headers=signed_headers).json() == {"logoutUrl": None}
    assert c.get("/api/auth/session", headers=signed_headers).status_code == 401
    assert c.get("/api/auth/session", headers=B).json()["signedIn"] is False


def test_return_to_never_leaves_the_allowed_origins():
    auth = importlib.import_module("sign_in_with_city_edit")
    allowed = ["https://sphericalharmonics.org"]
    assert auth.safe_return_to("/exit12n/?a=1", allowed) == "/exit12n/?a=1"
    assert auth.safe_return_to("https://sphericalharmonics.org/exit12n/", allowed) == "https://sphericalharmonics.org/exit12n/"
    assert auth.safe_return_to("http://localhost:5173/", allowed) == "http://localhost:5173/"
    for bad in ("//evil.example/", "https://evil.example/", "https://sphericalharmonics.org.evil.example/", "javascript:alert(1)",
                "https://user@evil.example/", "/\\evil.example", None, ""):
        assert auth.safe_return_to(bad, allowed) == "/"


@pytest.mark.parametrize("age, ok", [(0, True), (601, False)])
def test_signed_values_expire_and_bind_their_purpose(monkeypatch, age, ok):
    monkeypatch.setenv("EXIT12N_SESSION_SECRET", "k")
    auth = importlib.import_module("sign_in_with_city_edit")
    value = auth.sign({"dev": "d"}, "ticket")
    now = auth.time.time()
    monkeypatch.setattr(auth.time, "time", lambda: now + age)
    assert (auth.read_signed(value, "ticket", 600) is not None) == ok
    assert auth.read_signed(value, "tx", 600) is None
    assert auth.read_signed(value[:-2] + "xx", "ticket", 600) is None


def test_what_brings_you_is_kept_per_person_and_listed_by_both_hashes(tmp_path, monkeypatch):
    """The first visit's answer (Eric's answer 54): groups kept under the same ids as names and votes; a skip is filed as
    no group (Didn't say); unknown ids are dropped; asking again replaces the answer."""
    c, api, _ = make_client(tmp_path, monkeypatch)
    assert c.put("/api/me/groups", json={"groups": ["walk"]}).status_code == 400  # no identity
    assert c.get("/api/me/groups", headers=A).json() == {"groups": None}  # never answered
    r = c.put("/api/me/groups", json={"groups": ["sit", "walk", "sit", "nope"]}, headers=A)
    assert r.status_code == 200 and r.json() == {"groups": ["walk", "sit"]}
    assert c.put("/api/me/groups", json={"groups": []}, headers=B).json() == {"groups": []}
    c.put("/api/me/groups", json={"groups": ["bike"]}, headers=A)  # changed later, still one row
    assert c.get("/api/me/groups", headers=A).json() == {"groups": ["bike"]}
    groups = c.get("/api/groups").json()["groups"]
    assert groups[api.hash_id("voter-aaaaaaaa")] == ["bike"] and groups[api.hash_id("voter-bbbbbbbb")] == []
    assert "voter-aaaaaaaa" not in json.dumps(groups)
    assert c.put("/api/me/groups", json={"groups": ["x"] * 40}, headers=A).status_code == 422  # more than there are groups


def test_what_brings_you_counts_under_the_vote_ids(tmp_path, monkeypatch):
    """The ids /api/groups lists are the ones a submission's authorId and a vote's voterId carry."""
    c, api, _ = make_client(tmp_path, monkeypatch)
    c.put("/api/me/groups", json={"groups": ["play"]}, headers=A)
    sub = {"id": "sub-000009", "kind": "point", "typeId": "add-tree", "widthM": 1.5, "shape": "circle", "color": "#6f9b2c", "coords": [[1, 2, 3.5]]}
    made = c.post("/api/submissions", json=sub, headers=A)
    assert made.status_code in (200, 201), made.text
    groups = c.get("/api/groups").json()["groups"]
    assert groups[made.json()["authorId"]] == ["play"]
