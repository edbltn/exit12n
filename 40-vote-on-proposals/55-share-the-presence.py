"""Share the presence: a WebSocket at /api/live that shows each participant what the others are
placing right now, and tells every open page when a drawing is placed or a submission or vote changes.

Built the way performance-first online games do it: the server is the authority and only relays;
presence travels as small JSON deltas (a ghost at most twice a second while someone is placing,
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
                  {t:"ping"} | {t:"ping", degraded:true}        every 20 s; `degraded` while this instance cannot hear
                                                                the other instances (the page polls faster meanwhile)
                  {t:"resync"}                                  it hears them again: re-read the drawings (events in
                                                                the gap are lost; placement effects are best-effort)

A connection sending more than 10 messages a second, or one over 1 kB, is closed (1008); one that
cannot keep up with what it is sent is closed too, so a slow page never holds up the others. What goes to many
pages is serialised once and the same text queued for each. Its reader
and writer are supervised together, every send and the close frame have a deadline, and a page whose
socket stalls is unregistered, its ghost with it, within a bounded time. What a route announces is
queued (bounded) and sent to the other instances in the background with a deadline per send, so a
stalled Postgres never holds a request or a leaving page. Stale ghosts are swept every 5 s.
"""
from __future__ import annotations

import asyncio
import json
import logging
import math
import re
import secrets
import threading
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
# A send to a page that takes longer than this, or a close frame that does: the page is gone, stop waiting for it.
SEND_S = 3.0
CLOSE_S = 2.0
IDLE_S = 90.0
MAX_LIFETIME_S = 300.0


class SocketSlots:
    """Admission includes pending handshakes; leave at least 32 of Cloud Run's 80 slots for HTTP."""
    def __init__(self, per_address: int = 16, total: int = 48) -> None:
        self.per_address, self.total = per_address, total
        self._addresses: dict[str, int] = {}
        self.count = 0
        self._lock = threading.Lock()

    def acquire(self, address: str) -> bool:
        with self._lock:
            n = self._addresses.get(address, 0)
            if self.count >= self.total or n >= self.per_address:
                return False
            self._addresses[address] = n + 1
            self.count += 1
            return True

    def release(self, address: str) -> None:
        with self._lock:
            n = self._addresses.get(address, 0)
            if not n:
                return
            if n == 1:
                del self._addresses[address]
            else:
                self._addresses[address] = n - 1
            self.count -= 1
# Announcements waiting for the other instances; beyond this the newest are dropped (the pages' poll catches up).
BUS_QUEUE = 512
# One notify to Postgres, connecting included.
BUS_SEND_S = 5.0
# A ghost not heard of for this long is dropped (its page resends every 5 s while it places); looked for every SWEEP_S.
GHOST_TTL_S = 15.0
SWEEP_S = 5.0
PING_S = 20.0
# Coordinates beyond this many metres from the origin are not on the board.
BOARD_M = 20_000.0
NAME_MAX, LABEL_MAX = 32, 60
ANONYMOUS = "Anonymous"
CONTROL = re.compile(r"[\x00-\x1f\x7f-\x9f]")

Msg = dict[str, Any]
StateCb = Callable[[bool], Awaitable[None]]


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


def wire_text(msg: Msg) -> str:
    """A message as the pages read it (compact JSON); dumped once however many pages it goes to."""
    return json.dumps(msg, separators=(",", ":"))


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
    # Set when the page is closed from this side (it fell behind, or left): the endpoint stops waiting on its socket.
    gone: asyncio.Event = field(default_factory=asyncio.Event)

    def allow(self, now: float) -> bool:
        """Rate limit: at most MAX_PER_SECOND messages in any second."""
        while self.stamps and now - self.stamps[0] >= 1.0:
            self.stamps.popleft()
        self.stamps.append(now)
        return len(self.stamps) <= MAX_PER_SECOND

    def post(self, msg: Msg | str) -> None:
        """Queue a message (or its text, from `wire_text`); a page that has fallen OUTBOX messages behind is closed instead."""
        if self.closed:
            return
        try:
            self.outbox.put_nowait(msg if isinstance(msg, str) else wire_text(msg))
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
        self.gone.set()


class Bus(Protocol):
    """How events reach the other instances of the API. `state(True|False)` is called when the bus starts or stops
    hearing them (a bus that always hears, or has nobody to hear, never calls it)."""
    async def start(self, deliver: Callable[[Msg], Awaitable[None]], state: StateCb | None = None) -> None: ...
    async def send(self, msg: Msg) -> None: ...
    async def stop(self) -> None: ...


