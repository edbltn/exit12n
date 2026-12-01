import asyncio
import importlib
import json
import os
import sys

import pytest
from starlette.websockets import WebSocketDisconnect


def make_client(tmp_path, monkeypatch):
    monkeypatch.setenv("EXIT12N_DB_PATH", str(tmp_path / "t.sqlite"))
    monkeypatch.delenv("EXIT12N_DATABASE_URL", raising=False)
    sys.modules.pop("serve_the_votes", None)
    api = importlib.import_module("serve_the_votes")
    from fastapi.testclient import TestClient
    return TestClient(api.app), api


SUB = {"id": "sub-000042", "kind": "point", "typeId": "add-bench", "widthM": 2, "shape": "square", "color": "#8a6d3b", "coords": [[12, 14, 3.5]]}
VIEW = {"t": "view", "minX": 0, "minY": 0, "maxX": 100, "maxY": 100}
GHOST = {"t": "ghost", "x": 10, "y": 20, "typeId": "add-bench", "label": "Bench", "turn": 30, "shape": "square", "r": 1}


def hello(ws) -> str:
    m = ws.receive_json()
    assert m["t"] == "hello"
    return m["who"]


def test_a_ghost_reaches_the_pages_that_see_it(tmp_path, monkeypatch):
    c, _ = make_client(tmp_path, monkeypatch)
    with c.websocket_connect("/api/live?name=Jos%C3%A9") as a, c.websocket_connect("/api/live?name=Theo") as b, \
            c.websocket_connect("/api/live") as far:
        who_a, _, _ = hello(a), hello(b), hello(far)
        b.send_json(VIEW)
        far.send_json({"t": "view", "minX": 500, "minY": 500, "maxX": 600, "maxY": 600})
        a.send_json(GHOST)
        got = b.receive_json()
        assert got == {"t": "ghost", "who": who_a, "name": "José", "typeId": "add-bench", "label": "Bench", "x": 10, "y": 20, "turn": 30, "shape": "square", "r": 1}
        assert len(json.dumps(got, separators=(",", ":"))) < 160  # one tick's bytes
        # out of B's view: B is told it went; the far page is shown it once it is in view
        a.send_json({**GHOST, "x": 550, "y": 550})
        assert b.receive_json() == {"t": "ghost", "who": who_a, "gone": True}
        assert far.receive_json()["x"] == 550
        # a page that looks elsewhere loses it; a page that turns to it gets it at once
        far.send_json(VIEW)
        assert far.receive_json() == {"t": "ghost", "who": who_a, "gone": True}
        b.send_json({"t": "view", "minX": 540, "minY": 540, "maxX": 560, "maxY": 560})
        assert b.receive_json()["who"] == who_a
        # the placement ends: everyone who saw it is told
        a.send_json({"t": "ghost", "gone": True})
        assert b.receive_json() == {"t": "ghost", "who": who_a, "gone": True}
        # and the author never hears its own ghost: its next message is the room's placed event
        # the placed event names the author as they named themselves (48-know-the-people.py), looked up by device
        author = {"X-Voter-Id": "voter-aaaaaaaa"}
        assert c.put("/api/me", json={"name": "José"}, headers=author).status_code == 200
        assert c.post("/api/submissions", json=SUB, headers=author).status_code == 201
        for ws in (a, b, far):
            assert ws.receive_json() == {"t": "placed", "id": "sub-000042", "kind": "point", "typeId": "add-bench", "color": "#8a6d3b", "x": 12, "y": 14, "name": "José"}
        # someone who never named themselves: no name (each page shows its own anonymous default)
        assert c.post("/api/submissions", json={**SUB, "id": "sub-000043"}, headers={"X-Voter-Id": "voter-nonameaa"}).status_code == 201
        assert a.receive_json()["name"] is None


