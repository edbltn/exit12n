"""Keep what was said to the map: one row a line heard (or typed), sent by the page when the turn ends
(65-speak-to-the-map/35-record-each-turn.ts), so that "voice did not work for this" can be looked up: what the phone
heard, what the voice index and the decision endpoint made of it, what the app did, how long each step took, and which
build of the page and of the API were running.

The log is off unless the environment turns it on (EXIT12N_VOICE_LOG=on: Riverside, staging and production); where it is off both
routes answer 404, nothing is kept, and /api/health says so.

POST /api/voice/log takes writes only, from the pages the API allows (the same Origin rule as /api/decide). The body is
capped as it streams (MAX_BODY_BYTES), every field has a cap and a shape, and a field the record does not have is
dropped, so no audio, no position and nothing else can ride along. The address is used to count (a limit per device id
per minute and per day, and one per address per minute) and is never stored, hashed or not. The same turn sent again by its own device
replaces its row (its Confirm tapped later, or a retry from the page's queue).

GET /api/voice/log answers only a caller that sends the key in X-Voice-Log-Key (VOICE_LOG_READ_KEY, from Secret
Manager; 65-speak-to-the-map/80-read-the-voice-log.py reads it there) and sends no Origin: with no key set, a wrong
key, or from a page, it is 404 as if it were not there. The table is `voice_log` (schema-changes/98). Rows older than
KEEP_DAYS are deleted (once an hour, and every SWEEP_EVERY_ROWS rows) and are never shown; MAX_ROWS is the table's ceiling,
held to within one sweep's worth of rows.
"""
from __future__ import annotations

import hmac
import json
import os
import threading
import time
from typing import Annotated, Any, Callable, Literal

from fastapi import APIRouter, HTTPException, Query, Request, Response
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from decide_cheaply import Window, caller_allowed
from hold_back_a_flood import limit_address

MAX_BODY_BYTES = 8_192
KEEP_DAYS = 90
SWEEP_EVERY_MS = 3_600_000
SWEEP_EVERY_ROWS = 500  # and after this many rows, whatever the hour: a flood does not get an hour's run at the table
MAX_ROWS = 200_000
PER_DEVICE_PER_MIN = int(os.environ.get("VOICE_LOG_PER_DEVICE_PER_MIN", "30"))
PER_ADDRESS_PER_MIN = int(os.environ.get("VOICE_LOG_PER_ADDRESS_PER_MIN", "120"))
PER_DEVICE_PER_DAY = int(os.environ.get("VOICE_LOG_PER_DEVICE_PER_DAY", "500"))
MAX_READ = 500
DAY_MS = 86_400_000

router = APIRouter(prefix="/api")


def is_on(env: Any = os.environ) -> bool:
    """Whether this environment keeps a voice log: only where the deploy says EXIT12N_VOICE_LOG=on (Riverside,
    staging and production; 70-deploy-the-prototype). Everywhere else both routes answer 404 and nothing is kept; the table may exist."""
    return env.get("EXIT12N_VOICE_LOG", "") == "on"

Id = Field(pattern=r"^[A-Za-z0-9][A-Za-z0-9_-]{11,63}$")  # a random id the page made: a turn's, a page load's, a device's
By = Literal["cache", "local", "model", "fallback", "offline"]
Ms = Field(default=None, ge=0, le=3_600_000, allow_inf_nan=False)
Unit = Field(ge=0, le=1, allow_inf_nan=False)
Line = Annotated[str, Field(max_length=200)]


class Part(BaseModel):
    model_config = ConfigDict(extra="ignore")  # a field this API does not know is dropped, never stored


class Recognizer(Part):
    """What the browser's speech recognition handed the page."""
    lang: str = Field(max_length=35)
    final: str = Field(max_length=500)
    interim: list[Line] = Field(default_factory=list, max_length=5)  # the last few, oldest first
    confidence: float | None = Field(default=None, ge=0, le=1, allow_inf_nan=False)
    error: str | None = Field(default=None, max_length=40)


