"""Know the people: the name each browser goes by, and the optional sign-in with City Edit.

A browser names itself (the plate in 20-show-the-ground/80-ask-your-name.ts, an anonymous "Amber
Capybara" by default) and says so with `PUT /api/me {name}`; the row in `people` (schema change
60-create-people.sql) is keyed by the device hash that owns its drawings and carries the counting hash its
votes are filed under, so `GET /api/people` can name both a drawing's author and the people for it. A name
is trimmed to 32 characters with control and format characters taken out; it is kept as text and escaped
where it is shown. Nobody without a row is unnamed: the page derives the same anonymous default from the
device hash on every screen.

When Auth0 is configured (47-sign-in-with-city-edit.py; off until then, and `GET /api/auth/session` says
so) the plate offers "Sign in with City Edit": `POST /api/auth/start` turns the page's voter id into a
ten-minute ticket, `GET /api/auth/login?ticket=&returnTo=` keeps the ticket's device, the state and the PKCE
verifier in a signed cookie and sends the browser to the tenant, and `GET /api/auth/callback` exchanges the
code, ties that device's row to the Auth0 subject, takes the account's display name, and sends the browser
back to the page (`#signed-in`, or `#sign-in-failed`). `POST /api/auth/logout` unties it.

Mounted by 50-serve-the-votes.py (`app.include_router(people_router)`); its rows live in the same store,
reached through the SQL helpers SqliteStore and PostgresStore share (45-keep-the-votes.py). The device and
counting hashes are 50's own (`identity`), looked up when a request arrives, since 50 imports this module.
"""
from __future__ import annotations

import os
import re
import time
import unicodedata
from typing import Any, Protocol

from fastapi import APIRouter, Header, HTTPException, Request
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field

import sign_in_with_city_edit as auth

NAME_MAX = 32
DIRECTORY_MAX = 5000
router = APIRouter(prefix="/api")


class SqlStoreLike(Protocol):
    """What this router uses of the store: the transaction and query helpers both SQL stores share."""
    def _tx(self) -> Any: ...
    def _q(self, sql: str) -> str: ...
    def _one(self, cur: Any, sql: str, args: tuple = ()) -> dict | None: ...
    def _all(self, cur: Any, sql: str, args: tuple = ()) -> list[dict]: ...


def clean_name(raw: str) -> str:
    """A name as it is kept: NFC, control and format characters (bidi overrides, zero widths) as spaces,
    runs of space collapsed, trimmed, at most 32 characters. The same rule as cleanName in 35-name-the-voter.ts."""
    text = unicodedata.normalize("NFC", raw)
    text = "".join(" " if unicodedata.category(c).startswith("C") else c for c in text)
    return re.sub(r"\s+", " ", text).strip()[:NAME_MAX].strip()


# ── the rows ───────────────────────────────────────────────────────────────
def _store(request: Request) -> SqlStoreLike:
    return request.app.state.store


def _identity(request: Request, voter: str | None) -> tuple[str, str]:
    """(device hash, counting hash) exactly as 50-serve-the-votes.py files them (imported late: 50 imports this module)."""
    import serve_the_votes
    device, ip = serve_the_votes.identity(request, voter)
    return device, ip if serve_the_votes.COUNT_IDENTITY == "ip" else device


def _now() -> int:
    return int(time.time() * 1000)


def row_of(store: SqlStoreLike, device: str) -> dict | None:
    with store._tx() as cur:
        return store._one(cur, "SELECT * FROM people WHERE device_id = ?", (device,))


def keep_name(store: SqlStoreLike, device: str, counting: str, name: str, subject: str | None = None) -> dict:
    """Insert or replace the device's name in one statement (two saves at once cannot collide); a subject given
    ties it to that account, else it keeps the one it has."""
    with store._tx() as cur:
        cur.execute(store._q(
            "INSERT INTO people (device_id, counting_id, name, subject, updated_at) VALUES (?,?,?,?,?) ON CONFLICT(device_id) DO UPDATE SET"
            " counting_id = excluded.counting_id, name = excluded.name, subject = COALESCE(excluded.subject, people.subject),"
            " updated_at = excluded.updated_at"), (device, counting, name, subject, _now()))
        got = store._one(cur, "SELECT * FROM people WHERE device_id = ?", (device,))
        assert got is not None
        return got


def directory(store: SqlStoreLike) -> dict[str, str]:
    """Every stored name by device hash and by counting hash (the newest row wins a shared counting hash)."""
    with store._tx() as cur:
        rows = store._all(cur, f"SELECT device_id, counting_id, name FROM people ORDER BY updated_at LIMIT {DIRECTORY_MAX}")
    names: dict[str, str] = {}
    for r in rows:
        names[r["counting_id"]] = r["name"]
    for r in rows:
        names[r["device_id"]] = r["name"]
    return names