def test_votes_edits_and_deletes_are_announced(tmp_path, monkeypatch):
    c, _ = make_client(tmp_path, monkeypatch)
    h = {"X-Voter-Id": "voter-bbbbbbbb"}
    c.post("/api/submissions", json=SUB, headers=h)
    with c.websocket_connect("/api/live") as ws:
        hello(ws)
        c.post("/api/submissions/sub-000042/vote", json={"dir": 1}, headers=h)
        assert ws.receive_json() == {"t": "changed", "kind": "vote", "id": "sub-000042"}
        c.put("/api/submissions/sub-000042", json={**SUB, "widthM": 2.2}, headers=h)
        assert ws.receive_json() == {"t": "changed", "kind": "submission", "id": "sub-000042"}
        c.delete("/api/submissions/sub-000042", headers=h)
        assert ws.receive_json() == {"t": "changed", "kind": "deleted", "id": "sub-000042"}
        # a refused write announces nothing
        assert c.post("/api/submissions/nope-0000/vote", json={"dir": 1}, headers=h).status_code == 404
        c.post("/api/submissions", json=SUB, headers=h)
        assert ws.receive_json()["t"] == "placed"


def test_a_page_sending_too_fast_is_dropped(tmp_path, monkeypatch):
    c, api = make_client(tmp_path, monkeypatch)
    with c.websocket_connect("/api/live") as ws:
        hello(ws)
        for i in range(11):
            ws.send_json({**VIEW, "maxX": 100 + i})
        with pytest.raises(WebSocketDisconnect) as e:
            ws.receive_json()
        assert e.value.code == 1008
    assert api.app.state.live.stats["dropped"] == 1 and not api.app.state.live.conns


def test_an_oversized_message_or_a_foreign_page_is_refused(tmp_path, monkeypatch):
    c, _ = make_client(tmp_path, monkeypatch)
    with c.websocket_connect("/api/live") as ws:
        hello(ws)
        ws.send_text(json.dumps({**GHOST, "label": "x" * 2000}))
        with pytest.raises(WebSocketDisconnect):
            ws.receive_json()
    with pytest.raises(WebSocketDisconnect) as e:
        with c.websocket_connect("/api/live", headers={"Origin": "https://evil.example"}) as ws:
            ws.receive_json()
    assert e.value.code == 1008
    with c.websocket_connect("/api/live", headers={"Origin": "http://localhost:5173"}) as ws:
        hello(ws)


def test_the_hub_cleans_names_expires_ghosts_and_drops_slow_pages():
    import share_the_presence as live

    assert live.clean_name("  <b>Ann</b>\n\t ") == "<b>Ann</b>"  # escaped where it is shown
    assert live.clean_name("") == live.clean_name(None) == "Anonymous"
    assert len(live.clean_name("x" * 100)) == 32

    async def run():
        hub = live.Hub(live.LocalBus())
        a, b = live.Conn("a", "Ann"), live.Conn("b", "Bo")
        await hub.join(a)
        await hub.join(b)
        await hub.receive(b, json.dumps(VIEW), now=0)
        await hub.receive(a, json.dumps(GHOST), now=0)
        assert await hub.receive(a, json.dumps({**GHOST, "x": "NaN"}), now=0.1)  # ignored, not fatal
        assert await hub.receive(a, "not json", now=0.2)
        hub.sweep(now=10)
        assert "a" in hub.ghosts
        hub.sweep(now=16)
        assert not hub.ghosts
        sent = [json.loads(b.outbox.get_nowait() or "{}") for _ in range(b.outbox.qsize())]
        assert [m["t"] for m in sent] == ["hello", "ghost", "ghost"] and sent[-1].get("gone")
        # a page that falls OUTBOX messages behind is closed, not waited for
        for _ in range(live.OUTBOX + 1):
            await hub.publish({"t": "changed", "kind": "vote", "id": "x"})
        assert b.closed and a.closed
        await hub.stop()

    asyncio.run(run())


