"""Share the presence: a WebSocket at /api/live that shows each participant what the others are
placing right now, and tells every open page when a drawing is placed or a submission or vote changes.

Built the way performance-first online games do it: the server is the authority and only relays;
presence travels as small JSON deltas (a ghost at most 4 times a second while someone is placing,
nothing while idle); each page says which part of the board it sees and hears only the ghosts there
(interest management); presence lives in memory only, never in the store. Across Cloud Run
instances the events travel over Postgres LISTEN/NOTIFY (channel `exit12n_live`) when the store is
Postgres; with SQLite there is one process and the fan-out stays in it.

Client → server:  {t:"view", minX, minY, maxX, maxY}          local metres, the page's view plus its margin
                  {t:"ghost", x, y, typeId, label, turn, shape, r}   a placement under way
                  {t:"ghost", gone:true}                        it ended (placed, discarded, put away)
Server → client:  {t:"hello", who}                              the connection's own id
                  {t:"ghost", who, name, typeId, label, x, y, turn, shape, r} | {t:"ghost", who, gone:true}
                  {t:"placed", id, kind, typeId, color, x, y, name}   an author's + saved a drawing
                  {t:"changed", kind:"submission"|"vote"|"deleted", id}
                  {t:"ping"}                                    every 20 s

A connection sending more than 10 messages a second, or one over 1 kB, is closed (1008); one that
cannot keep up with what it is sent is closed too, so a slow page never holds up the others.
"""
from __future__ import annotations

import asyncio
import json
import logging
import math
import re
import secrets
import time
from collections import deque
from dataclasses import dataclass, field
from typing import Any, Awaitable, Callable, Protocol

import anyio.from_thread
from fastapi import APIRouter, Request, WebSocket, WebSocketDisconnect

log = logging.getLogger("exit12n.live")

CHANNEL = "exit12n_live"
MAX_PER_SECOND = 10
MAX_BYTES = 1024
OUTBOX = 256
# A ghost not heard of for this long is dropped (its page resends every 5 s while it places).
GHOST_TTL_S = 15.0
PING_S = 20.0
# Coordinates beyond this many metres from the origin are not on the board.
BOARD_M = 20_000.0
NAME_MAX, LABEL_MAX = 32, 60
ANONYMOUS = "Anonymous"
CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f]")

Msg = dict[str, Any]


def clean_text(raw: object, limit: int, default: str = "") -> str:
    """Trimmed, control characters stripped, at most `limit` characters (HTML is escaped where it is shown)."""
    if not isinstance(raw, str):
        return default
    text = " ".join(CONTROL.sub(" ", raw).split())[:limit].strip()
    return text or default


def clean_name(raw: object) -> str:
    return clean_text(raw, NAME_MAX, ANONYMOUS)


def number(v: object) -> float | None:
    """A finite number on the board, else None."""
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return None
    f = float(v)
    return f if math.isfinite(f) and abs(f) <= BOARD_M else None


@dataclass(frozen=True)
class Rect:
    min_x: float
    min_y: float
    max_x: float
    max_y: float

    def holds(self, x: float, y: float, r: float = 0.0) -> bool:
        """Whether a circle of radius r at (x, y) touches the rectangle."""
        return self.min_x - r <= x <= self.max_x + r and self.min_y - r <= y <= self.max_y + r

    @staticmethod
    def parse(m: Msg) -> Rect | None:
        a, b, c, d = (number(m.get(k)) for k in ("minX", "minY", "maxX", "maxY"))
        if a is None or b is None or c is None or d is None:
            return None
        return Rect(min(a, c), min(b, d), max(a, c), max(b, d))