class Decided(Part):
    """What POST /api/decide answered (the action's id among the page's choices), or that it did not answer."""
    action: str | None = Field(max_length=120)
    confidence: float = Unit
    by: By
    cached: bool = False
    ms: float | None = Ms  # the round trip, as the page timed it
    serverMs: float | None = Ms  # the endpoint's own time, the model's call in it when it was asked
    error: str | None = Field(default=None, max_length=60)  # timeout, network, http 503, ...


class Candidate(Part):
    id: str = Field(max_length=80)
    label: str = Field(max_length=120)
    score: float = Field(allow_inf_nan=False)


class Placed(Part):
    """What POST /api/decide/place answered: the voice index's entry, how it was found, and what came next."""
    status: Literal["place", "partial", "none"]
    id: str | None = Field(default=None, max_length=80)
    label: str | None = Field(default=None, max_length=120)
    how: Literal["named", "street", "nearest", "walk"] | None = None
    by: By
    confidence: float = Unit
    score: float | None = Field(default=None, allow_inf_nan=False)
    runnersUp: list[Candidate] = Field(default_factory=list, max_length=5)
    ms: float | None = Ms
    serverMs: float | None = Ms
    walked: bool = False  # the model's walk was asked for after the free local steps found nothing
    walkMs: float | None = Ms


class Outcome(Part):
    """What the app did: the action taken and where, or the line it showed instead."""
    did: Literal["done", "asked", "not-understood", "needs-open", "refused", "error", "superseded"]
    kind: str | None = Field(default=None, max_length=20)  # go-place, go-proposal, add, vote, layer, top, first-view
    target: str | None = Field(default=None, max_length=120)  # the place, proposal, type or layer
    name: str | None = Field(default=None, max_length=120)
    at: tuple[int, int] | None = None  # where on the map (local metres), never where the visitor is
    line: str = Field(max_length=200)  # the line shown
    confirm: Literal["pending", "confirmed", "cancelled", "lapsed", "failed"] | None = None
    #: where a new proposal's place came from, never the coordinates (2026-11-16): gps, the map's edge, the view's middle,
    #: a place the voice index found, or beside that place; and whether the words beyond the type became its note
    source: Literal["gps", "edge", "view", "place", "beside"] | None = None
    noted: bool = False


class Timings(Part):
    listen: float | None = Ms
    decide: float | None = Ms
    place: float | None = Ms
    walk: float | None = Ms
    act: float | None = Ms
    total: float | None = Ms


class Viewport(Part):
    w: int = Field(ge=0, le=20_000)
    h: int = Field(ge=0, le=20_000)
    dpr: float = Field(ge=0, le=16, allow_inf_nan=False)


class Record(Part):
    id: str = Id
    clientAt: int = Field(ge=0, le=9_999_999_999_999)
    session: str = Id
    device: str = Id
    label: str | None = Field(default=None, pattern=r"^[a-z0-9][a-z0-9-]{0,31}$")  # the name a device gave itself (?device=)
    area: str = Field(pattern=r"^([a-z0-9][a-z0-9-]{0,63})?$")  # "" is Exit 12N
    clientBuild: str = Field(max_length=80)
    input: Literal["speech", "typed", "injected"]
    recognizer: Recognizer | None = None
    heard: str = Field(max_length=500)
    decide: Decided | None = None
    place: Placed | None = None
    outcome: Outcome
    error: str | None = Field(default=None, max_length=60)
    ms: Timings = Field(default_factory=Timings)
    ua: str = Field(default="", max_length=300)
    viewport: Viewport | None = None
    standalone: bool | None = None  # opened from the home screen
    locationOn: bool | None = None  # whether the page had the visitor's location; never the location


BEYOND = ("model", "cache", "fallback")  # the local match was not sure, so the model was wanted (asked, remembered, or out of reach)


def went_wrong(r: Record) -> bool:
    return bool(r.error) or r.outcome.did in ("not-understood", "needs-open", "refused", "error") or r.outcome.confirm == "failed"


