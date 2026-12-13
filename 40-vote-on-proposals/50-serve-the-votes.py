"""Submissions and votes behind a small FastAPI app, kept by 45-keep-the-votes.py: SQLite locally,
Postgres when EXIT12N_DATABASE_URL is set. Pages on other origins may call it when
EXIT12N_ALLOWED_ORIGINS lists them (default: any localhost port); /healthz answers the host, and
/api/health answers the same where the host keeps /healthz for itself (Cloud Run does). Every
saved drawing, edit and vote is announced on the live socket (55-share-the-presence.py, /api/live),
so open pages refetch at once and see the placement's effect. In front of every route, 49-hold-back-a-flood.py's
origin lock (only through the proxy, when EXIT12N_ORIGIN_SECRET is set) and per-address and global rate limits (429).

What comes in is checked before anything is written: every coordinate is a finite metre within the board (a NaN,
an Infinity, a 1e400 or a string is 422 and nothing is saved), a point is one coordinate and a line at least two,
waypoints are capped like coords, and a request body over BODY_LIMIT bytes is 413 as it streams in. A row that
fails those checks anyway (geometry from before them) is left out of the feed and the export, logged once by id,
and kept in the database with its votes, so one bad row never blanks the room. Once a drawing and its vote are
committed the answer is 201: a failed name lookup or announcement is logged, and the same author sending the same
drawing again (a retry whose first answer was lost) gets it back as saved rather than a conflict.

GET /api/submissions answers the last list it built, as the same bytes (Feed): every open page re-reads it after
every event, so at a workshop's scale most reads are of an unchanged list. It is dropped after a write here commits,
on any placed or changed the presence hub hears from another instance, while the hub cannot hear them (and when that
changes), and after FEED_MAX_AGE_S whatever happens, for what no event announces.

Identity follows City Edit's split (server/vote_identity.py, borrowed as a
pattern, see BORROWED.md): the browser sends its localStorage voter id in the
X-Voter-Id header; the server stores only its sha256 (the STORAGE identity,
which owns rows) and, separately, an ip hash (the COUNTING identity City Edit
collapses onto in production). Locally every request is 127.0.0.1, so the
counting identity defaults to the device hash; VOTE_COUNT_IDENTITY=ip switches.

Run:  .venv/bin/python -m uvicorn serve_the_votes:app --app-dir 40-vote-on-proposals --port 5112
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import math
import os
import re
import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Any, AsyncIterator, Awaitable, Callable, Literal

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, ValidationError, model_serializer, model_validator

from hold_back_a_flood import PROXIED, HoldBack, Limits, OriginLock, client_ip
from keep_the_votes import Exists, Missing, NotYours, Voted, Conflict, DifferentType, StorageQuota, Store, open_store
from share_the_presence import Hub, announce, bus_for, placed, router as live_router

HERE = Path(__file__).resolve().parent
log = logging.getLogger("exit12n.votes")
COUNT_IDENTITY: Literal["device", "ip"] = "ip" if os.environ.get("VOTE_COUNT_IDENTITY", "device") == "ip" else "device"
IDENTITY_SALT = os.environ.get("VOTE_IDENTITY_SALT", "exit12n-local")
# Production (EXIT12N_ENV=prod, or any Postgres) never runs on the built-in salt: a silently different salt detaches
# every browser from its drawings and lets everyone vote again, so the service refuses to start instead.
if not os.environ.get("VOTE_IDENTITY_SALT") and (os.environ.get("EXIT12N_ENV") == "prod" or os.environ.get("EXIT12N_DATABASE_URL")):
    raise SystemExit("exit12n votes: VOTE_IDENTITY_SALT is not set; a production service (EXIT12N_ENV=prod or EXIT12N_DATABASE_URL) refuses to start on the built-in salt")
# Which pages may call the API from another origin (a comma-separated list); by default any localhost port.
ALLOWED_ORIGINS = [o.strip() for o in os.environ.get("EXIT12N_ALLOWED_ORIGINS", "").split(",") if o.strip()]
LOCALHOST = r"https?://(localhost|127\.0\.0\.1)(:\d+)?"


#: Which build of the API this is (the deploy names it: a time and the commit); every voice record carries it (54).
BUILD = os.environ.get("EXIT12N_BUILD", "")
#: Whether this environment keeps a voice log (54-keep-the-voice-log.py): only where the deploy turns it on.
VOICE_LOG = os.environ.get("EXIT12N_VOICE_LOG", "") == "on"
#: The sha256 of the bundle these files came from, when the container fetched one at its start (the fast lane,
#: 70-deploy-the-prototype/25-start-the-api.py); "" when they are the image's own.
BUNDLE = os.environ.get("EXIT12N_RUNNING_BUNDLE", "")


def hash_id(raw: str) -> str:
    return hashlib.sha256((IDENTITY_SALT + ":" + raw).encode()).hexdigest()[:32]


# The board: local metres from the origin. The context grid reaches 3,500 m each way and the neighbourhood is 3.4 km
# across, so no drawing lies farther than this; a coordinate beyond it, or not a finite number, is refused.
BOARD_HALF_M = 10_000.0
Metre = Annotated[float, Field(strict=True, allow_inf_nan=False, ge=-BOARD_HALF_M, le=BOARD_HALF_M)]  # a number, not a string that reads as one
XYZ = tuple[Metre, Metre, Metre]
XY = tuple[Metre, Metre]
MAX_COORDS = 2048  # live export on 2026-12-01: maximum 1120; p95 162 (134 drawings)
MAX_WAYPOINTS = 256
BODY_LIMIT = 256 * 1024


def simplify(coords: list) -> list:
    """Iterative Ramer-Douglas-Peucker in 3D metres, preserving endpoints and grade within 10 cm.
    Input is already bounded by pydantic, so even a worst-case zigzag has bounded work."""
    if len(coords) <= 64:
        return coords
    kept = {0, len(coords) - 1}
    pending = [(0, len(coords) - 1)]
    while pending:
        a, b = pending.pop()
        p, q = coords[a], coords[b]
        delta = [q[k] - p[k] for k in range(3)]
        length2 = sum(v * v for v in delta)
        far, index = 0.01, None
        for i in range(a + 1, b):
            t = max(0., min(1., sum((coords[i][k] - p[k]) * delta[k] for k in range(3)) / length2)) if length2 else 0.
            distance2 = sum((coords[i][k] - p[k] - t * delta[k]) ** 2 for k in range(3))
            if distance2 > far:
                far, index = distance2, i
        if index is not None:
            kept.add(index)
            pending.extend(((a, index), (index, b)))
    return [coords[i] for i in sorted(kept)]

EXISTING_KINDS = ("tree", "court", "playground", "plaza", "path", "road", "building")
# derived ids until the pipeline carries census and OSM ids: a tree by its table coordinates (0.1 m), an area by a hash of its ring, a walk path or a road by its OSM way
EXISTING_ID = {"tree": r"^tree:-?\d+(\.\d)?:-?\d+(\.\d)?$", "court": r"^area:court:[0-9a-f]{8}$", "playground": r"^area:playground:[0-9a-f]{8}$",
               "plaza": r"^area:plaza:[0-9a-f]{8}$", "path": r"^way:\d{1,12}$", "road": r"^way:\d{1,12}(:\d{1,4})?$",
               "building": r"^area:building:[0-9a-f]{8}$"}
# the kinds whose change is a line along the thing (an OSM way); a road is closed to cars (remove-road), never moved
LINE_KINDS = ("path", "road")


class Footprint(BaseModel):
    """Where a thing that is there stands: its centre and the radius of a circle of its area; an area's ring or a walk path's line when it has one."""
    x: Metre
    y: Metre
    radiusM: float = Field(gt=0, le=200, allow_inf_nan=False)
    ring: list[XY] | None = Field(default=None, min_length=3, max_length=512)
    path: list[XY] | None = Field(default=None, min_length=2, max_length=512)

    @model_serializer(mode="wrap")
    def _without_an_absent_path(self, handler: Callable[[Any], dict]) -> dict:
        out = handler(self)
        if out.get("path") is None:  # the ring is echoed as null when absent; a path only when there is one
            out.pop("path", None)
        return out


class Existing(BaseModel):
    kind: Literal["tree", "court", "playground", "plaza", "path", "road", "building"]
    id: str = Field(min_length=1, max_length=64, pattern=r"^[a-z]+:[A-Za-z0-9:.\-]+$")
    footprint: Footprint


class SubmissionIn(BaseModel):
    model_config = ConfigDict(populate_by_name=True)
    id: str = Field(min_length=8, max_length=64)
    kind: Literal["point", "line"]
    typeId: str = Field(min_length=1, max_length=64)
    widthM: float = Field(gt=0, le=100, allow_inf_nan=False)
    shape: Literal["circle", "square"] | None = None
    color: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    coords: list[XYZ] = Field(min_length=1, max_length=MAX_COORDS)
    waypoints: list[XYZ] | None = Field(default=None, max_length=MAX_WAYPOINTS)
    createdAt: int | None = None
    note: str | None = Field(default=None, max_length=500)
    rotationDeg: float | None = Field(default=None, ge=-360, le=360, allow_inf_nan=False)
    label: str | None = Field(default=None, max_length=60)
    # a rectangle: a square's length along its turned Y axis (widthM its X extent); none is a square
    lengthM: float | None = Field(default=None, gt=0, le=100, allow_inf_nan=False)
    # someone else's drawing this one was made from by changing it (a fork); set on its POST only
    forkedFrom: str | None = Field(default=None, min_length=8, max_length=64)
    # a change to what's there (remove-<kind>, move-<kind>): the thing it is about, and for a move where it stands today
    existing: Existing | None = None
    from_: XYZ | None = Field(default=None, alias="from")

    @model_validator(mode="after")
    def _shaped_like_its_kind(self) -> "SubmissionIn":
        """A point is one coordinate with no waypoints; a line is at least two coordinates, and at least two waypoints when it has them."""
        if self.kind == "point":
            if len(self.coords) != 1:
                raise ValueError("a point is one coordinate")
            if self.waypoints:
                raise ValueError("a point has no waypoints")
        else:
            if len(self.coords) < 2:
                raise ValueError("a line is at least two coordinates")
            if self.waypoints is not None and len(self.waypoints) < 2:
                raise ValueError("a line's waypoints are at least two")
            self.coords = simplify(self.coords)
        return self


class SystemSeed(BaseModel):
    source: str


class VoteOut(BaseModel):
    phase: int | None = None
    voterId: str
    dir: Literal[1, -1]
    # Only the city's own seed carries this (45-keep-the-votes.py, schema change 102); an ordinary vote's JSON has no such key.
    systemSeed: SystemSeed | None = None

    @model_serializer(mode="wrap")
    def _without_an_empty_seed(self, handler):
        out = handler(self)
        if out.get("systemSeed") is None:
            out.pop("systemSeed", None)
        return out


class SubmissionOut(BaseModel):
    phase: int | None = None
    """What every submission route answers (40-store-through-the-api.ts parses it with zod)."""
    model_config = ConfigDict(populate_by_name=True)
    id: str
    kind: Literal["point", "line"]
    typeId: str
    widthM: float
    shape: Literal["circle", "square"] | None
    color: str
    coords: list[XYZ]
    waypoints: list[XYZ] | None
    authorId: str
    createdAt: int
    votes: list[VoteOut]
    conditionalVotes: int = 0
    note: str | None
    rotationDeg: float | None = None
    label: str | None = None
    lengthM: float | None = None
    # Someone besides the author has voted on it (by device, right under VOTE_COUNT_IDENTITY=ip too); the author may still change it.
    othersVoted: bool = False
    forkedFrom: str | None = None
    existing: Existing | None = None
    from_: XYZ | None = Field(default=None, alias="from")


class VoteIn(BaseModel):
    dir: Literal[1, -1, 0]


class MeOut(BaseModel):
    userId: str
    phase: int
    placements: int
    placementIds: list[str] = Field(default_factory=list)
    signedIn: bool
    name: str | None
    authorId: str
    countingId: str
    # admin mode (44-remove-as-admin.py): whether the server takes this user for an admin, their own kept address, and
    # how many proposals they have a live vote on. The address goes to its owner only, never into a list or a feed.
    admin: bool = False
    email: str | None = None
    votes: int = 0


Scope = dict[str, Any]
Receive = Callable[[], Awaitable[dict[str, Any]]]
Send = Callable[[dict[str, Any]], Awaitable[None]]


class BoundBody:
    """Refuse a request body over `limit` bytes (413) as it streams in, whatever Content-Length says or leaves out:
    neither a header nor the field caps on coords and waypoints alone keep one request from being arbitrarily large."""

    def __init__(self, app: Callable[[Scope, Receive, Send], Awaitable[None]], limit: int = BODY_LIMIT) -> None:
        self.app, self.limit = app, limit

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        declared = dict(scope.get("headers") or ()).get(b"content-length", b"")
        if declared.isdigit() and int(declared) > self.limit:
            return await JSONResponse({"detail": f"body over {self.limit} bytes"}, status_code=413)(scope, receive, send)
        got = 0

        async def bounded() -> dict[str, Any]:
            nonlocal got
            msg = await receive()
            if msg["type"] == "http.request":
                got += len(msg.get("body", b""))
                if got > self.limit:  # raised while the route reads its body: FastAPI re-raises it and answers 413
                    raise HTTPException(413, f"body over {self.limit} bytes")
            return msg

        await self.app(scope, bounded, send)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    """The presence hub ends with the app: its ticker, the announcement pump, the Postgres listener and sender (bounded)."""
    yield
    await app.state.live.close()


app = FastAPI(title="exit12n votes", docs_url=None, redoc_url=None, lifespan=lifespan, telemetry={"tracing": False})
app.state.store = open_store(COUNT_IDENTITY)
from seed_city_proposals import seed_area
seed_area(app.state.store, os.environ.get("EXIT12N_AREA", ""))
app.state.photos = None
app.state.limits = Limits.from_env()
# Outermost last: the origin lock (49-hold-back-a-flood.py) before anything, then CORS, then the rate limits and the
# body bound inside it, so a 429 or a 413 carries the CORS headers a page needs to read it.
app.add_middleware(BoundBody)
app.add_middleware(HoldBack)
app.add_middleware(CORSMiddleware, allow_origins=ALLOWED_ORIGINS, allow_origin_regex=None if ALLOWED_ORIGINS else LOCALHOST,
                   allow_methods=["GET", "POST", "PUT", "DELETE"], allow_headers=["Content-Type", "X-Voter-Id", "X-Device-Token", "X-Voter-Name", "Authorization"],
                   expose_headers=["Retry-After"])
app.add_middleware(OriginLock)


def origin_ok(origin: str | None) -> bool:
    """The live socket answers the pages CORS lets in (a client with no Origin is not a browser page)."""
    if origin is None:
        return True
    return origin in ALLOWED_ORIGINS if ALLOWED_ORIGINS else re.fullmatch(LOCALHOST, origin) is not None


FEED_MAX_AGE_S = 5.0


class Feed:
    """The last GET /api/submissions answer as bytes, kept while this instance hears every change (`hears`) and for at
    most FEED_MAX_AGE_S. `drop` forgets it; a write calls it once its store call has committed. A list built while a
    drop happened is answered but not kept (it may predate the write). Reads that miss together each build it, as they
    did before: waiting on one another would queue them behind a slow store and fill the route threads."""

    def __init__(self, hears: Callable[[], bool], max_age_s: float = FEED_MAX_AGE_S) -> None:
        self.hears, self.max_age_s, self.clock = hears, max_age_s, time.monotonic
        self._lock = threading.Lock()
        self._body: bytes | None = None
        self._at = 0.0
        self._generation = 0

    def drop(self) -> None:
        with self._lock:
            self._generation += 1
            self._body = None

    def _kept(self) -> tuple[bytes | None, int]:
        with self._lock:
            fresh = self._body is not None and self.clock() - self._at < self.max_age_s
            return (self._body if fresh else None), self._generation

    def get(self, build: Callable[[], bytes]) -> bytes:
        if not self.hears():
            return build()
        body, generation = self._kept()
        if body is not None:
            return body
        started = self.clock()
        body = build()
        with self._lock:
            if generation == self._generation and self.hears():
                self._body, self._at = body, started
        return body


app.state.feed = Feed(lambda: app.state.live.hears_the_others)
app.state.joint_feed = Feed(lambda: app.state.live.hears_the_others)
def drop_feeds():
    app.state.feed.drop()
    app.state.joint_feed.drop()
app.state.live = Hub(bus_for(os.environ.get("EXIT12N_DATABASE_URL")), origin_ok, changed=drop_feeds)
app.include_router(live_router)


def store_of(request: Request) -> Store:
    return request.app.state.store


@app.exception_handler(RequestValidationError)
async def unprocessable(_request: Request, exc: RequestValidationError) -> JSONResponse:
    """422 with where and why, without echoing the input: a NaN or an Infinity in it cannot be written back as JSON."""
    return JSONResponse({"detail": [{"loc": e.get("loc"), "msg": e.get("msg"), "type": e.get("type")} for e in exc.errors()]}, status_code=422)


@app.exception_handler(StorageQuota)
async def storage_full(_request: Request, exc: StorageQuota) -> JSONResponse:
    return JSONResponse({"detail": str(exc)}, status_code=429)


from know_the_people import router as people_router, row_of  # noqa: E402
from issue_device_ids import router as device_router

app.include_router(device_router)
app.include_router(people_router)
from join_the_proposals import router as joint_router
app.include_router(joint_router)
from remove_as_admin import router as admin_router  # noqa: E402
app.include_router(admin_router)  # DELETE and restore for an admin only (44-remove-as-admin.py); the server decides who is one
from resolve_the_type import router as resolve_router  # noqa: E402
from decide_cheaply import router as decide_router  # noqa: E402

app.include_router(resolve_router)
app.include_router(decide_router)  # POST /api/decide, the shared decision endpoint (51-decide-cheaply.py)
from walk_the_voice_index import router as place_router  # noqa: E402

app.include_router(place_router)  # POST /api/decide/place, a spoken description to a place in the voice index (53)
from resolve_route_ends import router as route_ends_router  # noqa: E402

app.include_router(route_ends_router)  # POST /api/decide/route, paired ground endpoints
from keep_the_voice_log import router as voice_log_router  # noqa: E402

app.include_router(voice_log_router)  # POST /api/voice/log, what was said and what the app did with it (54); read only with the key


def identity(request: Request, voter: str | None) -> tuple[str, str]:
    if not voter or len(voter) < 8 or len(voter) > 128:
        raise HTTPException(400, "X-Voter-Id header required")
    ip = client_ip(request.scope)  # behind the proxy, the address it forwards (49-hold-back-a-flood.py)
    device = hash_id(voter)
    store = store_of(request)
    header = request.headers.get("authorization")
    if header:
        import sign_in_with_city_edit as auth
        user = auth.session_user(store, header[7:], now_ms()) if header.startswith("Bearer ") else None
        if user is None:
            raise HTTPException(401, "session ended")
        device = user["id"]
    else:
        import issue_device_ids as ids
        if ids.required() and not ids.valid(request.headers.get("x-device-token"), device):
            raise HTTPException(401, "device credential required")
        if store.user_state(device, now_ms())["kind"] == "account":
            raise HTTPException(401, "signed in elsewhere: sign in again")
    return device, hash_id("ip:" + ip)


def now_ms() -> int:
    return int(time.time() * 1000)


# The smallest and largest size each type may be given: the one table the page clamps with (10-define-proposal-types.ts).
SIZES = json.loads((HERE / "proposal-sizes.json").read_text())
SIZE_SLACK = 1e-6  # the page rounds nothing: a clamp to 2.4 may arrive as 2.4000000001


def check_size(sub: SubmissionIn, held: dict | None = None) -> None:
    """A size being set lies within its type's limits (the smallest is for the longer side); 422 names the type and the limits. A type with no row, or a row for
    the other kind (a named path resolved to a place's type), keeps the general check, and so does a park area's API
    (its page gives its types their own sizes). `held` is the row this write starts from (the stored one on a PUT, the
    source on a fork, the saved one on a retry): a size equal to the one it holds, for the same type, passes whatever the
    limits say, so a proposal from before the limits can still be moved, turned and noted. Nothing stored is changed."""
    if os.environ.get("EXIT12N_AREA"):
        return
    row = SIZES["types"].get(sub.typeId)
    if not row or row["kind"] != sub.kind:
        return
    same_type = held is not None and held.get("typeId") == sub.typeId and held.get("kind") == sub.kind
    # the type's smallest size is for its longer side: a bench 1.8 m long is 0.6 m deep, a court 24 m long is 11 m wide.
    # The shorter side of a rectangle keeps the kind's general smallest; the largest holds for both.
    longest = max(sub.widthM, sub.lengthM or 0)
    for name in ("widthM", "lengthM"):
        size = getattr(sub, name)
        if size is None:
            continue
        if same_type and held.get(name) is not None and abs(held[name] - size) <= SIZE_SLACK:
            continue
        one_size = row["min"] == row["max"]  # a signal pole, a drinking fountain: that size both ways
        least = row["min"] if size >= longest or one_size else min(row["min"], SIZES["kinds"][sub.kind]["min"])
        if not least - SIZE_SLACK <= size <= row["max"] + SIZE_SLACK:
            raise HTTPException(422, f"{sub.typeId}: {name} {size:g} is outside {least:g} to {row['max']:g} m")


CHANGE = re.compile(r"^(?:(remove)-(tree|court|playground|plaza|path|road|building)|(move)-(tree|court|playground|plaza|path))$")


def check_change(sub: SubmissionIn) -> None:
    """A remove-<kind> or move-<kind> names the thing it is about, of that kind, with an id of that kind's shape, and sits on it;
    a move also says where the thing stands today (on it); every other type carries neither block."""
    m = CHANGE.match(sub.typeId)
    if not m:
        if sub.existing is not None or sub.from_ is not None:
            raise HTTPException(400, "only a remove-<kind> or move-<kind> proposal is about something that is there")
        return
    action, kind = (m.group(1), m.group(2)) if m.group(1) else (m.group(3), m.group(4))
    ex = sub.existing
    if ex is None:
        raise HTTPException(400, f"{sub.typeId} needs the thing it is about (existing)")
    if ex.kind != kind:
        raise HTTPException(400, f"{sub.typeId} is about a {kind}, not a {ex.kind}")
    if not re.fullmatch(EXISTING_ID[kind], ex.id):
        raise HTTPException(400, f"not the id of a {kind}: {ex.id}")
    if (sub.kind == "line") != (kind in LINE_KINDS):
        raise HTTPException(400, "a change to a walk path or a road is a line; to anything else, a point")
    near = lambda p: math.hypot(p[0] - ex.footprint.x, p[1] - ex.footprint.y) <= max(1.0, ex.footprint.radiusM)  # noqa: E731
    if action == "remove":
        if sub.from_ is not None:
            raise HTTPException(400, "a removal has no from")
        if kind not in LINE_KINDS and not near(sub.coords[0]):
            raise HTTPException(400, "a removal sits where the thing is")
    else:
        if sub.from_ is None:
            raise HTTPException(400, f"{sub.typeId} says where the thing stands today (from)")
        if not near(sub.from_):
            raise HTTPException(400, "from is where the thing stands today")


_left_out: set[str] = set()


def validated(rows: list[dict]) -> list[tuple[dict, SubmissionOut]]:
    """The rows the client's schema accepts, each with its model. A row that fails (geometry from before the checks
    above) is left out, logged once by id, and kept in the database with its votes: one bad row never blanks the feed."""
    out = []
    for r in rows:
        try:
            out.append((r, SubmissionOut.model_validate(r)))
        except ValidationError as e:
            if r.get("id") not in _left_out:
                _left_out.add(r.get("id"))
                log.warning("votes: submission %s left out of the feed, it fails the schema: %s", r.get("id"), str(e).splitlines()[0])
    return out


def healthy(rows: list[dict]) -> list[dict]:
    """The rows the client's schema accepts (see `validated`)."""
    return [r for r, _ in validated(rows)]