def subject_of(store: SqlStoreLike, device: str) -> str | None:
    """The Auth0 subject this device signed in as, if any (for counting a signed-in person's votes under it)."""
    row = row_of(store, device)
    return row["subject"] if row else None


# ── names ──────────────────────────────────────────────────────────────────
class NameIn(BaseModel):
    name: str = Field(max_length=200)


class MeNameOut(BaseModel):
    name: str
    signedIn: bool


class PeopleOut(BaseModel):
    names: dict[str, str]


@router.get("/people", response_model=PeopleOut)
def list_people(request: Request) -> dict:
    return {"names": directory(_store(request))}


@router.put("/me", response_model=MeNameOut)
def set_my_name(body: NameIn, request: Request, x_voter_id: str | None = Header(default=None)) -> dict:
    device, counting = _identity(request, x_voter_id)
    name = clean_name(body.name)
    if not name:
        raise HTTPException(422, "a name needs at least one visible character")
    row = keep_name(_store(request), device, counting, name)
    return {"name": row["name"], "signedIn": bool(row["subject"])}


# ── sign in with City Edit ─────────────────────────────────────────────────
class SessionOut(BaseModel):
    enabled: bool
    signedIn: bool
    name: str | None


class TicketOut(BaseModel):
    ticket: str


class LogoutOut(BaseModel):
    logoutUrl: str | None


def _allowed_origins() -> list[str]:
    return [o.strip() for o in os.environ.get("EXIT12N_ALLOWED_ORIGINS", "").split(",") if o.strip()]


def _require_auth() -> None:
    if not auth.is_configured():
        raise HTTPException(404, "sign-in is not configured")


@router.get("/auth/session", response_model=SessionOut)
def session(request: Request, x_voter_id: str | None = Header(default=None)) -> dict:
    if not auth.is_configured():
        return {"enabled": False, "signedIn": False, "name": None}
    row = row_of(_store(request), _identity(request, x_voter_id)[0]) if x_voter_id else None
    signed = bool(row and row["subject"])
    return {"enabled": True, "signedIn": signed, "name": row["name"] if signed and row else None}


@router.post("/auth/start", response_model=TicketOut)
def start(request: Request, x_voter_id: str | None = Header(default=None)) -> dict:
    """A ten-minute ticket naming this browser, for the login navigation (which cannot carry a header)."""
    _require_auth()
    device, counting = _identity(request, x_voter_id)
    return {"ticket": auth.sign({"dev": device, "cnt": counting}, "ticket")}


@router.get("/auth/login")
def login(request: Request, ticket: str = "", returnTo: str = "") -> RedirectResponse:
    _require_auth()
    who = auth.read_signed(ticket, "ticket", auth.TICKET_MAX_AGE)
    if not who:
        raise HTTPException(400, "the sign-in ticket is missing or expired: start again from the page")
    state, verifier = auth.new_state(), auth.new_verifier()
    tx = auth.sign({"st": state, "v": verifier, "rt": auth.safe_return_to(returnTo, _allowed_origins()), "dev": who["dev"], "cnt": who["cnt"]}, "tx")
    out = RedirectResponse(auth.authorize_url(state, verifier), status_code=302)
    out.set_cookie(auth.TX_COOKIE, tx, max_age=auth.TX_MAX_AGE, path="/api/auth", httponly=True, samesite="lax", secure=request.url.scheme == "https")
    return out


@router.get("/auth/callback")
def callback(request: Request, state: str = "", code: str = "", error: str = "") -> RedirectResponse:
    _require_auth()
    tx = auth.read_signed(request.cookies.get(auth.TX_COOKIE), "tx", auth.TX_MAX_AGE)
    if not tx:
        raise HTTPException(400, "the sign-in took too long or started elsewhere: start again from the page")
    back = tx["rt"].split("#")[0]
    outcome = "sign-in-failed"
    if not error and code and state and state == tx["st"]:
        try:
            claims = auth.exchange_code(code, tx["v"])
        except Exception:  # noqa: BLE001 - any failed exchange is a failed sign-in, said on the page
            claims = None
        if claims:
            store = _store(request)
            keep_name(store, tx["dev"], tx["cnt"], clean_name(auth.display_name(claims)) or "City Edit user", subject=str(claims["sub"]))
            outcome = "signed-in"
    out = RedirectResponse(f"{back}#{outcome}", status_code=302)
    out.delete_cookie(auth.TX_COOKIE, path="/api/auth")
    return out


@router.post("/auth/logout", response_model=LogoutOut)
def logout(request: Request, x_voter_id: str | None = Header(default=None), returnTo: str = "") -> dict:
    _require_auth()
    device, _ = _identity(request, x_voter_id)
    store = _store(request)
    with store._tx() as cur:
        cur.execute(store._q("UPDATE people SET subject = NULL, updated_at = ? WHERE device_id = ?"), (_now(), device))
    return {"logoutUrl": auth.logout_url(auth.safe_return_to(returnTo, _allowed_origins()))}