@pytest.mark.skipif(not os.environ.get("EXIT12N_TEST_DATABASE_URL"), reason="needs EXIT12N_TEST_DATABASE_URL (a throwaway Postgres)")
def test_two_instances_share_ghosts_and_events_over_postgres():
    import share_the_presence as live
    dsn = os.environ["EXIT12N_TEST_DATABASE_URL"]

    async def next_msg(conn, timeout=5.0):
        return json.loads(await asyncio.wait_for(conn.outbox.get(), timeout))

    async def run():
        one, two = live.Hub(live.PostgresBus(dsn)), live.Hub(live.PostgresBus(dsn))
        a, b = live.Conn("a1", "Ann"), live.Conn("b2", "Bo")
        await one.join(a)
        await two.join(b)
        assert (await next_msg(a))["t"] == (await next_msg(b))["t"] == "hello"
        await asyncio.sleep(0.5)  # both instances are listening
        await two.receive(b, json.dumps(VIEW), now=0)
        await one.receive(a, json.dumps(GHOST), now=0)
        got = await next_msg(b)
        assert got["who"] == "a1" and got["name"] == "Ann" and got["x"] == 10
        await one.publish({"t": "placed", "id": "p1"})
        assert (await next_msg(a))["id"] == (await next_msg(b))["id"] == "p1"
        await one.leave(a)  # its ghost goes with it, on the other instance too
        assert await next_msg(b) == {"t": "ghost", "who": "a1", "gone": True}
        await one.stop()
        await two.stop()

    asyncio.run(run())


# ── a slow page, a stalled bus, a lost listener, a stale ghost (audit A-09, A-03, A-14, F-12) ──────────────
import time
from types import SimpleNamespace


class StalledBus:
    """A bus whose sends never answer (Postgres behind a dead network)."""
    def __init__(self):
        self.attempts = 0

    async def start(self, deliver, state=None):
        return None

    async def send(self, msg):
        self.attempts += 1
        await asyncio.Event().wait()

    async def stop(self):
        return None


class SwitchableBus:
    """A bus whose listener the test takes down and brings back."""
    async def start(self, deliver, state=None):
        self.state = state

    async def send(self, msg):
        return None

    async def stop(self):
        return None


def drain(conn) -> list:
    return [json.loads(conn.outbox.get_nowait() or "null") for _ in range(conn.outbox.qsize())]


async def until(conn, pred, seconds=3.0):
    """The first message from `conn`'s outbox that `pred` accepts, within `seconds`."""
    async with asyncio.timeout(seconds):
        while True:
            m = json.loads(await conn.outbox.get())
            if pred(m):
                return m


def test_a_page_whose_socket_stalls_is_closed_and_unregistered_within_the_deadline(monkeypatch):
    """A-09: the writer is stuck in a send that never completes; once the page falls OUTBOX behind, the endpoint
    must end within a bounded time, send its close frame, and leave no connection or ghost behind."""
    import share_the_presence as live
    from starlette.websockets import WebSocket
    monkeypatch.setattr(live, "SEND_S", 0.2)
    monkeypatch.setattr(live, "CLOSE_S", 0.2)

    async def run():
        hub = live.Hub(live.LocalBus(), ping_s=1000)
        incoming: asyncio.Queue = asyncio.Queue()
        await incoming.put({"type": "websocket.connect"})
        entered, release, closed = asyncio.Event(), asyncio.Event(), []

        async def send(message):
            if message["type"] == "websocket.send":
                entered.set()
                await release.wait()
            elif message["type"] == "websocket.close":
                closed.append(message)

        scope = {"type": "websocket", "path": "/api/live", "headers": [], "app": SimpleNamespace(state=SimpleNamespace(live=hub))}
        task = asyncio.create_task(live.live(WebSocket(scope, incoming.get, send)))
        await asyncio.wait_for(entered.wait(), 2)  # the hello is in flight and will never land
        conn = next(iter(hub.conns.values()))
        viewer = live.Conn("v", "Viewer", outbox=asyncio.Queue(10 * live.OUTBOX))  # roomy: it must hear everything below
        await hub.join(viewer)
        await hub.receive(viewer, json.dumps(VIEW), now=0)
        await hub.receive(conn, json.dumps(GHOST), now=0)  # the stalled page was placing something
        t0 = time.monotonic()
        for _ in range(live.OUTBOX + 1):
            await hub.publish({"t": "changed", "kind": "vote", "id": "x"})
        await asyncio.wait_for(task, 3)
        assert time.monotonic() - t0 < 3
        assert conn.closed and conn.who not in hub.conns and conn.who not in hub.ghosts
        assert [m["type"] for m in closed] == ["websocket.close"]
        assert {"t": "ghost", "who": conn.who, "gone": True} in drain(viewer)
        release.set()
        await hub.stop()

    asyncio.run(run())