FEED = TypeAdapter(list[SubmissionOut])


def feed_bytes(store: Store) -> bytes:
    """The feed as FastAPI answered it with response_model=list[SubmissionOut] (pydantic's dump_json, by alias), from
    one validation per row instead of two."""
    return FEED.dump_json([m for _, m in validated(store.list_submissions())], by_alias=True)


def changed_here(request: Request) -> None:
    """A write here has committed: the kept feed is out of date."""
    request.app.state.feed.drop()
    request.app.state.joint_feed.drop()


REPLAYED = ("kind", "typeId", "widthM", "lengthM", "shape", "color", "coords", "waypoints", "note", "rotationDeg", "label", "forkedFrom", "existing", "from")


def same_drawing(saved: dict, sent: dict) -> bool:
    """Whether what was sent is the drawing already saved (tuples and lists alike): a retry, not a second drawing with that id."""
    plain = lambda v: json.loads(json.dumps(v))  # noqa: E731
    return all(plain(saved.get(k)) == plain(sent.get(k)) for k in REPLAYED)


def name_of(store: Store, device: str) -> str | None:
    """The author's name as they gave it (48-know-the-people.py), not a header: a header cannot carry "José". A lookup
    that fails after the drawing is committed is logged, never the route's error."""
    try:
        person = row_of(store, device)
    except Exception as e:  # noqa: BLE001 - whatever the people table does, the drawing is saved
        log.warning("votes: no name for a saved drawing (%s)", e)
        return None
    return person["name"] if person else None


