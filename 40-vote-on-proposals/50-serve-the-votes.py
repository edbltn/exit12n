"""Submissions and votes behind a small FastAPI app, kept by 45-keep-the-votes.py: SQLite locally,
Postgres when EXIT12N_DATABASE_URL is set. Pages on other origins may call it when
EXIT12N_ALLOWED_ORIGINS lists them (default: any localhost port); /healthz answers the host, and
/api/health answers the same where the host keeps /healthz for itself (Cloud Run does). Every
saved drawing, edit and vote is announced on the live socket (55-share-the-presence.py, /api/live),
so open pages refetch at once and see the placement's effect.

Identity follows City Edit's split (server/vote_identity.py, borrowed as a
pattern, see BORROWED.md): the browser sends its localStorage voter id in the
X-Voter-Id header; the server stores only its sha256 (the STORAGE identity,
which owns rows) and, separately, an ip hash (the COUNTING identity City Edit
collapses onto in production). Locally every request is 127.0.0.1, so the
counting identity defaults to the device hash; VOTE_COUNT_IDENTITY=ip switches.

Run:  .venv/bin/python -m uvicorn serve_the_votes:app --app-dir 40-vote-on-proposals --port 5112
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import re
import time
from pathlib import Path
from typing import Literal

from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from keep_the_votes import Exists, Missing, Store, open_store
from share_the_presence import Hub, announce, bus_for, placed, router as live_router

HERE = Path(__file__).resolve().parent
COUNT_IDENTITY: Literal["device", "ip"] = "ip" if os.environ.get("VOTE_COUNT_IDENTITY", "device") == "ip" else "device"
IDENTITY_SALT = os.environ.get("VOTE_IDENTITY_SALT", "exit12n-local")
# Which pages may call the API from another origin (a comma-separated list); by default any localhost port.
ALLOWED_ORIGINS = [o.strip() for o in os.environ.get("EXIT12N_ALLOWED_ORIGINS", "").split(",") if o.strip()]
LOCALHOST = r"https?://(localhost|127\.0\.0\.1)(:\d+)?"


def hash_id(raw: str) -> str:
    return hashlib.sha256((IDENTITY_SALT + ":" + raw).encode()).hexdigest()[:32]


XYZ = tuple[float, float, float]


class SubmissionIn(BaseModel):
    id: str = Field(min_length=8, max_length=64)
    kind: Literal["point", "line"]
    typeId: str = Field(min_length=1, max_length=64)
    widthM: float = Field(gt=0, le=100)
    shape: Literal["circle", "square"] | None = None
    color: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    coords: list[XYZ] = Field(min_length=1, max_length=20000)
    waypoints: list[XYZ] | None = None
    createdAt: int | None = None
    note: str | None = Field(default=None, max_length=500)
    rotationDeg: float | None = Field(default=None, ge=-360, le=360)
    label: str | None = Field(default=None, max_length=60)
    # someone else's drawing this one was made from by changing it (a fork); set on its POST only
    forkedFrom: str | None = Field(default=None, min_length=8, max_length=64)


class VoteOut(BaseModel):
    voterId: str
    dir: Literal[1, -1]


class SubmissionOut(BaseModel):
    """What every submission route answers (40-store-through-the-api.ts parses it with zod)."""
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
    note: str | None
    rotationDeg: float | None = None
    label: str | None = None
    # Someone besides the author has voted on it (by device, right under VOTE_COUNT_IDENTITY=ip too); the author may still change it.
    othersVoted: bool = False
    forkedFrom: str | None = None


class VoteIn(BaseModel):
    dir: Literal[1, -1, 0]


class MeOut(BaseModel):
    authorId: str
    countingId: str


app = FastAPI(title="exit12n votes", docs_url=None, redoc_url=None)
app.state.store = open_store(COUNT_IDENTITY)
app.add_middleware(CORSMiddleware, allow_origins=ALLOWED_ORIGINS, allow_origin_regex=None if ALLOWED_ORIGINS else LOCALHOST,
                   allow_methods=["GET", "POST", "PUT", "DELETE"], allow_headers=["Content-Type", "X-Voter-Id", "X-Voter-Name"])


def origin_ok(origin: str | None) -> bool:
    """The live socket answers the pages CORS lets in (a client with no Origin is not a browser page)."""
    if origin is None:
        return True
    return origin in ALLOWED_ORIGINS if ALLOWED_ORIGINS else re.fullmatch(LOCALHOST, origin) is not None


app.state.live = Hub(bus_for(os.environ.get("EXIT12N_DATABASE_URL")), origin_ok)
app.include_router(live_router)


def store_of(request: Request) -> Store:
    return request.app.state.store


# Step 60 (Tales descriptions per hotspot) mounts its routes here so the app has one API; it lives in
# 60-describe-hotspots on the PYTHONPATH and keeps its rows in the same store.
from describe_hotspots import router as describe_router, tales_enabled  # noqa: E402

app.include_router(describe_router)

from know_the_people import router as people_router, row_of  # noqa: E402

app.include_router(people_router)
from resolve_the_type import router as resolve_router  # noqa: E402

app.include_router(resolve_router)


def identity(request: Request, voter: str | None) -> tuple[str, str]:
    if not voter or len(voter) < 8 or len(voter) > 128:
        raise HTTPException(400, "X-Voter-Id header required")
    ip = request.client.host if request.client else "0.0.0.0"
    return hash_id(voter), hash_id("ip:" + ip)


def require_author(store: Store, sid: str, device: str) -> None:
    author = store.author_of(sid)
    if author is None:
        raise HTTPException(404, "unknown submission")
    if author != device:
        raise HTTPException(403, "not yours")


def now_ms() -> int:
    return int(time.time() * 1000)


@app.get("/healthz")
@app.get("/api/health")
def healthz(request: Request) -> dict:
    """For the host's health check: the store answers (and whether Tales rooms open here)."""
    store = store_of(request)
    store.ping()
    return {"ok": True, "store": store.kind, "tales": tales_enabled()}


