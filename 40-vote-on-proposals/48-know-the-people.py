"""Names and sign-in routes for users whose ids are stable across anonymous promotion.

47 handles Auth0, signed tickets and durable sessions. A callback issues a short-lived
one-time code; redeem returns a hashed-at-rest bearer session. New subjects promote
without rewriting author/voter ids; existing accounts keep anonymous browser state.
The fake route is local-only, explicitly enabled, and absent under K_SERVICE.
"""
from __future__ import annotations

import json
import os
import re
import time
import unicodedata
from pathlib import Path
from typing import Any, Protocol

from fastapi import APIRouter, Header, HTTPException, Request
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field

import sign_in_with_city_edit as auth

NAME_MAX = 32
DIRECTORY_MAX = 5000
# The first visit's nine groups (what-brings-you.json, the page's file too): only these ids are kept.
GROUP_IDS: list[str] = [g["id"] for g in json.loads((Path(__file__).parent / "what-brings-you.json").read_text())["groups"]]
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
    return store.user_state(device)["subject"]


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
    return {"name": row["name"], "signedIn": _store(request).user_state(device)["kind"] == "account"}


# ── what brings you here (the first visit's question) ─────────────────────
def clean_groups(raw: list[str]) -> list[str]:
    """Known group ids, once each, in the file's order. The same rule as cleanGroups in 14-group-the-neighbours.ts."""
    picked = set(raw)
    return [g for g in GROUP_IDS if g in picked]


def groups_of(store: SqlStoreLike, device: str) -> list[str] | None:
    """The device's answer, or None when it never answered (a skip is [])."""
    with store._tx() as cur:
        row = store._one(cur, "SELECT groups_json FROM people_groups WHERE device_id = ?", (device,))
    return clean_groups(json.loads(row["groups_json"])) if row else None


def keep_groups(store: SqlStoreLike, device: str, counting: str, groups: list[str]) -> list[str]:
    """Insert or replace the device's answer in one statement, as keep_name does."""
    with store._tx() as cur:
        cur.execute(store._q(
            "INSERT INTO people_groups (device_id, counting_id, groups_json, updated_at) VALUES (?,?,?,?) ON CONFLICT(device_id) DO UPDATE SET"
            " counting_id = excluded.counting_id, groups_json = excluded.groups_json, updated_at = excluded.updated_at"),
            (device, counting, json.dumps(groups), _now()))
    return groups


def group_directory(store: SqlStoreLike) -> dict[str, list[str]]:
    """Every answer by device hash and by counting hash (the ids a submission's authorId and a vote's voterId carry);
    the newest row wins a shared counting hash. Someone with no entry, or [], Didn't say."""
    with store._tx() as cur:
        rows = store._all(cur, f"SELECT device_id, counting_id, groups_json FROM people_groups ORDER BY updated_at LIMIT {DIRECTORY_MAX}")
    out: dict[str, list[str]] = {}
    for r in rows:
        out[r["counting_id"]] = clean_groups(json.loads(r["groups_json"]))
    for r in rows:
        out[r["device_id"]] = clean_groups(json.loads(r["groups_json"]))
    return out


class GroupsIn(BaseModel):
    groups: list[str] = Field(max_length=20)


class MyGroupsOut(BaseModel):
    groups: list[str] | None


class GroupsOut(BaseModel):
    groups: dict[str, list[str]]


@router.get("/groups", response_model=GroupsOut)
def list_groups(request: Request) -> dict:
    return {"groups": group_directory(_store(request))}


@router.get("/me/groups", response_model=MyGroupsOut)
def my_groups(request: Request, x_voter_id: str | None = Header(default=None)) -> dict:
    device, _ = _identity(request, x_voter_id)
    return {"groups": groups_of(_store(request), device)}


@router.put("/me/groups", response_model=MyGroupsOut)
def set_my_groups(body: GroupsIn, request: Request, x_voter_id: str | None = Header(default=None)) -> dict:
    device, counting = _identity(request, x_voter_id)
    return {"groups": keep_groups(_store(request), device, counting, clean_groups(body.groups))}


# ── sign in with City Edit ─────────────────────────────────────────────────
class SessionOut(BaseModel):
    fake: bool
    enabled: bool
    signedIn: bool
    name: str | None
    admin: bool = False


class TicketOut(BaseModel):
    ticket: str


class LogoutOut(BaseModel):
    logoutUrl: str | None


def _allowed_origins() -> list[str]:
    return [o.strip() for o in os.environ.get("EXIT12N_ALLOWED_ORIGINS", "").split(",") if o.strip()]


def _require_auth() -> None:
    if auth.accounts_mode() == "off":
        raise HTTPException(404, "sign-in is not configured")


@router.get("/auth/session", response_model=SessionOut)
def session(request: Request, x_voter_id: str | None = Header(default=None)) -> dict:
    device = _identity(request, x_voter_id)[0] if x_voter_id or request.headers.get("authorization") else None
    store = _store(request)
    user = store.user_state(device) if device else None
    signed = bool(user and user["kind"] == "account")
    row = row_of(store, device) if signed else None
    return {"enabled": auth.accounts_mode() != "off", "signedIn": signed, "name": row["name"] if row else None, "fake": auth.fake_enabled(), "admin": auth.is_admin(user)}