@app.get("/healthz")
@app.get("/health")
@app.get("/api/health")
def healthz(request: Request, response: Response) -> dict:
    """For the host's health check: the store answers (and whether this request
    came through the shield with the secret the API holds: the deploy asks that before it locks the API), which
    build this is, which bundle of files it runs (the fast lane asks that before it moves traffic), and whether the voice
    log is on here."""
    store = store_of(request)
    store.ping()
    response.headers["X-Exit12n-Build"] = BUILD
    response.headers["X-Exit12n-Revision"] = os.environ.get("K_REVISION", "")
    import sign_in_with_city_edit as auth
    return {"accounts": auth.accounts_mode(), "ok": True, "store": store.kind, "proxied": bool(request.scope.get(PROXIED)), "build": BUILD, "bundle": BUNDLE, "voiceLog": VOICE_LOG}


@app.get("/api/submissions", response_model=list[SubmissionOut])
def list_submissions(request: Request) -> Response:
    store = store_of(request)
    if request.headers.get("authorization") or request.headers.get("x-voter-id"):
        identity(request, request.headers.get("x-voter-id"))
    return Response(request.app.state.feed.get(lambda: feed_bytes(store)), media_type="application/json")


@app.get("/api/me", response_model=MeOut)
def me(request: Request, x_voter_id: str | None = Header(default=None)) -> dict:
    device, ip = identity(request, x_voter_id)
    user = store_of(request).user_state(device, now_ms())
    person = row_of(store_of(request), device)
    import sign_in_with_city_edit as auth
    signed = user["kind"] == "account"
    return {"authorId": device, "countingId": ip if COUNT_IDENTITY == "ip" else device, "userId": device,
            "phase": user["placements"], "placements": user["placements"], "placementIds": user["placementIds"], "signedIn": signed, "name": person["name"] if person else None,
            "admin": auth.is_admin(user), "email": user.get("email") if signed else None, "votes": store_of(request).votes_cast(device)}