def test_publishing_never_waits_on_a_stalled_bus(monkeypatch):
    """A-03: a route's announcement goes into a bounded queue drained in the background with a deadline per send;
    the route (and a leaving page) never wait on Postgres."""
    import share_the_presence as live
    monkeypatch.setattr(live, "BUS_SEND_S", 0.05)

    async def run():
        bus = StalledBus()
        hub = live.Hub(bus)
        a = live.Conn("a", "Ann")
        await hub.join(a)
        await hub.receive(a, json.dumps(GHOST), now=0)
        t0 = time.monotonic()
        for i in range(live.BUS_QUEUE + 50):
            await asyncio.wait_for(hub.publish({"t": "changed", "kind": "vote", "id": str(i)}), 1.0)
        hub.publish_nowait({"t": "changed", "kind": "vote", "id": "sync"})
        assert time.monotonic() - t0 < 0.5
        assert hub.stats["bus_dropped"] >= 50  # the queue is bounded; what does not fit is dropped, not waited for
        await asyncio.wait_for(hub.leave(a), 1.0)  # its ghost's goodbye is queued the same way
        await asyncio.sleep(0.3)
        assert bus.attempts >= 2 and hub.stats["bus_failed"] >= 1  # each send is given up after BUS_SEND_S and the next tried
        await hub.stop()

    asyncio.run(run())


def test_a_lost_listener_is_told_to_the_pages_and_a_resync_follows_its_return():
    """A-14: while the cross-instance listener is down the pings say so (the page polls faster); when it is back
    every page gets one resync (a full re-read). The one-process bus is never degraded."""
    import share_the_presence as live

    async def run():
        bus = SwitchableBus()
        hub = live.Hub(bus, ping_s=0.05)
        a = live.Conn("a", "Ann")
        await hub.join(a)
        assert not hub.degraded
        await until(a, lambda m: m["t"] == "ping" and "degraded" not in m)
        await bus.state(False)
        assert hub.degraded
        assert await until(a, lambda m: m["t"] == "ping" and m.get("degraded") is True, 0.5)
        b = live.Conn("b", "Bo")  # a page arriving mid-outage is told at once, not at the next tick
        await hub.join(b)
        got = drain(b)
        assert got[0]["t"] == "hello" and any(m == {"t": "ping", "degraded": True} for m in got)
        drain(a)
        await bus.state(True)
        assert not hub.degraded
        for c in (a, b):
            assert await until(c, lambda m: m["t"] == "resync", 0.5)
        await asyncio.sleep(0.2)
        later = drain(a) + drain(b)
        assert later and all(m["t"] == "ping" and "degraded" not in m for m in later)  # one resync each, clean pings after
        await hub.stop()

        plain = live.Hub(live.LocalBus(), ping_s=0.05)
        c = live.Conn("c", "Cy")
        await plain.join(c)
        await asyncio.sleep(0.2)
        assert not plain.degraded and all(m == {"t": "ping"} or m["t"] == "hello" for m in drain(c))
        await plain.stop()

    asyncio.run(run())


def test_stale_ghosts_are_swept_every_few_seconds_not_only_at_the_ping(monkeypatch):
    """F-12: a peer whose page went quiet (wifi gone, socket still open) leaves the others' maps on the sweep's
    own cadence, not the 20 s ping's."""
    import share_the_presence as live
    monkeypatch.setattr(live, "GHOST_TTL_S", 0.1)

    async def run():
        hub = live.Hub(live.LocalBus(), ping_s=60, sweep_s=0.05)
        a, b = live.Conn("a", "Ann"), live.Conn("b", "Bo")
        await hub.join(a)
        await hub.join(b)
        await hub.receive(b, json.dumps(VIEW))
        await hub.receive(a, json.dumps(GHOST))
        assert (await until(b, lambda m: m["t"] == "ghost"))["who"] == "a"
        assert await until(b, lambda m: m == {"t": "ghost", "who": "a", "gone": True}, 1.0)
        assert "a" not in hub.ghosts and not any(m["t"] == "ping" for m in drain(b))
        await hub.stop()

    asyncio.run(run())