@dataclass
class Ghost:
    who: str
    name: str
    type_id: str
    label: str
    x: float
    y: float
    turn: int
    shape: str
    r: float
    at: float = 0.0

    def wire(self) -> Msg:
        return {"t": "ghost", "who": self.who, "name": self.name, "typeId": self.type_id, "label": self.label,
                "x": round(self.x, 2), "y": round(self.y, 2), "turn": self.turn, "shape": self.shape, "r": round(self.r, 2)}

    @staticmethod
    def parse(who: str, name: str, m: Msg, now: float) -> Ghost | None:
        x, y, r = number(m.get("x")), number(m.get("y")), number(m.get("r"))
        type_id = clean_text(m.get("typeId"), 64)
        if x is None or y is None or not type_id:
            return None
        turn = number(m.get("turn"))
        shape = m.get("shape") if m.get("shape") in ("circle", "square") else "circle"
        return Ghost(who, name, type_id, clean_text(m.get("label"), LABEL_MAX), x, y, int(round(turn or 0)) % 360, shape,
                     max(0.0, min(r if r is not None else 1.0, 40.0)), now)


def gone(who: str) -> Msg:
    return {"t": "ghost", "who": who, "gone": True}


@dataclass(eq=False)
class Conn:
    """One open page: its name, what it sees, the ghosts it has been shown, and its outgoing queue."""
    who: str
    name: str
    view: Rect | None = None
    shown: set[str] = field(default_factory=set)
    stamps: deque[float] = field(default_factory=deque)
    outbox: asyncio.Queue[str | None] = field(default_factory=lambda: asyncio.Queue(OUTBOX))
    closed: bool = False

    def allow(self, now: float) -> bool:
        """Rate limit: at most MAX_PER_SECOND messages in any second."""
        while self.stamps and now - self.stamps[0] >= 1.0:
            self.stamps.popleft()
        self.stamps.append(now)
        return len(self.stamps) <= MAX_PER_SECOND

    def post(self, msg: Msg) -> None:
        """Queue a message; a page that has fallen OUTBOX messages behind is closed instead."""
        if self.closed:
            return
        try:
            self.outbox.put_nowait(json.dumps(msg, separators=(",", ":")))
        except asyncio.QueueFull:
            log.warning("live: %s cannot keep up, closing it", self.who)
            self.close()

    def close(self) -> None:
        if self.closed:
            return
        self.closed = True
        while not self.outbox.empty():
            self.outbox.get_nowait()
        self.outbox.put_nowait(None)


class Bus(Protocol):
    """How events reach the other instances of the API."""
    async def start(self, deliver: Callable[[Msg], Awaitable[None]]) -> None: ...
    async def send(self, msg: Msg) -> None: ...
    async def stop(self) -> None: ...


class LocalBus:
    """One process (SQLite): nothing beyond it to tell."""
    async def start(self, deliver: Callable[[Msg], Awaitable[None]]) -> None:
        return None

    async def send(self, msg: Msg) -> None:
        return None

    async def stop(self) -> None:
        return None


class PostgresBus:
    """LISTEN/NOTIFY on CHANNEL: one listening connection per instance (only while it has pages open, and
    reconnected if it drops) and one for sending; each instance skips what it sent itself."""

    def __init__(self, dsn: str) -> None:
        self.dsn = dsn
        self.instance = secrets.token_hex(6)
        self._listener: Any = None
        self._sender: Any = None
        self._task: asyncio.Task[None] | None = None
        self._send_lock = asyncio.Lock()

    async def _connect(self) -> Any:
        from psycopg import AsyncConnection
        return await AsyncConnection.connect(self.dsn, autocommit=True)

    async def start(self, deliver: Callable[[Msg], Awaitable[None]]) -> None:
        if self._task is None:
            self._task = asyncio.create_task(self._listen(deliver))

    async def _listen(self, deliver: Callable[[Msg], Awaitable[None]]) -> None:
        wait = 1.0
        while True:
            try:
                self._listener = await self._connect()
                await self._listener.execute(f"LISTEN {CHANNEL}")
                wait = 1.0
                async for n in self._listener.notifies():
                    try:
                        msg = json.loads(n.payload)
                    except ValueError:
                        log.warning("live: unreadable notify %r", n.payload[:80])
                        continue
                    if msg.pop("from", None) != self.instance:
                        await deliver(msg)
            except asyncio.CancelledError:
                raise
            except Exception as e:  # the connection dropped: say so, wait, listen again
                log.warning("live: listening on %s failed (%s); again in %.0f s", CHANNEL, e, wait)
            finally:
                if self._listener is not None:
                    await self._listener.close()
                    self._listener = None
            await asyncio.sleep(wait)
            wait = min(wait * 2, 30.0)

    async def send(self, msg: Msg) -> None:
        payload = json.dumps({**msg, "from": self.instance}, separators=(",", ":"))
        async with self._send_lock:
            for attempt in (1, 2):
                try:
                    if self._sender is None or self._sender.closed:
                        self._sender = await self._connect()
                    await self._sender.execute("SELECT pg_notify(%s, %s)", (CHANNEL, payload))
                    return
                except Exception:
                    self._sender = None
                    if attempt == 2:
                        raise

    async def stop(self) -> None:
        if self._task is not None:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None
        if self._sender is not None:
            await self._sender.close()
            self._sender = None