def beyond_index(r: Record) -> bool:
    """Whether what happened hung on the model: its walk was asked for, or the action was not the local match's. A place
    the index found by itself, which the map then went to, did not, whatever the action's answer was beside it."""
    p, d = r.place, r.decide
    if p and p.walked:
        return True
    if p and p.by == "local" and p.status != "none" and r.outcome.target == p.id:
        return False
    return bool(d and d.by in BEYOND)


class DailyWindow:
    """At most `limit` writes per device per UTC day, with quiet days discarded."""
    def __init__(self, limit: int, now_ms: Callable[[], int]) -> None:
        self.limit, self.now_ms, self.seen, self.lock = limit, now_ms, {}, threading.Lock()

    def allow(self, device: str) -> bool:
        day = self.now_ms() // DAY_MS
        with self.lock:
            if len(self.seen) >= 10_000:
                self.seen = {key: count for key, count in self.seen.items() if key[0] >= day}
            key = (day, device)
            if key not in self.seen and len(self.seen) >= 10_000:
                return False
            if self.seen.get(key, 0) >= self.limit:
                return False
            self.seen[key] = self.seen.get(key, 0) + 1
            return True


class VoiceLog:
    """The log in the votes store, with its clock, its limits and its key; one per API process (app.state.voice_log)."""

    def __init__(self, store: Any, now_ms: Callable[[], int] | None = None, read_key: str | None = None, api_build: str | None = None,
                 per_device_per_min: int | None = None, per_address_per_min: int | None = None, per_device_per_day: int | None = None, max_rows: int = MAX_ROWS, on: bool | None = None,
                 sweep_every_rows: int = SWEEP_EVERY_ROWS) -> None:
        self.store = store
        self.on = is_on() if on is None else on
        self.now_ms = now_ms or (lambda: int(time.time() * 1000))
        self.read_key = os.environ.get("VOICE_LOG_READ_KEY", "") if read_key is None else read_key
        self.api_build = os.environ.get("EXIT12N_BUILD", "") if api_build is None else api_build
        self.devices = Window(PER_DEVICE_PER_MIN if per_device_per_min is None else per_device_per_min)
        self.addresses = Window(PER_ADDRESS_PER_MIN if per_address_per_min is None else per_address_per_min)
        self.daily_devices = DailyWindow(PER_DEVICE_PER_DAY if per_device_per_day is None else per_device_per_day, self.now_ms)
        self.max_rows = max_rows
        self.sweep_every_rows = sweep_every_rows
        self._swept_at: int | None = None
        self._since_sweep = 0
        self._lock = threading.Lock()

    def allow(self, device: str, address: str) -> bool:
        return self.addresses.allow(address) and self.devices.allow(device) and self.daily_devices.allow(device)

    def may_read(self, key: str | None) -> bool:
        return bool(self.read_key and key and hmac.compare_digest(key.encode(), self.read_key.encode()))

    def add(self, r: Record) -> None:
        now = self.now_ms()
        kept = {**r.model_dump(), "at": now, "apiBuild": self.api_build}
        q = self.store._q
        with self.store._tx(write=True) as cur:
            # its own device may send a turn again (the Confirm tapped, a queued retry); anyone else's copy of the id changes nothing
            cur.execute(q("INSERT INTO voice_log (id, at, client_at, device, label, session, area, failed, beyond_index, heard, record) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
                          "ON CONFLICT (id) DO UPDATE SET label = excluded.label, failed = excluded.failed, beyond_index = excluded.beyond_index, "
                          "heard = excluded.heard, record = excluded.record WHERE voice_log.device = excluded.device"),
                        (r.id, now, r.clientAt, r.device, r.label, r.session, r.area, int(went_wrong(r)), int(beyond_index(r)), r.heard, json.dumps(kept, separators=(",", ":"))))
        self.sweep(now)

    def sweep(self, now: int) -> None:
        """Delete the rows past KEEP_DAYS and those beyond the table's ceiling: once an hour, and every SWEEP_EVERY_ROWS rows."""
        with self._lock:
            self._since_sweep += 1
            if self._swept_at is not None and now - self._swept_at < SWEEP_EVERY_MS and self._since_sweep < self.sweep_every_rows:
                return
            self._swept_at, self._since_sweep = now, 0
        q = self.store._q
        with self.store._tx(write=True) as cur:
            cur.execute(q("DELETE FROM voice_log WHERE at < ?"), (now - KEEP_DAYS * DAY_MS,))
            cur.execute(q("DELETE FROM voice_log WHERE at < (SELECT MIN(at) FROM (SELECT at FROM voice_log ORDER BY at DESC LIMIT ?) AS newest)"), (self.max_rows,))

    def read(self, n: int = 20, device: str | None = None, since: int | None = None, until: int | None = None, problems: bool = False) -> list[dict]:
        """The last `n` rows, newest first: of one device (by its label or its id), in a time window (ms), or only the
        ones that failed or went beyond the index to the model. Never a row past its KEEP_DAYS."""
        where, args = ["at >= ?"], [self.now_ms() - KEEP_DAYS * DAY_MS]
        if device:
            where.append("(label = ? OR device = ?)")
            args += [device, device]
        if since is not None:
            where.append("at >= ?")
            args.append(since)
        if until is not None:
            where.append("at <= ?")
            args.append(until)
        if problems:
            where.append("(failed = 1 OR beyond_index = 1)")
        with self.store._tx() as cur:
            cur.execute(self.store._q(f"SELECT record, failed, beyond_index FROM voice_log WHERE {' AND '.join(where)} ORDER BY at DESC, id DESC LIMIT ?"), (*args, n))
            rows = [dict(r) for r in cur.fetchall()]
        return [{**json.loads(r["record"]), "failed": bool(r["failed"]), "beyondIndex": bool(r["beyond_index"])} for r in rows]