@pytest.mark.skipif(not os.environ.get("EXIT12N_TEST_DATABASE_URL"), reason="needs EXIT12N_TEST_DATABASE_URL (a throwaway Postgres)")
def test_a_lost_postgres_listener_degrades_the_pings_and_resyncs_when_it_is_back():
    """A-14 over a real LISTEN: its backend terminated, the next ping says degraded; the listener's return
    (about a second later) brings one resync, and the room relays again."""
    import share_the_presence as live
    import psycopg
    dsn = os.environ["EXIT12N_TEST_DATABASE_URL"]

    async def run():
        one, two = live.Hub(live.PostgresBus(dsn), ping_s=0.2), live.Hub(live.PostgresBus(dsn))
        a, b = live.Conn("a1", "Ann"), live.Conn("b2", "Bo")
        await one.join(a)
        await two.join(b)
        for _ in range(200):  # until both listen: a barrier event from two reaches a
            await two.publish({"t": "changed", "kind": "vote", "id": "ready"})
            await asyncio.sleep(0.03)
            if any(m.get("id") == "ready" for m in drain(a)):
                break
        else:
            raise AssertionError("the listeners never came up")
        assert not one.degraded
        admin = await psycopg.AsyncConnection.connect(dsn, autocommit=True)
        try:
            await admin.execute("SELECT pg_terminate_backend(%s)", (one.bus._listener.info.backend_pid,))
            assert await until(a, lambda m: m["t"] == "ping" and m.get("degraded") is True, 3.0)
            assert await until(a, lambda m: m["t"] == "resync", 5.0)
            assert not one.degraded
            for _ in range(100):  # the room relays again
                await two.publish({"t": "changed", "kind": "vote", "id": "back"})
                await asyncio.sleep(0.03)
                if any(m.get("id") == "back" for m in drain(a)):
                    break
            else:
                raise AssertionError("no event after the listener came back")
            await asyncio.sleep(0.5)
            assert not any(m.get("degraded") for m in drain(a))
        finally:
            await admin.close()
            await one.stop()
            await two.stop()

    asyncio.run(run())


@pytest.mark.skipif(not os.environ.get("EXIT12N_TEST_DATABASE_URL"), reason="needs EXIT12N_TEST_DATABASE_URL (a throwaway Postgres)")
def test_another_instances_placed_or_changed_calls_the_changed_hook_and_a_ghost_does_not():
    """Load relief: 50 keeps the feed and drops it through `changed`. Over a real NOTIFY, an instance hears the other's
    placed and changed (not its ghosts), says it hears the others only once its listener is up, and never calls the
    hook for what it publishes itself (its routes drop the feed)."""
    import share_the_presence as live
    dsn = os.environ["EXIT12N_TEST_DATABASE_URL"]

    async def run():
        heard_one, heard_two = [], []
        one = live.Hub(live.PostgresBus(dsn), changed=lambda: heard_one.append(1))
        two = live.Hub(live.PostgresBus(dsn), changed=lambda: heard_two.append(1))
        assert not one.hears_the_others and not two.hears_the_others  # no page yet: no listener
        a, b = live.Conn("a1", "Ann"), live.Conn("b2", "Bo")
        await one.join(a)
        await two.join(b)
        async with asyncio.timeout(5):
            while not (one.hears_the_others and two.hears_the_others):
                await asyncio.sleep(0.05)
        heard_one.clear(); heard_two.clear()  # the listeners coming up called it once each
        await two.receive(b, json.dumps(VIEW), now=0)
        await one.receive(a, json.dumps(GHOST), now=0)
        await until(b, lambda m: m["t"] == "ghost")
        assert heard_two == []
        await one.publish({"t": "changed", "kind": "vote", "id": "s1"})
        await until(b, lambda m: m["t"] == "changed")
        await one.publish({"t": "placed", "id": "p1"})
        await until(b, lambda m: m["t"] == "placed")
        assert len(heard_two) == 2 and heard_one == []
        await one.stop()
        await two.stop()

    asyncio.run(run())