@app.post("/api/submissions", status_code=201, response_model=SubmissionOut)
def add_submission(sub: SubmissionIn, request: Request, x_voter_id: str | None = Header(default=None)) -> dict:
    """Save a new drawing with its author's + in the same write; a fork names a drawing that exists. The same author
    sending the same drawing again (a retry whose first answer was lost) gets it back as saved; another payload under
    that id, or another author, is a conflict."""
    device, ip = identity(request, x_voter_id)
    store = store_of(request)
    check_change(sub)
    if sub.forkedFrom is not None and store.author_of(sub.forkedFrom) is None:
        raise HTTPException(400, "forkedFrom names no drawing")
    # the row this one starts from: itself when this is a retry of a saved drawing, else the drawing it was forked from
    check_size(sub, store.get_submission(sub.id) or (store.get_submission(sub.forkedFrom) if sub.forkedFrom else None))
    row = sub.model_dump(by_alias=True)
    try:
        saved = store.add_submission(row, device, ip, now_ms())
    except Exists:
        saved = store.get_submission(sub.id)
        if saved is None or saved["authorId"] != device or not same_drawing(saved, row):
            raise HTTPException(409, "id exists") from None
        return saved  # already placed and announced
    changed_here(request)
    announce(request, placed(saved, name_of(store, device)))
    return saved


