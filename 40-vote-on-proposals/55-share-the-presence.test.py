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
        c.put("/api/submissions/sub-000042", json={**SUB, "widthM": 3}, headers=h)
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
