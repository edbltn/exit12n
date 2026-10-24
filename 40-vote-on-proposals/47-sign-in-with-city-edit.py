"""Sign in with City Edit: the optional Auth0 login, off until it is configured.

Borrowed as a pattern from City Edit's server/accounts.py (see BORROWED.md): a Regular Web Application,
the authorization-code exchange run on the server with PKCE, a signed state cookie for the ten minutes
between "go to Auth0" and "come back", the callback at `/api/auth/callback`, `openid profile email` and no
custom audience. Nothing here is required: `is_configured()` is false until AUTH0_DOMAIN, AUTH0_CLIENT_ID,
AUTH0_REDIRECT_URI and a signing key (EXIT12N_SESSION_SECRET, else AUTH0_CLIENT_SECRET) exist, and every
route in 48-know-the-people.py checks it, so an unconfigured deployment offers no sign-in at all.

Two changes from City Edit, both because exit12n's page and API live on different sites
(sphericalharmonics.org and Cloud Run's run.app): there is no session cookie, since a cookie on the API's
host would be a third-party cookie the page cannot rely on; instead the browser that starts the login is
named in the state cookie (through a short-lived ticket the page asks for with its voter id), and the
callback ties that browser's row in `people` to the Auth0 subject. And the signing is the standard
library's HMAC rather than itsdangerous, and the token exchange urllib rather than requests, so the API
image needs no new wheel.

The id_token is read without checking its signature, as City Edit does and for City Edit's reason: it was
fetched by this process, over TLS, straight from the tenant's token endpoint with our own client id and
redirect URI (OpenID Connect Core 3.1.3.7). Never call `_claims_from_id_token` on a token a browser sent.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
import urllib.request
from urllib.parse import urlencode, urlsplit

ENV_DOMAIN = "AUTH0_DOMAIN"
ENV_CLIENT_ID = "AUTH0_CLIENT_ID"
ENV_CLIENT_SECRET = "AUTH0_CLIENT_SECRET"
ENV_REDIRECT_URI = "AUTH0_REDIRECT_URI"
ENV_LOGOUT_RETURN = "AUTH0_LOGOUT_RETURN_URL"
ENV_SESSION_SECRET = "EXIT12N_SESSION_SECRET"

TX_COOKIE = "exit12n_auth_tx"
TX_MAX_AGE = 600
TICKET_MAX_AGE = 600
SCOPE = "openid profile email"
HTTP_TIMEOUT = 10


def _env(name: str) -> str:
    return (os.environ.get(name) or "").strip()


def domain() -> str:
    return _env(ENV_DOMAIN)


def client_id() -> str:
    return _env(ENV_CLIENT_ID)


def redirect_uri() -> str:
    return _env(ENV_REDIRECT_URI)


def _signing_secret() -> str:
    return _env(ENV_SESSION_SECRET) or _env(ENV_CLIENT_SECRET)


def is_configured() -> bool:
    """All or nothing: a half-configured tenant is a button that ends on an Auth0 error page."""
    return bool(domain() and client_id() and redirect_uri() and _signing_secret())


# ── PKCE and state (RFC 7636) ───────────────────────────────────────────────
def _b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _unb64url(text: str) -> bytes:
    return base64.urlsafe_b64decode((text + "=" * (-len(text) % 4)).encode("ascii"))


def new_verifier() -> str:
    return _b64url(secrets.token_bytes(32))


def challenge_for(verifier: str) -> str:
    return _b64url(hashlib.sha256(verifier.encode("ascii")).digest())


def new_state() -> str:
    return _b64url(secrets.token_bytes(16))


# ── signed, timed values (the ticket and the state cookie) ─────────────────
def _key(purpose: str) -> bytes:
    return hashlib.sha256(f"exit12n:{purpose}:{_signing_secret()}".encode()).digest()


def sign(payload: dict, purpose: str) -> str:
    """`payload` with the time it was signed, as base64url JSON and its HMAC, bound to one purpose."""
    body = _b64url(json.dumps({**payload, "iat": int(time.time())}, separators=(",", ":")).encode())
    mac = _b64url(hmac.new(_key(purpose), body.encode("ascii"), hashlib.sha256).digest())
    return f"{body}.{mac}"


def read_signed(raw: str | None, purpose: str, max_age: int) -> dict | None:
    """The payload of a value `sign` made for this purpose within `max_age` seconds, else None."""
    if not raw or not _signing_secret() or raw.count(".") != 1:
        return None
    body, mac = raw.split(".")
    want = _b64url(hmac.new(_key(purpose), body.encode("ascii"), hashlib.sha256).digest())
    if not hmac.compare_digest(mac, want):
        return None
    try:
        data = json.loads(_unb64url(body))
    except ValueError:
        return None
    if not isinstance(data, dict) or not isinstance(data.get("iat"), int) or time.time() - data["iat"] > max_age:
        return None
    return data


# ── where a login goes and where it comes back to ──────────────────────────
def authorize_url(state: str, verifier: str) -> str:
    params = {
        "response_type": "code", "client_id": client_id(), "redirect_uri": redirect_uri(), "scope": SCOPE,
        "state": state, "code_challenge": challenge_for(verifier), "code_challenge_method": "S256",
    }
    return f"https://{domain()}/authorize?{urlencode(params)}"


def logout_url(return_to: str) -> str | None:
    """Auth0's federated logout, only when AUTH0_LOGOUT_RETURN_URL is set (City Edit leaves it off: signing out
    of exit12n should not sign anyone out of their Google account)."""
    configured = _env(ENV_LOGOUT_RETURN)
    if not configured:
        return None
    return f"https://{domain()}/v2/logout?{urlencode({'client_id': client_id(), 'returnTo': return_to or configured})}"


def safe_return_to(raw: str | None, allowed_origins: list[str]) -> str:
    """Where to send the browser after the round trip: a relative path, or an absolute URL on an allowed origin
    (the page's, from EXIT12N_ALLOWED_ORIGINS, or any localhost port); anything else is "/" (no open redirect)."""
    if not raw:
        return "/"
    candidate = raw.strip()
    if candidate.startswith("/") and not candidate.startswith("//") and "\\" not in candidate:
        return candidate
    parts = urlsplit(candidate)
    if parts.scheme not in ("http", "https") or not parts.netloc or "@" in parts.netloc:
        return "/"
    origin = f"{parts.scheme}://{parts.netloc}".lower()
    if parts.hostname in ("localhost", "127.0.0.1") or origin in {o.rstrip("/").lower() for o in allowed_origins}:
        return candidate
    return "/"


# ── the token exchange ─────────────────────────────────────────────────────
def _claims_from_id_token(id_token: str) -> dict:
    parts = id_token.split(".")
    if len(parts) != 3:
        raise ValueError("id_token is not a JWT")
    return json.loads(_unb64url(parts[1]))


def _post_form(url: str, data: dict) -> dict:
    req = urllib.request.Request(url, data=urlencode(data).encode(), headers={"Content-Type": "application/x-www-form-urlencoded"}, method="POST")
    with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT) as r:  # noqa: S310 - https to the configured tenant only
        return json.loads(r.read())


def exchange_code(code: str, verifier: str) -> dict:
    """Trade the authorization code for the person's id_token claims (`sub` at least). Raises on anything else."""
    data = {"grant_type": "authorization_code", "client_id": client_id(), "code": code, "code_verifier": verifier, "redirect_uri": redirect_uri()}
    secret = _env(ENV_CLIENT_SECRET)
    if secret:
        data["client_secret"] = secret
    body = _post_form(f"https://{domain()}/oauth/token", data)
    id_token = body.get("id_token")
    if not id_token:
        raise ValueError("token response carried no id_token")
    claims = _claims_from_id_token(id_token)
    if not claims.get("sub"):
        raise ValueError("id_token carried no sub")
    return claims


def display_name(claims: dict) -> str:
    """What to call a signed-in person: their name, else nickname, else the part of the email before the @."""
    for key in ("name", "nickname", "given_name"):
        value = claims.get(key)
        if isinstance(value, str) and value.strip() and "@" not in value:
            return value
    email = claims.get("email")
    return email.split("@")[0] if isinstance(email, str) and email else "City Edit user"