@router.post("/auth/start", response_model=TicketOut)
def start(request: Request, x_voter_id: str | None = Header(default=None)) -> dict:
    """A ten-minute ticket naming this browser, for the login navigation (which cannot carry a header)."""
    _require_auth()
    device, counting = _identity(request, x_voter_id)
    return {"ticket": auth.sign({"dev": device, "cnt": counting}, "ticket")}


@router.get("/auth/login")
def login(request: Request, ticket: str = "", returnTo: str = "", connection: str = "") -> RedirectResponse:
    """To the tenant; `connection=google` goes straight to Google's own page (Sign in with Google)."""
    _require_auth()
    if auth.fake_enabled() and not auth.is_configured():
        raise HTTPException(400, "use the local fake sign-in route")
    if connection and connection not in auth.CONNECTIONS:
        raise HTTPException(400, "unknown way to sign in")
    who = auth.read_signed(ticket, "ticket", auth.TICKET_MAX_AGE)
    if not who:
        raise HTTPException(400, "the sign-in ticket is missing or expired: start again from the page")
    state, verifier = auth.new_state(), auth.new_verifier()
    tx = auth.sign({"st": state, "v": verifier, "rt": auth.safe_return_to(returnTo, _allowed_origins()), "dev": who["dev"], "cnt": who["cnt"]}, "tx")
    out = RedirectResponse(auth.authorize_url(state, verifier, connection or None), status_code=302)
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
            try:
                redeem = auth.complete_sign_in(store, tx["dev"], tx["cnt"], str(claims["sub"]), clean_name(auth.display_name(claims)) or "City Edit user", _now(), auth.verified_google_email(claims))
                outcome = "signed-in=" + redeem
            except ValueError:
                pass
    out = RedirectResponse(f"{back}#{outcome}", status_code=302)
    out.delete_cookie(auth.TX_COOKIE, path="/api/auth")
    return out


class RedeemIn(BaseModel):
    code: str = Field(min_length=1, max_length=256)


class RedeemOut(BaseModel):
    token: str
    userId: str
    name: str | None
    rotateDevice: bool


@router.post("/auth/redeem", response_model=RedeemOut)
def redeem(body: RedeemIn, request: Request, x_voter_id: str | None = Header(default=None)) -> dict:
    # the browser is named by its header alone: its row may have just become the account, which `identity` refuses bare
    import serve_the_votes
    device = serve_the_votes.hash_id(x_voter_id) if x_voter_id and 8 <= len(x_voter_id) <= 128 else None
    answer = auth.redeem_code(_store(request), body.code, _now(), device)
    if answer is None:
        raise HTTPException(401, "session ended")
    return answer


@router.get("/auth/fake")
def fake(request: Request, sub: str = "", name: str = "Local user", ticket: str = "", returnTo: str = "", email: str = "") -> RedirectResponse:
    """The local stand-in for the tenant (never on Cloud Run). `email` stands for an address Google vouches for."""
    if not auth.fake_enabled():
        raise HTTPException(404, "not found")
    who = auth.read_signed(ticket, "ticket", auth.TICKET_MAX_AGE)
    if not who or not sub or len(sub) > 256:
        raise HTTPException(400, "start again from the page")
    back = auth.safe_return_to(returnTo, _allowed_origins()).split("#")[0]
    try:
        kept = auth.verified_google_email({"sub": auth.GOOGLE_SUBJECT + sub, "email": email, "email_verified": True}) if email else None
        code = auth.complete_sign_in(_store(request), who["dev"], who["cnt"], sub, clean_name(name) or "Local user", _now(), kept)
    except ValueError:
        return RedirectResponse(back + "#sign-in-failed", status_code=302)
    return RedirectResponse(back + "#signed-in=" + code, status_code=302)


@router.post("/auth/fake-email")
def fake_email(request: Request, email: str = "", x_voter_id: str | None = Header(default=None)) -> dict:
    """The local stand-in only: give the signed-in account the address the page's ?fakeEmail names, for a session made
    without one (the sign-in keeps an address only when it is given then), so it is not left without its admin section."""
    if not auth.fake_enabled():
        raise HTTPException(404, "not found")
    device, _ = _identity(request, x_voter_id)
    store = _store(request)
    user = store.user_state(device)
    kept = auth.verified_google_email({"sub": auth.GOOGLE_SUBJECT + "stand-in", "email": email, "email_verified": True})
    if user["kind"] != "account":
        raise HTTPException(401, "sign in first")
    if kept is None:
        raise HTTPException(400, "not an address")
    with store._tx(write=True) as cur:
        cur.execute(store._q("UPDATE users SET email=? WHERE id=?"), (kept, device))
    return {"email": kept}


@router.post("/auth/logout", response_model=LogoutOut)
def logout(request: Request, x_voter_id: str | None = Header(default=None), returnTo: str = "") -> dict:
    _identity(request, x_voter_id)
    header = request.headers.get("authorization", "")
    if header.startswith("Bearer "):
        auth.revoke_session(_store(request), header[7:], _now())
    return {"logoutUrl": auth.logout_url(auth.safe_return_to(returnTo, _allowed_origins()))}