class LocalBus:
    """One process (SQLite): nothing beyond it to tell, and nothing to lose."""
    async def start(self, deliver: Callable[[Msg], Awaitable[None]], state: StateCb | None = None) -> None:
        return None

    async def send(self, msg: Msg) -> None:
        return None

    async def stop(self) -> None:
        return None


class PostgresBus:
    """LISTEN/NOTIFY on CHANNEL: one listening connection per instance (only while it has pages open, and
    reconnected if it drops) and one for sending; each instance skips what it sent itself. The hub is told when
    the listener is up and when it is down; a connection stuck mid-statement is dropped, never reused or waited on."""

    def __init__(self, dsn: str) -> None:
        self.dsn = dsn
        self.instance = secrets.token_hex(6)
        self._listener: Any = None
        self._sender: Any = None
        self._task: asyncio.Task[None] | None = None
        self._send_lock = asyncio.Lock()
        self._state: StateCb | None = None
        self._closing: set[asyncio.Task[None]] = set()

    async def _connect(self) -> Any:
        from psycopg import AsyncConnection
        return await asyncio.wait_for(AsyncConnection.connect(self.dsn, autocommit=True), BUS_SEND_S)

    def _drop(self, which: str) -> None:
        """Forget the connection named `which` and close it in the background, bounded."""
        conn = getattr(self, which)
        setattr(self, which, None)
        if conn is None:
            return

        async def quietly() -> None:
            try:
                await asyncio.wait_for(conn.close(), 1.0)
            except Exception:  # noqa: BLE001 - it is gone either way
                pass

        t = asyncio.get_running_loop().create_task(quietly())
        self._closing.add(t)
        t.add_done_callback(self._closing.discard)

    async def _tell(self, up: bool) -> None:
        if self._state is None:
            return
        try:
            await self._state(up)
        except Exception as e:  # noqa: BLE001 - the hub's problem must not stop the listener
            log.warning("live: could not report the bus state (%s)", e)

    async def start(self, deliver: Callable[[Msg], Awaitable[None]], state: StateCb | None = None) -> None:
        self._state = state
        if self._task is None:
            self._task = asyncio.create_task(self._listen(deliver))

    async def _listen(self, deliver: Callable[[Msg], Awaitable[None]]) -> None:
        wait = 1.0
        while True:
            try:
                self._listener = await self._connect()
                await asyncio.wait_for(self._listener.execute(f"LISTEN {CHANNEL}"), BUS_SEND_S)
                wait = 1.0
                await self._tell(True)
                async for n in self._listener.notifies():
                    try:
                        msg = json.loads(n.payload)
                    except ValueError:
                        log.warning("live: unreadable notify %r", n.payload[:80])
                        continue
                    if msg.pop("from", None) != self.instance:
                        await deliver(msg)
            except asyncio.CancelledError:
                self._drop("_listener")
                raise
            except Exception as e:  # the connection dropped: say so, wait, listen again
                log.warning("live: listening on %s failed (%s); again in %.0f s", CHANNEL, e, wait)
            self._drop("_listener")
            await self._tell(False)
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
                except asyncio.CancelledError:  # the caller's deadline: whatever this connection was doing, drop it
                    self._drop("_sender")
                    raise
                except Exception:
                    self._drop("_sender")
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
        self._drop("_sender")
        if self._closing:
            await asyncio.gather(*self._closing, return_exceptions=True)


def bus_for(dsn: str | None) -> Bus:
    return PostgresBus(dsn) if dsn else LocalBus()