@app.put("/api/submissions/{sid}", response_model=SubmissionOut)
def update_submission(sid: str, sub: SubmissionIn, request: Request, x_voter_id: str | None = Header(default=None)) -> dict:
    device, _ = identity(request, x_voter_id)
    check_change(sub)
    check_size(sub, store_of(request).get_submission(sid))  # only a size that differs from the stored one is measured
    try:  # who may change it is settled on the row held for the write, never on a read before it
        saved = store_of(request).update_submission(sid, sub.model_dump(by_alias=True), now_ms(), device)
    except Missing:
        raise HTTPException(404, "unknown submission") from None
    except NotYours:
        raise HTTPException(403, "not yours") from None
    except Voted:
        raise HTTPException(409, "others have voted; save a new proposal") from None
    changed_here(request)
    announce(request, {"t": "changed", "kind": "submission", "id": sid})
    return saved


@app.delete("/api/submissions/{sid}", status_code=204)
def delete_submission(sid: str, request: Request, x_voter_id: str | None = Header(default=None)) -> None:
    device, _ = identity(request, x_voter_id)
    try:
        if not store_of(request).delete_submission(sid, device):
            raise HTTPException(404, "unknown submission")
    except NotYours:
        raise HTTPException(403, "not yours") from None
    if os.environ.get("EXIT12N_AREA"):  # a park area keeps photos with its drawings; Exit 12N has none, and needs no Pillow
        photos(request).delete(sid)
    changed_here(request)
    announce(request, {"t": "changed", "kind": "deleted", "id": sid})