def bus_for(dsn: str | None) -> Bus:
    return PostgresBus(dsn) if dsn else LocalBus()


class Hub:
    """Every open page on this instance and every ghost on the board (this instance's and the others')."""

    def __init__(self, bus: Bus, origin_ok: Callable[[str | None], bool] = lambda _o: True, ping_s: float = PING_S) -> None:
        self.bus = bus
        self.origin_ok = origin_ok
        self.ping_s = ping_s
        self.conns: dict[str, Conn] = {}
        self.ghosts: dict[str, Ghost] = {}
        self.stats = {"in": 0, "out": 0, "dropped": 0}
        self._ticker: asyncio.Task[None] | None = None
        self._started = False

    async def _ensure_started(self) -> None:
        if self._started:
            return
        self._started = True
        await self.bus.start(self._deliver)
        self._ticker = asyncio.create_task(self._tick())

    async def _tick(self) -> None:
        while True:
            await asyncio.sleep(self.ping_s)
            self.sweep(time.monotonic())
            for c in list(self.conns.values()):
                c.post({"t": "ping"})

    async def stop(self) -> None:
        if self._ticker is not None:
            self._ticker.cancel()
            self._ticker = None
        await self.bus.stop()
        self._started = False

    # ── pages ──────────────────────────────────────────────────────────
    async def join(self, conn: Conn) -> None:
        await self._ensure_started()
        self.conns[conn.who] = conn
        conn.post({"t": "hello", "who": conn.who})

    async def leave(self, conn: Conn) -> None:
        conn.close()
        self.conns.pop(conn.who, None)
        if self.ghosts.pop(conn.who, None) is not None:
            self._fan(gone(conn.who), conn.who, None)
            await self._send(gone(conn.who))

    async def receive(self, conn: Conn, raw: str, now: float | None = None) -> bool:
        """Handle one message from a page; False when the page must be dropped (too fast, too big)."""
        now = time.monotonic() if now is None else now
        self.stats["in"] += 1
        if not conn.allow(now) or len(raw) > MAX_BYTES:
            self.stats["dropped"] += 1
            return False
        try:
            m = json.loads(raw)
        except ValueError:
            return True
        if not isinstance(m, dict):
            return True
        if m.get("t") == "view":
            rect = Rect.parse(m)
            if rect is not None:
                self._set_view(conn, rect)
        elif m.get("t") == "ghost":
            if m.get("gone"):
                if self.ghosts.pop(conn.who, None) is not None:
                    self._fan(gone(conn.who), conn.who, None)
                    await self._send(gone(conn.who))
            else:
                g = Ghost.parse(conn.who, conn.name, m, now)
                if g is not None:
                    self.ghosts[conn.who] = g
                    self._fan(g.wire(), conn.who, g)
                    await self._send(g.wire())
        return True

    def _set_view(self, conn: Conn, rect: Rect) -> None:
        """A page looked elsewhere: show it the ghosts now in view, take away the ones that left it."""
        conn.view = rect
        for who, g in self.ghosts.items():
            if who == conn.who:
                continue
            inside = rect.holds(g.x, g.y, g.r)
            if inside and who not in conn.shown:
                conn.shown.add(who)
                self._post(conn, g.wire())
            elif not inside and who in conn.shown:
                conn.shown.discard(who)
                self._post(conn, gone(who))

    # ── fan-out ────────────────────────────────────────────────────────
    def _post(self, conn: Conn, msg: Msg) -> None:
        self.stats["out"] += 1
        conn.post(msg)

    def _fan(self, msg: Msg, who: str, g: Ghost | None) -> None:
        """A ghost (or its going) to every other page that sees it, or saw it until now (interest management)."""
        for c in self.conns.values():
            if c.who == who:
                continue
            if g is not None and c.view is not None and c.view.holds(g.x, g.y, g.r):
                c.shown.add(who)
                self._post(c, msg)
            elif who in c.shown:
                c.shown.discard(who)
                self._post(c, gone(who))

    async def _send(self, msg: Msg) -> None:
        try:
            await self.bus.send(msg)
        except Exception as e:  # the other instances miss this one; the pages' poll still catches up
            log.warning("live: could not tell the other instances (%s)", e)

    async def _deliver(self, msg: Msg) -> None:
        """An event from another instance."""
        if msg.get("t") == "ghost":
            who = str(msg.get("who", ""))
            if msg.get("gone"):
                if self.ghosts.pop(who, None) is not None:
                    self._fan(gone(who), who, None)
                return
            g = Ghost.parse(who, clean_name(msg.get("name")), msg, time.monotonic())
            if g is not None:
                self.ghosts[who] = g
                self._fan(g.wire(), who, g)
        elif msg.get("t") in ("placed", "changed"):
            for c in self.conns.values():
                self._post(c, msg)

    async def publish(self, msg: Msg) -> None:
        """A placed drawing or a changed submission or vote: to every page here and on the other instances."""
        for c in self.conns.values():
            self._post(c, msg)
        await self._send(msg)

    def sweep(self, now: float) -> None:
        """Drop the ghosts not heard of for GHOST_TTL_S (a page on an instance that went away)."""
        for who in [w for w, g in self.ghosts.items() if now - g.at > GHOST_TTL_S]:
            del self.ghosts[who]
            self._fan(gone(who), who, None)


