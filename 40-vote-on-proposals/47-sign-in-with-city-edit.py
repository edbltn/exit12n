"""Sign in with City Edit: the optional Auth0 login, off until it is configured.

Borrowed as a pattern from City Edit's server/accounts.py (see BORROWED.md): a Regular Web Application,
the authorization-code exchange run on the server with PKCE, a signed state cookie for the ten minutes
between "go to Auth0" and "come back", the callback at `/api/auth/callback`, `openid profile email` and no
custom audience. Nothing here is required: `is_configured()` is false until AUTH0_DOMAIN, AUTH0_CLIENT_ID,
AUTH0_REDIRECT_URI and a signing key (EXIT12N_SESSION_SECRET, else AUTH0_CLIENT_SECRET) exist, and every
route in 48-know-the-people.py checks it, so an unconfigured deployment offers no sign-in at all.

The page and API live on different sites, so there is no third-party session
cookie. The callback promotes or finds a user and returns a two-minute one-time
code; redeem issues a 90-day revocable bearer token. Only hashes of codes and
sessions are stored. PKCE tickets and state use standard-library HMAC.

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
    return _env(ENV_SESSION_SECRET) or _env(ENV_CLIENT_SECRET) or (_LOCAL_FAKE_SECRET if fake_enabled() else "")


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
    if not isinstance(data, dict) or not isinstance(data.get("iat"), int) or not 0 <= time.time() - data["iat"] <= max_age:
        return None
    return data


# ── where a login goes and where it comes back to ──────────────────────────
# The providers a login may ask for by name, and the tenant's connection for each. "google" skips the tenant's own page.
CONNECTIONS = {"google": "google-oauth2"}


def authorize_url(state: str, verifier: str, connection: str | None = None) -> str:
    params = {
        "response_type": "code", "client_id": client_id(), "redirect_uri": redirect_uri(), "scope": SCOPE,
        "state": state, "code_challenge": challenge_for(verifier), "code_challenge_method": "S256",
    }
    if connection:
        params["connection"] = CONNECTIONS[connection]
    return f"https://{domain()}/authorize?{urlencode(params)}"


def logout_url(return_to: str) -> str | None:
    """Auth0's federated logout, only when AUTH0_LOGOUT_RETURN_URL is set (City Edit leaves it off: signing out
    of exit12n should not sign anyone out of their Google account)."""
    configured = _env(ENV_LOGOUT_RETURN)
    if not configured:
        return None
    # Auth0 compares returnTo with the application's Allowed Logout URLs: the origin and path only, never the page's query
    # or fragment (Eric, 11/22); a page that is not an absolute address (safe_return_to's "/") goes to the configured one
    back = _origin_and_path(return_to) or _origin_and_path(configured)
    if not back:
        return None
    return f"https://{domain()}/v2/logout?{urlencode({'client_id': client_id(), 'returnTo': back})}"


def _origin_and_path(raw: str | None) -> str | None:
    parts = urlsplit((raw or "").strip())
    if parts.scheme not in ("http", "https") or not parts.netloc:
        return None
    return f"{parts.scheme}://{parts.netloc.lower()}{parts.path or '/'}"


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

# ── who is an admin ─────────────────────────────────────────────────────────
ENV_ADMIN_EMAILS = "EXIT12N_ADMIN_EMAILS"
GOOGLE_SUBJECT = "google-oauth2|"
EMAIL = __import__("re").compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def verified_google_email(claims: dict) -> str | None:
    """The address to keep for a sign-in, lower-cased: only one Google vouches for (its subject, `email_verified` true).
    The tenant also takes password sign-ups, where anyone may type any address, so no other sign-in has an email here."""
    email = claims.get("email")
    if not str(claims.get("sub") or "").startswith(GOOGLE_SUBJECT) or claims.get("email_verified") is not True:
        return None
    # plain ASCII only: lower() folds a few other letters onto ASCII ones (the Kelvin sign onto k), and an admin is found by this string
    # and taken as it came: an address with space around it is refused, not trimmed into one that matches (Eric, 11/22)
    if not isinstance(email, str) or len(email) > 254 or not email.isascii() or email != email.strip() or not EMAIL.fullmatch(email):
        return None
    return email.lower()


def admin_emails() -> frozenset[str]:
    """The admins' addresses: EXIT12N_ADMIN_EMAILS, separated by commas, semicolons or spaces (the deploy writes
    semicolons: a comma ends a variable in gcloud's --set-env-vars). Unset, there are no admins."""
    return frozenset(e.lower() for e in __import__("re").split(r"[,;\s]+", _env(ENV_ADMIN_EMAILS)) if e)


ENV_ADMIN_DOMAINS = "EXIT12N_ADMIN_DOMAINS"
DOMAIN = __import__("re").compile(r"^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$")


def admin_domains() -> frozenset[str]:
    """The domains whose every verified Google address is an admin (Eric, 11/22: production's is sphericalharmonics.org):
    EXIT12N_ADMIN_DOMAINS, separated like the list, lower-cased, a leading @ allowed. An entry that is not a plain domain
    (a wildcard, a stray character) counts for nothing. Unset, no domain makes an admin."""
    found = (d.lower().removeprefix("@") for d in __import__("re").split(r"[,;\s]+", _env(ENV_ADMIN_DOMAINS)) if d)
    return frozenset(d for d in found if DOMAIN.match(d))


def _kept_email(user: dict) -> str | None:
    """The account's kept address, read again as strictly as `verified_google_email` wrote it (one @, plain ASCII, lower
    case, no space), or None. Its domain is everything after that one @, compared whole, never by suffix."""
    email = user.get("email")
    if not isinstance(email, str) or not email.isascii() or email != email.strip().lower() or email.count("@") != 1 or not EMAIL.fullmatch(email):
        return None
    return email