@app.post("/api/submissions/{sid}/vote", response_model=SubmissionOut)
def vote(sid: str, v: VoteIn, request: Request, x_voter_id: str | None = Header(default=None)) -> dict:
    device, ip = identity(request, x_voter_id)
    try:
        saved = store_of(request).cast_vote(sid, device, ip, v.dir, now_ms())
    except Missing:
        raise HTTPException(404, "unknown submission") from None
    changed_here(request)
    announce(request, {"t": "changed", "kind": "vote", "id": sid})
    return saved


class InsteadIn(BaseModel):
    target: str = Field(min_length=1, max_length=64)


class InsteadOut(BaseModel):
    mine: SubmissionOut
    target: SubmissionOut


def instead_write(request: Request, voter: str | None, mine: str, target: str, undo: bool) -> dict:
    user, ip = identity(request, voter)
    store = store_of(request)
    try:
        pair = (store.undo_instead if undo else store.take_instead)(mine, target, user, ip, now_ms())
    except Missing:
        raise HTTPException(404, "unknown submission") from None
    except Conflict as e:
        raise HTTPException(409, str(e)) from None
    except DifferentType:
        raise HTTPException(400, "types differ") from None
    changed_here(request)
    announce(request, {"t": "changed", "kind": "instead", "id": mine})
    return pair