def test_a_relayed_message_is_serialised_once_for_every_page_with_the_same_wire_format():
    """Load relief: a ghost, its going, an announcement and a ping are dumped once and the same text is queued for every
    page (it was dumped once per recipient), byte for byte what each page got before."""
    import share_the_presence as live

    async def run():
        hub = live.Hub(live.LocalBus())
        pages = [live.Conn(f"p{i}", f"P{i}") for i in range(5)]
        for c in pages:
            await hub.join(c)
            await hub.receive(c, json.dumps(VIEW), now=0)
        for c in pages:
            drain(c)
        wire = lambda m: json.dumps(m, separators=(",", ":"))  # noqa: E731 - the format pages have always read

        def one_text(conns, expected):
            got = [c.outbox.get_nowait() for c in conns]
            assert all(t is got[0] for t in got), "dumped once per page"
            assert got[0] == wire(expected)
            assert all(c.outbox.empty() for c in conns)

        await hub.receive(pages[0], json.dumps(GHOST), now=1)
        one_text(pages[1:], hub.ghosts["p0"].wire())
        await hub.receive(pages[0], json.dumps({"t": "ghost", "gone": True}), now=1.1)
        one_text(pages[1:], {"t": "ghost", "who": "p0", "gone": True})
        msg = {"t": "placed", "id": "s1", "kind": "point", "typeId": "add-bench", "color": "#8a6d3b", "x": 1.5, "y": 2, "name": "José"}
        hub.publish_nowait(msg)
        one_text(pages, msg)
        await hub._deliver({"t": "changed", "kind": "vote", "id": "s1"})
        one_text(pages, {"t": "changed", "kind": "vote", "id": "s1"})
        # a page that leaves the ghost's view hears its going; one that still sees it hears it move
        await hub.receive(pages[1], json.dumps({**VIEW, "minX": 500, "maxX": 600}), now=2)
        await hub.receive(pages[0], json.dumps(GHOST), now=2)
        assert drain(pages[1]) == []  # out of page 1's view from the start: it never hears of it
        for c in pages[2:]:
            drain(c)
        await hub.receive(pages[0], json.dumps({**GHOST, "x": 11}), now=2.5)
        one_text(pages[2:], hub.ghosts["p0"].wire())
        assert pages[1].outbox.empty()
        await hub.stop()

    asyncio.run(run())


def test_open_sockets_are_capped_by_address_and_instance_and_slots_are_released(tmp_path, monkeypatch):
    c, api = make_client(tmp_path, monkeypatch)
    import share_the_presence as live
    api.app.state.live.slots = live.SocketSlots(per_address=1, total=2)
    a = {'X-Forwarded-For': '2001:db8:1::1'}
    same = {'X-Forwarded-For': '2001:db8:1::2'}
    b = {'X-Forwarded-For': '2001:db8:2::1'}
    third = {'X-Forwarded-For': '2001:db8:3::1'}
    with c.websocket_connect('/api/live', headers=a) as one:
        hello(one)
        with pytest.raises(WebSocketDisconnect):
            with c.websocket_connect('/api/live', headers=same):
                pass
        with c.websocket_connect('/api/live', headers=b) as two:
            hello(two)
            with pytest.raises(WebSocketDisconnect):
                with c.websocket_connect('/api/live', headers=third):
                    pass
        with c.websocket_connect('/api/live', headers=third) as reopened:
            hello(reopened)
    assert api.app.state.live.slots.count == 0


def test_idle_socket_expires_without_holding_a_slot(tmp_path, monkeypatch):
    c, api = make_client(tmp_path, monkeypatch)
    import share_the_presence as live
    monkeypatch.setattr(live, 'IDLE_S', 0.05)
    with c.websocket_connect('/api/live') as ws:
        hello(ws)
        with pytest.raises(WebSocketDisconnect):
            ws.receive_json()
    assert api.app.state.live.slots.count == 0


def test_socket_lease_expires_even_with_protocol_activity(tmp_path, monkeypatch):
    c, api = make_client(tmp_path, monkeypatch)
    import share_the_presence as live
    monkeypatch.setattr(live, 'MAX_LIFETIME_S', 0.05)
    with c.websocket_connect('/api/live') as ws:
        hello(ws)
        ws.send_json(VIEW)
        with pytest.raises(WebSocketDisconnect):
            ws.receive_json()
    assert api.app.state.live.slots.count == 0