def log_of(request: Request) -> VoiceLog:
    v = getattr(request.app.state, "voice_log", None)
    if v is None:
        v = request.app.state.voice_log = VoiceLog(request.app.state.store)
    return v


@router.post("/voice/log", status_code=204)
async def keep_route(request: Request) -> Response:
    if not log_of(request).on:
        raise HTTPException(404, "Not Found")
    if not caller_allowed(request.headers.get("origin"), None):
        raise HTTPException(403, "this caller is not allowed to write the voice log")
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > MAX_BODY_BYTES:
        raise HTTPException(413, f"a voice record is at most {MAX_BODY_BYTES} bytes")
    body = bytearray()
    async for chunk in request.stream():  # counted as it arrives: a body that outruns its header is cut off, not held
        body += chunk
        if len(body) > MAX_BODY_BYTES:
            raise HTTPException(413, f"a voice record is at most {MAX_BODY_BYTES} bytes")
    try:
        record = Record.model_validate_json(bytes(body))
    except ValidationError as e:
        raise HTTPException(422, [{"loc": list(x.get("loc", ())), "msg": x.get("msg"), "type": x.get("type")} for x in e.errors()][:8]) from None
    v = log_of(request)
    if not v.allow(record.device, limit_address(request.scope)[0]):  # the address counts and is forgotten
        raise HTTPException(429, "too many voice records; try again in a minute", headers={"Retry-After": "60"})
    await run_in_threadpool(v.add, record)
    return Response(status_code=204)


@router.get("/voice/log")
async def read_route(request: Request, n: int = Query(default=20, ge=1, le=MAX_READ), device: str | None = Query(default=None, max_length=64),
                     since: int | None = Query(default=None, ge=0), until: int | None = Query(default=None, ge=0), problems: bool = False) -> dict:
    """For the reader script only: the key in its header, and never from a page (a browser sends an Origin; CORS does not
    allow this header either). Anything else is 404, as if there were no such route."""
    v = log_of(request)
    if not v.on or request.headers.get("origin") is not None or not v.may_read(request.headers.get("x-voice-log-key")):
        raise HTTPException(404, "Not Found")
    records = await run_in_threadpool(v.read, n, device, since, until, problems)
    return {"records": records, "apiBuild": v.api_build, "keepDays": KEEP_DAYS}