@app.post("/api/submissions/{mine}/instead", response_model=InsteadOut)
def take_instead(mine: str, body: InsteadIn, request: Request, x_voter_id: str | None = Header(default=None)) -> dict:
    return instead_write(request, x_voter_id, mine, body.target, False)


@app.delete("/api/submissions/{mine}/instead", response_model=InsteadOut)
def undo_instead(mine: str, target: str, request: Request, x_voter_id: str | None = Header(default=None)) -> dict:
    return instead_write(request, x_voter_id, mine, target, True)


# ── photos: one a drawing (a ponding report's), local, cleaned of all metadata (42-keep-the-photos.py) ──
PHOTO_DECODES = asyncio.Semaphore(2)


def photos(request: Request):
    """The shelf, opened when a photo route is called: the rest of the API needs neither the module nor Pillow."""
    if request.app.state.photos is None:
        from keep_the_photos import shelf_from_store  # noqa: PLC0415
        request.app.state.photos = shelf_from_store(store_of(request))
    return request.app.state.photos


def photos_here() -> None:
    """Photos are a park area's: on Exit 12N (no EXIT12N_AREA) these routes answer 404, as if they were not there."""
    if not os.environ.get("EXIT12N_AREA"):
        raise HTTPException(404, "not found")


@app.get("/api/photos")
def which_have_photos(request: Request) -> dict:
    """The ids of the drawings that have a photo, so the page asks for no photo that is not there."""
    photos_here()
    return {"ids": photos(request).ids()}