def is_admin(user: dict | None) -> bool:
    """The one place that decides, on the server, on every admin request (Eric, 11/22 10:13): a signed-in account that
    signed in with Google (its subject; the local stand-in, never on Cloud Run, has its own subjects) and whose kept address
    (written only from a sign-in Google marked verified: `verified_google_email`) is on EXIT12N_ADMIN_EMAILS or at one of
    EXIT12N_ADMIN_DOMAINS exactly. A name, a typed address, a header or a password sign-up never is."""
    if not user or user.get("kind") != "account":
        return False
    if not str(user.get("subject") or "").startswith(GOOGLE_SUBJECT) and not fake_enabled():
        return False
    email = _kept_email(user)
    if email is None:
        return False
    return email in admin_emails() or email.rpartition("@")[2] in admin_domains()


# Durable sessions: only random secrets travel to the browser; only their hashes are kept.
SESSION_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000
CODE_MAX_AGE_MS = 2 * 60 * 1000
_LOCAL_FAKE_SECRET = secrets.token_urlsafe(32)


def fake_enabled() -> bool:
    return os.environ.get("EXIT12N_FAKE_AUTH") == "1" and "K_SERVICE" not in os.environ


def accounts_mode() -> str:
    return "auth0" if is_configured() else "fake" if fake_enabled() else "off"


def secret_hash(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


def session_user(store, token: str, now: int) -> dict | None:
    with store._tx(write=True) as cur:
        session = store._one(cur, "SELECT * FROM sessions WHERE token_hash=?" + store.row_lock, (secret_hash(token),))
        if not session or session["revoked_at"] is not None or now - session["created_at"] >= SESSION_MAX_AGE_MS:
            return None
        user = store._one(cur, "SELECT * FROM users WHERE id=?", (session["user_id"],))
        if not user or user["kind"] != "account":
            return None
        cur.execute(store._q("UPDATE sessions SET last_seen=? WHERE token_hash=?"), (now, session["token_hash"]))
        return user


def complete_sign_in(store, anonymous: str, counting: str, subject: str, name: str, now: int, email: str | None = None) -> str:
    """One subject lock decides whether this is promotion or an existing account; never merge row ids. `email` is what
    `verified_google_email` made of this sign-in's claims; it replaces the kept one every time, None included, so an
    address the provider no longer vouches for stops counting at the next sign-in."""
    code = secrets.token_urlsafe(32)
    with store._tx(write=True) as cur:
        if store.kind == "postgres":
            key = int.from_bytes(hashlib.sha256(("account:" + subject).encode()).digest()[:8], "big") & ((1 << 63) - 1)
            cur.execute("SELECT pg_advisory_xact_lock(%s)", (key,))
        user = store._one(cur, "SELECT * FROM users WHERE subject=?", (subject,))
        rotate = user is None
        if rotate:
            user = store._user(cur, anonymous, now, lock=True)
            if user["kind"] != "anon":
                raise ValueError("anonymous identity was already promoted")
            cur.execute(store._q("UPDATE users SET kind='account',subject=? WHERE id=?"), (subject, anonymous))
            user_id = anonymous
        else:
            user_id = user["id"]
        cur.execute(store._q("UPDATE users SET email=? WHERE id=?"), (email, user_id))
        person = store._one(cur, "SELECT name FROM people WHERE device_id=?", (user_id,))
        # New accounts adopt the provider's name; an existing account's chosen name wins.
        display = name if rotate or not person else person["name"]
        conflict = "DO UPDATE SET name=excluded.name,updated_at=excluded.updated_at" if rotate else "DO NOTHING"
        cur.execute(store._q("INSERT INTO people (device_id,counting_id,name,subject,updated_at) VALUES (?,?,?,NULL,?) ON CONFLICT(device_id) " + conflict), (user_id, counting if rotate else user_id, display, now))
        # the code is for the browser that started this sign-in (`anonymous`, its device hash) and no other
        cur.execute(store._q("INSERT INTO sign_in_codes (code_hash,user_id,rotate,expires_at,device) VALUES (?,?,?,?,?)"), (secret_hash(code), user_id, int(rotate), now + CODE_MAX_AGE_MS, anonymous))
    return code


def redeem_code(store, code: str, now: int, device: str | None) -> dict | None:
    """Trade a one-time code for a session, in the browser the code was made for (`device`, its hash). The code travels
    in the page's address, so alone it must be worth nothing: another browser's try is refused and leaves it unused."""
    token = secrets.token_urlsafe(32)
    with store._tx(write=True) as cur:
        row = store._one(cur, "SELECT * FROM sign_in_codes WHERE code_hash=?" + store.row_lock, (secret_hash(code),))
        if not row or row["used_at"] is not None or row["expires_at"] <= now:
            return None
        if not device or not row.get("device") or not hmac.compare_digest(str(row["device"]), device):
            return None
        cur.execute(store._q("UPDATE sign_in_codes SET used_at=? WHERE code_hash=?"), (now, row["code_hash"]))
        cur.execute(store._q("INSERT INTO sessions (token_hash,user_id,created_at,last_seen) VALUES (?,?,?,?)"), (secret_hash(token), row["user_id"], now, now))
        person = store._one(cur, "SELECT name FROM people WHERE device_id=?", (row["user_id"],))
        return {"token": token, "userId": row["user_id"], "name": person["name"] if person else None, "rotateDevice": bool(row["rotate"])}


def revoke_session(store, token: str, now: int) -> None:
    with store._tx(write=True) as cur:
        cur.execute(store._q("UPDATE sessions SET revoked_at=? WHERE token_hash=?"), (now, secret_hash(token)))