def announce(request: Request, msg: Msg) -> None:
    """Tell the room from a (sync) API route; a failure is logged, never the route's."""
    hub: Hub | None = getattr(request.app.state, "live", None)
    if hub is None:
        return
    try:
        anyio.from_thread.run(hub.publish, msg)
    except Exception as e:
        log.warning("live: could not announce %s (%s)", msg.get("t"), e)


def placed(sub: Msg, name: str | None) -> Msg:
    """The `placed` event for a saved submission: where to play the effect (a line's middle), and its author's
    name (None when they never gave one: each page shows its own anonymous default for them)."""
    coords = sub["coords"]
    x, y = coords[len(coords) // 2][:2]
    return {"t": "placed", "id": sub["id"], "kind": sub["kind"], "typeId": sub["typeId"], "color": sub["color"],
            "x": round(float(x), 2), "y": round(float(y), 2), "name": clean_text(name, NAME_MAX) or None}


router = APIRouter()


@router.websocket("/api/live")
async def live(ws: WebSocket, name: str | None = None) -> None:
    hub: Hub = ws.app.state.live
    if not hub.origin_ok(ws.headers.get("origin")):
        await ws.close(code=1008)
        return
    await ws.accept()
    conn = Conn(who=secrets.token_hex(5), name=clean_name(name if name is not None else ws.headers.get("x-voter-name")))
    await hub.join(conn)

    async def write() -> None:
        while (text := await conn.outbox.get()) is not None:
            await ws.send_text(text)
        await ws.close(code=1008)

    writer = asyncio.create_task(write())
    try:
        while not conn.closed:
            if not await hub.receive(conn, await ws.receive_text()):
                break
    except WebSocketDisconnect:
        pass
    finally:
        await hub.leave(conn)
        try:
            await writer
        except Exception:  # the socket is already gone; nothing left to write
            pass