@app.put("/api/submissions/{sid}/photo", status_code=204)
async def put_photo(sid: str, request: Request, x_voter_id: str | None = Header(default=None)) -> None:
    """Keep the photo in the body (a JPEG, PNG or WebP of at most 1.5 MB) as the drawing's one; its author only."""
    photos_here()
    from keep_the_photos import ID, MAX_UPLOAD_BYTES, NotAPicture  # noqa: PLC0415
    device, _ = identity(request, x_voter_id)
    author = store_of(request).author_of(sid)
    if author is None or not ID.fullmatch(sid):
        raise HTTPException(404, "unknown submission")
    if author != device:
        raise HTTPException(403, "not yours")
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "photo too big")
    body = bytearray()
    async for chunk in request.stream():  # counted as it arrives: a body that outruns its header is cut off, not held
        body += chunk
        if len(body) > MAX_UPLOAD_BYTES:
            raise HTTPException(413, "photo too big")
    try:
        async with PHOTO_DECODES:  # two decodes at a time at most; each runs on a worker thread, so the event loop (every socket) is never held
            await run_in_threadpool(photos(request).save, sid, bytes(body))
    except NotAPicture as e:
        raise HTTPException(415, f"a JPEG, PNG or WebP photo, please ({e})") from None
    changed_here(request)
    announce(request, {"t": "changed", "kind": "photo", "id": sid})


@app.get("/api/submissions/{sid}/photo")
def get_photo(sid: str, request: Request) -> Response:
    photos_here()
    data = photos(request).read(sid)
    if data is None:
        raise HTTPException(404, "no photo")
    etag = '"' + hashlib.sha1(data).hexdigest()[:20] + '"'
    headers = {"ETag": etag, "Cache-Control": "private, max-age=60", "X-Content-Type-Options": "nosniff"}  # a changed photo is a new ETag (and the page's ?v=)
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers=headers)
    return Response(data, media_type="image/jpeg", headers=headers)


# ── export: the workshop's spatial data as GeoJSON (WGS84) ───────────────
M_PER_DEG_LAT = 111_320.0


def _origin() -> tuple[float, float]:
    """The local-metre origin: from the fetched grid's metadata (the area's own, when EXIT12N_AREA names one), else the environment."""
    meta = HERE.parent / "10-fetch-the-ground" / "data" / os.environ.get("EXIT12N_AREA", "").strip() / "heights.json"
    try:
        o = json.loads(meta.read_text())["origin"]
        return float(o["lat"]), float(o["lon"])
    except (OSError, KeyError, ValueError):
        return float(os.environ.get("EXIT12N_CENTER_LAT", 40.81765)), float(os.environ.get("EXIT12N_CENTER_LON", -73.961037))


def to_lon_lat(xyz: list, origin: tuple[float, float]) -> list[float]:
    lat0, lon0 = origin
    return [round(lon0 + xyz[0] / (M_PER_DEG_LAT * math.cos(math.radians(lat0))), 7), round(lat0 + xyz[1] / M_PER_DEG_LAT, 7), round(float(xyz[2]), 2)]


@app.get("/api/export.geojson")
def export_geojson(request: Request) -> dict:
    """Every submission with its votes, as a GeoJSON FeatureCollection in lon/lat (QGIS-ready)."""
    origin = _origin()
    subs = healthy(store_of(request).list_submissions())
    features = []
    for s in subs:
        coords = [to_lon_lat(c, origin) for c in s["coords"]]
        geometry = {"type": "Point", "coordinates": coords[0]} if s["kind"] == "point" else {"type": "LineString", "coordinates": coords}
        up = sum(1 for v in s["votes"] if v["dir"] == 1)
        down = sum(1 for v in s["votes"] if v["dir"] == -1)
        props = {k: s.get(k) for k in ("id", "kind", "typeId", "widthM", "lengthM", "shape", "color", "note", "label", "rotationDeg", "authorId", "createdAt", "existing", "from")}
        props.update({"up": up, "down": down, "net": up - down})
        features.append({"type": "Feature", "geometry": geometry, "properties": props})
    return {"type": "FeatureCollection", "features": features, "crs": {"type": "name", "properties": {"name": "EPSG:4326"}}}