@app.get("/api/submissions", response_model=list[SubmissionOut])
def list_submissions(request: Request) -> list[dict]:
    return store_of(request).list_submissions()


@app.get("/api/me", response_model=MeOut)
def me(request: Request, x_voter_id: str | None = Header(default=None)) -> dict:
    device, ip = identity(request, x_voter_id)
    return {"authorId": device, "countingId": ip if COUNT_IDENTITY == "ip" else device}


@app.post("/api/submissions", status_code=201, response_model=SubmissionOut)
def add_submission(sub: SubmissionIn, request: Request, x_voter_id: str | None = Header(default=None)) -> dict:
    """Save a new drawing with its author's + in the same write; a fork names a drawing that exists."""
    device, ip = identity(request, x_voter_id)
    store = store_of(request)
    if sub.forkedFrom is not None and store.author_of(sub.forkedFrom) is None:
        raise HTTPException(400, "forkedFrom names no drawing")
    try:
        saved = store.add_submission(sub.model_dump(), device, ip, now_ms())
    except Exists:
        raise HTTPException(409, "id exists") from None
    # the author's name as they gave it (48-know-the-people.py), not a header: a header cannot carry "José"
    person = row_of(store, device)
    announce(request, placed(saved, person["name"] if person else None))
    return saved


@app.put("/api/submissions/{sid}", response_model=SubmissionOut)
def update_submission(sid: str, sub: SubmissionIn, request: Request, x_voter_id: str | None = Header(default=None)) -> dict:
    device, _ = identity(request, x_voter_id)
    store = store_of(request)
    require_author(store, sid, device)
    saved = store.update_submission(sid, sub.model_dump(), now_ms())
    announce(request, {"t": "changed", "kind": "submission", "id": sid})
    return saved


@app.delete("/api/submissions/{sid}", status_code=204)
def delete_submission(sid: str, request: Request, x_voter_id: str | None = Header(default=None)) -> None:
    device, _ = identity(request, x_voter_id)
    store = store_of(request)
    require_author(store, sid, device)
    store.delete_submission(sid)
    announce(request, {"t": "changed", "kind": "deleted", "id": sid})


@app.post("/api/submissions/{sid}/vote", response_model=SubmissionOut)
def vote(sid: str, v: VoteIn, request: Request, x_voter_id: str | None = Header(default=None)) -> dict:
    device, ip = identity(request, x_voter_id)
    try:
        saved = store_of(request).cast_vote(sid, device, ip, v.dir, now_ms())
    except Missing:
        raise HTTPException(404, "unknown submission") from None
    announce(request, {"t": "changed", "kind": "vote", "id": sid})
    return saved


# ── export: the workshop's spatial data as GeoJSON (WGS84) ───────────────
M_PER_DEG_LAT = 111_320.0


def _origin() -> tuple[float, float]:
    """The local-metre origin: from the fetched grid's metadata, else the environment."""
    meta = HERE.parent / "10-fetch-the-ground" / "data" / "heights.json"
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
    subs = store_of(request).list_submissions()
    features = []
    for s in subs:
        coords = [to_lon_lat(c, origin) for c in s["coords"]]
        geometry = {"type": "Point", "coordinates": coords[0]} if s["kind"] == "point" else {"type": "LineString", "coordinates": coords}
        up = sum(1 for v in s["votes"] if v["dir"] == 1)
        down = sum(1 for v in s["votes"] if v["dir"] == -1)
        props = {k: s.get(k) for k in ("id", "kind", "typeId", "widthM", "shape", "color", "note", "label", "rotationDeg", "authorId", "createdAt")}
        props.update({"up": up, "down": down, "net": up - down})
        features.append({"type": "Feature", "geometry": geometry, "properties": props})
    return {"type": "FeatureCollection", "features": features, "crs": {"type": "name", "properties": {"name": "EPSG:4326"}}}