class Hub:
    """Every open page on this instance and every ghost on the board (this instance's and the others')."""

    def __init__(self, bus: Bus, origin_ok: Callable[[str | None], bool] = lambda _o: True, ping_s: float = PING_S,
                 sweep_s: float = SWEEP_S, changed: Callable[[], None] | None = None) -> None:
        self.bus = bus
        # Called when the drawings may have changed elsewhere: another instance's placed or changed, and the listener
        # going down or coming back (50 drops its kept feed). This instance's own writes are the routes' to say.
        self.changed = changed or (lambda: None)
        self._hearing = False
        self.origin_ok = origin_ok
        self.ping_s = ping_s
        self.sweep_s = sweep_s
        self.conns: dict[str, Conn] = {}
        self.slots = SocketSlots()
        self.ghosts: dict[str, Ghost] = {}
        self.stats = {"in": 0, "out": 0, "dropped": 0, "bus_dropped": 0, "bus_failed": 0}
        # True while this instance cannot hear the other instances (its listener is down): the pages are told.
        self.degraded = False
        self._ticker: asyncio.Task[None] | None = None
        self._started = False
        self._outgoing: asyncio.Queue[Msg] | None = None
        self._pump: asyncio.Task[None] | None = None
        self._bus_failing = False
        self._bus_dropping = False

    async def _ensure_started(self) -> None:
        if self._started:
            return
        self._started = True
        await self.bus.start(self._deliver, self._bus_state)
        self._ticker = asyncio.create_task(self._tick())

    async def _tick(self) -> None:
        """Sweep the stale ghosts every sweep_s; ping every page every ping_s."""
        period = min(self.ping_s, self.sweep_s)
        last_ping = time.monotonic()
        while True:
            await asyncio.sleep(period)
            now = time.monotonic()
            self.sweep(now)
            if now - last_ping >= self.ping_s - period / 2:
                last_ping = now
                ping = wire_text(self._ping())
                for c in list(self.conns.values()):
                    self._post(c, ping)

    @property
    def hears_the_others(self) -> bool:
        """Whether every placed and changed of the other instances reaches this one now: always with one process (SQLite);
        with Postgres only while the listener is up, so never before a page has opened here and started it."""
        return isinstance(self.bus, LocalBus) or self._hearing

    def _ping(self) -> Msg:
        return {"t": "ping", "degraded": True} if self.degraded else {"t": "ping"}

    async def _bus_state(self, up: bool) -> None:
        """The bus started or stopped hearing the other instances. Down: every page is told now (and on every ping)
        so it polls faster. Back: every page gets one resync and re-reads the drawings; what happened in the gap is lost
        here, the placement effects of that gap with it (best-effort by design). Either way `changed` is called."""
        if up != self._hearing:
            self._hearing = up
            self.changed()
        if up == (not self.degraded):
            return
        self.degraded = not up
        if up:
            log.info("live: hearing the other instances again; pages told to re-read")
            resync = wire_text({"t": "resync"})
            for c in list(self.conns.values()):
                self._post(c, resync)
        else:
            log.warning("live: not hearing the other instances; pages told to poll")
            ping = wire_text(self._ping())
            for c in list(self.conns.values()):
                self._post(c, ping)

    async def stop(self) -> None:
        """Shut down: the ticker, the announcement pump, the bus. Bounded; for the app's lifespan."""
        for t in (self._ticker, self._pump):
            if t is not None:
                t.cancel()
        pending = {t for t in (self._ticker, self._pump) if t is not None}
        if pending:
            await asyncio.wait(pending, timeout=CLOSE_S)
        self._ticker = self._pump = None
        await self.bus.stop()
        self._started = False

    close = stop

    # ── pages ──────────────────────────────────────────────────────────
    async def join(self, conn: Conn) -> None:
        await self._ensure_started()
        self.conns[conn.who] = conn
        conn.post({"t": "hello", "who": conn.who})
        if self.degraded:  # a page arriving mid-outage is told now, not at the next ping
            self._post(conn, self._ping())

    async def leave(self, conn: Conn) -> None:
        conn.close()
        self.conns.pop(conn.who, None)
        if self.ghosts.pop(conn.who, None) is not None:
            self._fan(gone(conn.who), conn.who, None)
            self._send(gone(conn.who))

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
                    self._send(gone(conn.who))
            else:
                g = Ghost.parse(conn.who, conn.name, m, now)
                if g is not None:
                    self.ghosts[conn.who] = g
                    self._fan(g.wire(), conn.who, g)
                    self._send(g.wire())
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
    def _post(self, conn: Conn, msg: Msg | str) -> None:
        self.stats["out"] += 1
        conn.post(msg)

    def _fan(self, msg: Msg, who: str, g: Ghost | None) -> None:
        """A ghost (or its going) to every other page that sees it, or saw it until now (interest management); each
        text dumped once, when the first page needs it."""
        text: str | None = None
        going: str | None = None
        for c in self.conns.values():
            if c.who == who:
                continue
            if g is not None and c.view is not None and c.view.holds(g.x, g.y, g.r):
                c.shown.add(who)
                text = text or wire_text(msg)
                self._post(c, text)
            elif who in c.shown:
                c.shown.discard(who)
                going = going or wire_text(gone(who))
                self._post(c, going)

    # ── the other instances: a bounded queue, drained in the background with a deadline per send ──
    def _send(self, msg: Msg) -> None:
        """Queue a message for the other instances and return at once. Full queue: the newest is dropped and said once;
        the pages' periodic refresh catches up on what was dropped."""
        if isinstance(self.bus, LocalBus):
            return
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            log.warning("live: no event loop to tell the other instances from; %s dropped", msg.get("t"))
            return
        if self._outgoing is None:
            self._outgoing = asyncio.Queue(BUS_QUEUE)
        if self._pump is None or self._pump.done():
            self._pump = loop.create_task(self._drain())
        try:
            self._outgoing.put_nowait(msg)
            self._bus_dropping = False
        except asyncio.QueueFull:
            self.stats["bus_dropped"] += 1
            if not self._bus_dropping:
                self._bus_dropping = True
                log.warning("live: %d announcements waiting for the other instances; dropping the newest", BUS_QUEUE)

    async def _drain(self) -> None:
        assert self._outgoing is not None
        while True:
            msg = await self._outgoing.get()
            try:
                await asyncio.wait_for(self.bus.send(msg), BUS_SEND_S)
                self._bus_failing = False
            except asyncio.CancelledError:
                raise
            except Exception as e:  # the other instances miss this one; said once per streak, the pages' poll catches up
                self.stats["bus_failed"] += 1
                if not self._bus_failing:
                    self._bus_failing = True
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
            self.changed()
            text = wire_text(msg)
            for c in self.conns.values():
                self._post(c, text)

    def publish_nowait(self, msg: Msg) -> None:
        """A placed drawing or a changed submission or vote: to every page here now, and queued for the other
        instances. Returns at once whatever Postgres is doing; for a route, through `announce`."""
        text = wire_text(msg)
        for c in list(self.conns.values()):
            self._post(c, text)
        self._send(msg)

    async def publish(self, msg: Msg) -> None:
        """The same, awaitable; it never waits on the bus."""
        self.publish_nowait(msg)

    def sweep(self, now: float) -> None:
        """Drop the ghosts not heard of for GHOST_TTL_S (a page on an instance that went away, or one gone quiet)."""
        for who in [w for w, g in self.ghosts.items() if now - g.at > GHOST_TTL_S]:
            del self.ghosts[who]
            self._fan(gone(who), who, None)


def announce(request: Request, msg: Msg) -> None:
    """Tell the room from a (sync) API route; bounded, and a failure is logged, never the route's."""
    hub: Hub | None = getattr(request.app.state, "live", None)
    if hub is None:
        return
    try:
        anyio.from_thread.run_sync(hub.publish_nowait, msg)
    except Exception as e:  # noqa: BLE001 - the drawing is saved; the pages' poll catches up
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
    from hold_back_a_flood import limit_address
    from issue_device_ids import address_key
    address = address_key(limit_address(ws.scope)[0])
    if not hub.slots.acquire(address):
        await ws.close(code=1008, reason="live presence is busy; drawings remain available")
        return
    conn = None
    tasks = ()
    try:
        await ws.accept()
        conn = Conn(who=secrets.token_hex(5), name=clean_name(name if name is not None else ws.headers.get("x-voter-name")))
        await hub.join(conn)

        async def write() -> None:
            while (text := await conn.outbox.get()) is not None:
                await asyncio.wait_for(ws.send_text(text), SEND_S)

        async def read() -> None:
            while await hub.receive(conn, await asyncio.wait_for(ws.receive_text(), IDLE_S)):
                pass

        writer, reader = asyncio.create_task(write()), asyncio.create_task(read())
        closing = asyncio.create_task(conn.gone.wait())
        lease = asyncio.create_task(asyncio.sleep(MAX_LIFETIME_S))
        tasks = (writer, reader, closing, lease)
        done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        for t in done:
            if t is not closing and not t.cancelled() and t.exception() is not None and not isinstance(t.exception(), WebSocketDisconnect):
                log.info("live: %s dropped (%s)", conn.who, repr(t.exception()))
    finally:
        for t in tasks:
            t.cancel()
        try:
            if conn is not None:
                await hub.leave(conn)
        finally:
            hub.slots.release(address)
        try:
            await asyncio.wait_for(ws.close(code=1008), CLOSE_S)
        except Exception:  # noqa: BLE001 - the socket is already gone, or will not even take a close frame
            pass
        _, pending = await asyncio.wait(tasks, timeout=CLOSE_S)
        if pending:
            log.warning("live: %s's socket tasks did not end in %.0f s", conn.who, CLOSE_S)
