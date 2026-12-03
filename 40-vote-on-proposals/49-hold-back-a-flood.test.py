import importlib
import sys

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

SECRET = "s3cret-0123456789abcdef"
SUB = {"id": "sub-000001", "kind": "point", "typeId": "add-tree", "widthM": 1.5, "shape": "circle", "color": "#6f9b2c", "coords": [[1, 2, 3.5]]}
A = {"X-Voter-Id": "voter-aaaaaaaa"}


def make_api(tmp_path, monkeypatch, secret: str | None = None, **env: str):
    monkeypatch.setenv("EXIT12N_DB_PATH", str(tmp_path / "t.sqlite"))
    if secret is None:
        monkeypatch.delenv("EXIT12N_ORIGIN_SECRET", raising=False)
    else:
        monkeypatch.setenv("EXIT12N_ORIGIN_SECRET", secret)
    for k, v in env.items():
        monkeypatch.setenv(k, v)
    for m in ("serve_the_votes", "hold_back_a_flood"):
        sys.modules.pop(m, None)
    return importlib.import_module("serve_the_votes")


# ── the origin lock ───────────────────────────────────────────────────────
def test_without_the_secret_nothing_changes(tmp_path, monkeypatch):
    api = make_api(tmp_path, monkeypatch)
    c = TestClient(api.app)
    assert c.get("/api/health").status_code == 200
    assert c.post("/api/submissions", json=SUB, headers=A).status_code == 201
    assert c.get("/api/submissions").json()[0]["id"] == SUB["id"]
    # a forwarded client address is not believed from an unproxied caller
    me = c.get("/api/me", headers={**A, "X-Exit12n-Client-Ip": "203.0.113.9"}).json()
    plain = c.get("/api/me", headers=A).json()
    assert me == plain
    with c.websocket_connect("/api/live") as ws:
        ws.send_text('{"t":"hello"}')


def test_with_the_secret_a_direct_caller_is_refused_but_health_answers(tmp_path, monkeypatch):
    api = make_api(tmp_path, monkeypatch, SECRET)
    c = TestClient(api.app)
    assert c.get("/api/health").status_code == 200
    assert c.get("/healthz").status_code == 200
    for method, path in (("GET", "/api/submissions"), ("GET", "/api/me"), ("POST", "/api/submissions"), ("OPTIONS", "/api/submissions"),
                         ("GET", "/api/export.geojson"), ("POST", "/api/resolve-type"), ("GET", "/api/health/../submissions")):
        r = c.request(method, path, json=SUB, headers=A)
        assert r.status_code == 403, (method, path, r.status_code)
    assert c.get("/api/submissions", headers={"X-Exit12n-Origin": "wrong"}).status_code == 403
    assert c.get("/api/submissions", headers={"X-Exit12n-Origin": SECRET + "x"}).status_code == 403
    ok = {**A, "X-Exit12n-Origin": SECRET}
    assert c.post("/api/submissions", json=SUB, headers=ok).status_code == 201
    assert c.get("/api/submissions", headers=ok).status_code == 200


def test_the_secret_can_be_rotated(tmp_path, monkeypatch):
    api = make_api(tmp_path, monkeypatch, "old-secret-aaaaaaaa, new-secret-bbbbbbbb")
    c = TestClient(api.app)
    assert c.get("/api/submissions", headers={"X-Exit12n-Origin": "old-secret-aaaaaaaa"}).status_code == 200
    assert c.get("/api/submissions", headers={"X-Exit12n-Origin": "new-secret-bbbbbbbb"}).status_code == 200
    assert c.get("/api/submissions", headers={"X-Exit12n-Origin": "old-secret-aaaaaaaa, new-secret-bbbbbbbb"}).status_code == 403


def test_with_the_secret_the_live_socket_needs_it_too(tmp_path, monkeypatch):
    api = make_api(tmp_path, monkeypatch, SECRET)
    c = TestClient(api.app)
    with pytest.raises(WebSocketDisconnect):
        with c.websocket_connect("/api/live") as ws:
            ws.receive_text()
    with c.websocket_connect("/api/live", headers={"X-Exit12n-Origin": SECRET}) as ws:
        ws.send_text('{"t":"hello"}')


def test_behind_the_proxy_the_forwarded_address_counts(tmp_path, monkeypatch):
    api = make_api(tmp_path, monkeypatch, SECRET, VOTE_COUNT_IDENTITY="ip")
    c = TestClient(api.app)
    via = {**A, "X-Exit12n-Origin": SECRET}
    one = c.get("/api/me", headers={**via, "X-Exit12n-Client-Ip": "203.0.113.9"}).json()
    two = c.get("/api/me", headers={**via, "X-Exit12n-Client-Ip": "198.51.100.4"}).json()
    again = c.get("/api/me", headers={**via, "X-Exit12n-Client-Ip": "203.0.113.9"}).json()
    assert one["countingId"] != two["countingId"] and one == again
    assert one["countingId"] == api.hash_id("ip:203.0.113.9")
    # Cloudflare's own header when the zone's proxy (not the Worker) forwards
    cf = c.get("/api/me", headers={**via, "CF-Connecting-IP": "203.0.113.9"}).json()
    assert cf == one


# ── the limits ────────────────────────────────────────────────────────────
def test_a_window_counts_and_slides():
    hb = importlib.import_module("hold_back_a_flood")
    clock = [1000.0]
    limits = hb.Limits((hb.Rule("writes from one address", 3, 10.0, "ip", hb.WRITES),), clock=lambda: clock[0])
    for _ in range(3):
        assert limits.check("POST", "/api/submissions", "http", "198.51.100.1") is None
    over = limits.check("POST", "/api/submissions", "http", "198.51.100.1")
    assert over is not None and over.rule == "writes from one address" and 10 < over.retry_after_s <= 20  # a full window still weighs on the next
    assert limits.check("POST", "/api/submissions", "http", "198.51.100.2") is None  # another address has its own count
    assert limits.check("GET", "/api/submissions", "http", "198.51.100.1") is None  # a read is not a write
    clock[0] += 20.0  # two windows on, nothing carried over
    assert limits.check("POST", "/api/submissions", "http", "198.51.100.1") is None


def test_a_refused_request_does_not_count():
    hb = importlib.import_module("hold_back_a_flood")
    clock = [0.0]
    limits = hb.Limits((hb.Rule("everything", 2, 10.0, "ip", hb.ANY),), clock=lambda: clock[0])
    assert limits.check("GET", "/api/x", "http", "a") is None and limits.check("GET", "/api/x", "http", "a") is None
    for _ in range(50):
        assert limits.check("GET", "/api/x", "http", "a") is not None
    clock[0] = 10.5  # the next window: the previous window's 2 still weigh 95 %, so it still waits
    assert limits.check("GET", "/api/x", "http", "a") is not None
    clock[0] = 20.0  # two windows on: the refusals left nothing behind
    assert limits.check("GET", "/api/x", "http", "a") is None


def test_a_global_limit_counts_every_address():
    hb = importlib.import_module("hold_back_a_flood")
    limits = hb.Limits((hb.Rule("writes from everyone", 4, 60.0, "all", hb.WRITES),), clock=lambda: 5.0)
    for i in range(4):
        assert limits.check("PUT", "/api/submissions/x", "http", f"10.0.0.{i}") is None
    assert limits.check("DELETE", "/api/submissions/x", "http", "10.0.0.99") is not None


def test_the_table_of_addresses_stays_bounded():
    hb = importlib.import_module("hold_back_a_flood")
    clock = [0.0]
    limits = hb.Limits((hb.Rule("everything", 5, 10.0, "ip", hb.ANY),), clock=lambda: clock[0], max_keys=100)
    for i in range(1000):
        clock[0] = i * 0.05
        limits.check("GET", "/api/x", "http", f"192.0.{i // 256}.{i % 256}")
    assert limits.size() <= 100


def test_the_api_answers_429_with_cors_and_retry_after(tmp_path, monkeypatch):
    api = make_api(tmp_path, monkeypatch, EXIT12N_ALLOWED_ORIGINS="https://sphericalharmonics.org")
    hb = sys.modules["hold_back_a_flood"]
    api.app.state.limits = hb.Limits((hb.Rule("writes from one address", 2, 60.0, "ip", hb.WRITES),))
    c = TestClient(api.app)
    page = {**A, "Origin": "https://sphericalharmonics.org"}
    assert c.post("/api/submissions", json=SUB, headers=page).status_code == 201
    assert c.post("/api/submissions/sub-000001/vote", json={"dir": 1}, headers=page).status_code == 200
    r = c.post("/api/submissions/sub-000001/vote", json={"dir": -1}, headers=page)
    assert r.status_code == 429
    assert r.headers["access-control-allow-origin"] == "https://sphericalharmonics.org"
    assert int(r.headers["retry-after"]) >= 1
    assert "too many" in r.json()["detail"]
    assert c.get("/api/submissions", headers=page).status_code == 200  # reads go on
    assert c.get("/api/health").status_code == 200


def test_the_live_socket_is_refused_over_its_limit(tmp_path, monkeypatch):
    api = make_api(tmp_path, monkeypatch)
    hb = sys.modules["hold_back_a_flood"]
    api.app.state.limits = hb.Limits((hb.Rule("sockets from one address", 1, 60.0, "ip", hb.SOCKETS),))
    c = TestClient(api.app)
    with c.websocket_connect("/api/live") as ws:
        ws.send_text('{"t":"hello"}')
    with pytest.raises(WebSocketDisconnect):
        with c.websocket_connect("/api/live") as ws:
            ws.receive_text()


def test_this_machine_is_never_limited_and_off_turns_them_off(tmp_path, monkeypatch):
    hb = importlib.import_module("hold_back_a_flood")
    limits = hb.Limits((hb.Rule("everything", 1, 60.0, "ip", hb.ANY),))
    for _ in range(5):
        assert limits.check("GET", "/api/x", "http", "127.0.0.1") is None
        assert limits.check("GET", "/api/x", "http", "::1") is None
    monkeypatch.setenv("EXIT12N_RATE_LIMITS", "off")
    assert hb.Limits.from_env().rules == ()
    monkeypatch.delenv("EXIT12N_RATE_LIMITS")
    assert len(hb.Limits.from_env().rules) >= 5


def test_the_default_limits_let_a_workshop_behind_one_address_through():
    """100 pages behind one venue NAT, as 65-load-the-live-stack.py simulates them (staging, 11/4: 4,784 reads in 4
    minutes, 30 placers each posting, moving and voting once a 90 s lap): none of it is refused."""
    hb = importlib.import_module("hold_back_a_flood")
    clock = [0.0]
    limits = hb.Limits.from_env(clock=lambda: clock[0])
    refused = 0
    for tick in range(240 * 10):  # 4 minutes in 0.1 s steps
        clock[0] = tick / 10
        for _ in range(2):  # 20 reads a second
            refused += limits.check("GET", "/api/submissions", "http", "198.51.100.7") is not None
        if tick % 3 == 0:  # about 3 writes a second: 30 placers × (POST + PUT + vote) per 90 s lap, doubled
            refused += limits.check("POST", "/api/submissions/x/vote", "http", "198.51.100.7") is not None
        if tick % 20 == 0:  # a new drawing every 2 s
            refused += limits.check("POST", "/api/submissions", "http", "198.51.100.7") is not None
        if tick == 0:
            for _ in range(100):  # every page opens its socket at once
                refused += limits.check("GET", "/api/live", "websocket", "198.51.100.7") is not None
    assert refused == 0


# ── after review ──────────────────────────────────────────────────────────
def test_a_forged_forwarded_address_neither_exempts_nor_dodges_the_limits(tmp_path, monkeypatch):
    """uvicorn (--forwarded-allow-ips='*') takes the leftmost X-Forwarded-For entry, which the caller writes; the limits
    count the rightmost, the one Cloud Run's front end appended, and never exempt a request that has the header."""
    hb = importlib.import_module("hold_back_a_flood")
    scope = lambda xff, client=("127.0.0.1", 1): {"type": "http", "client": client, "headers": [(b"x-forwarded-for", xff.encode())] if xff else []}  # noqa: E731
    assert hb.limit_address(scope("127.0.0.1, 198.51.100.7")) == ("198.51.100.7", False)
    assert hb.limit_address(scope("10.9.9.9,198.51.100.7")) == ("198.51.100.7", False)
    assert hb.limit_address(scope(None)) == ("127.0.0.1", True)  # a socket on this machine, nothing forwarded
    assert hb.limit_address(scope("127.0.0.1")) == ("127.0.0.1", False)  # forwarded loopback is not this machine
    api = make_api(tmp_path, monkeypatch)
    api.app.state.limits = hb.Limits((hb.Rule("writes from one address", 2, 60.0, "ip", hb.WRITES),))
    c = TestClient(api.app)
    codes = [c.post("/api/submissions", json={**SUB, "id": f"sub-00000{i}"}, headers={**A, "X-Forwarded-For": f"127.0.0.1, 10.0.0.{i}, 198.51.100.7"}).status_code for i in range(4)]
    assert codes == [201, 201, 429, 429]


def test_pruning_keeps_the_global_counts():
    hb = importlib.import_module("hold_back_a_flood")
    clock = [0.0]
    limits = hb.Limits((hb.Rule("everything", 5, 60.0, "ip", hb.ANY), hb.Rule("names from everyone", 3, 3600.0, "all", hb.NAMES)),
                       clock=lambda: clock[0], max_keys=50)
    clock[0] = 100_000.0  # late enough that a 60 s window's index is far above a 3,600 s one's
    for i in range(3):
        assert limits.check("POST", "/api/resolve-type", "http", f"198.51.100.{i}") is None
    for i in range(500):  # reads from many addresses fill the table and force prunes; none of them is a name
        clock[0] = 100_000 + i * 0.01
        limits.check("GET", "/api/x", "http", f"192.0.{i // 256}.{i % 256}")
    assert limits.size() <= 50
    assert limits.check("POST", "/api/resolve-type", "http", "name-9") is not None  # the hour's 3 names still counted


def test_retry_after_is_when_the_next_request_gets_in():
    hb = importlib.import_module("hold_back_a_flood")
    clock = [100.0]  # the start of window 10 (10 s windows)
    limits = hb.Limits((hb.Rule("writes", 4, 10.0, "ip", hb.WRITES),), clock=lambda: clock[0])
    for _ in range(4):
        assert limits.check("POST", "/api/x", "http", "a") is None
    clock[0] = 105.0
    over = limits.check("POST", "/api/x", "http", "a")
    assert over is not None
    clock[0] = 105.0 + over.retry_after_s - 1
    assert limits.check("POST", "/api/x", "http", "a") is not None  # a second early: still out
    clock[0] = 105.0 + over.retry_after_s
    assert limits.check("POST", "/api/x", "http", "a") is None  # when told: in
    assert over.retry_after_s > 5  # past the end of the window: the last window's 4 still weigh in


def test_with_the_lock_off_the_secret_is_recognised_but_not_required(tmp_path, monkeypatch):
    """The step between pointing the pages at the shield and locking: the proxy's forwarded address counts already."""
    api = make_api(tmp_path, monkeypatch, SECRET, EXIT12N_ORIGIN_LOCK="off", VOTE_COUNT_IDENTITY="ip")
    c = TestClient(api.app)
    assert c.get("/api/submissions").status_code == 200  # direct callers still get in
    via = {**A, "X-Exit12n-Origin": SECRET, "X-Exit12n-Client-Ip": "203.0.113.9"}
    assert c.get("/api/me", headers=via).json()["countingId"] == api.hash_id("ip:203.0.113.9")
    assert c.get("/api/health", headers={"X-Exit12n-Origin": SECRET}).json()["proxied"] is True
    assert c.get("/api/health").json()["proxied"] is False
    for unproven in ({**A, "X-Exit12n-Origin": "guess", "X-Exit12n-Client-Ip": "203.0.113.9"}, {**A, "X-Exit12n-Client-Ip": "203.0.113.9"}):
        assert c.get("/api/me", headers=unproven).json()["countingId"] != api.hash_id("ip:203.0.113.9")


def test_a_refusal_is_logged_with_the_address_counted_and_the_forwarded_chain(tmp_path, monkeypatch, caplog):
    """A 429 leaves one log line naming the rule, the address counted and the X-Forwarded-For chain as it arrived, so
    the position of a real client's address in Cloud Run's chain can be read from the logs."""
    api = make_api(tmp_path, monkeypatch)
    hb = sys.modules["hold_back_a_flood"]
    api.app.state.limits = hb.Limits((hb.Rule("writes from one address", 1, 60.0, "ip", hb.WRITES),))
    c = TestClient(api.app)
    xff = {**A, "X-Forwarded-For": "10.0.0.1, 198.51.100.7"}
    with caplog.at_level("INFO", logger="exit12n.holdback"):
        assert c.post("/api/submissions", json=SUB, headers=xff).status_code == 201
        assert not [r for r in caplog.records if r.name == "exit12n.holdback"]
        assert c.post("/api/submissions/sub-000001/vote", json={"dir": 1}, headers=xff).status_code == 429
    lines = [r.getMessage() for r in caplog.records if r.name == "exit12n.holdback"]
    assert lines == ["429 writes from one address: counted 198.51.100.7; forwarded 10.0.0.1, 198.51.100.7"]


def test_photos_have_limits_of_their_own():
    from hold_back_a_flood import DEFAULT_RULES, PHOTO_READS, PHOTO_UPLOADS
    assert PHOTO_UPLOADS("PUT", "/api/submissions/abc12345/photo", "http") and not PHOTO_UPLOADS("PUT", "/api/submissions/abc12345", "http")
    assert not PHOTO_UPLOADS("GET", "/api/submissions/abc12345/photo", "http") and PHOTO_READS("GET", "/api/submissions/abc12345/photo", "http")
    up = next(r for r in DEFAULT_RULES if r.name == "photo uploads from everyone")
    assert up.limit <= 300 and up.window_s >= 3600   # what every address sends together: photos taken on walks, not a stream



def test_names_and_photos_are_not_limited_by_address():
    """Eric, 11/22: "on enlève les limites par adresse réseau" (custom names, photos, voice). A workshop on one wifi is
    one address: the whole room shared one person's budget (60 names and 20 photos in ten minutes). What every address
    sends together keeps its ceiling, and so do one address's requests and writes."""
    hb = importlib.import_module("hold_back_a_flood")
    clock = [0.0]
    limits = hb.Limits.from_env(clock=lambda: clock[0])
    room = "198.51.100.7"
    refused = []
    for i in range(200):  # a room's ten minutes: 200 names, 100 photos sent, 400 photos read
        clock[0] = i * 3.0
        refused.append(limits.check("POST", "/api/resolve-type", "http", room))
        if i % 2 == 0:
            refused.append(limits.check("PUT", f"/api/submissions/abc{i:05d}/photo", "http", room))
        for _ in range(2):
            refused.append(limits.check("GET", f"/api/submissions/abc{i:05d}/photo", "http", room))
    assert [r.rule for r in refused if r is not None] == []
    names = {r.name for r in hb.DEFAULT_RULES}
    assert not {"names from one address", "photo uploads from one address", "photo reads from one address"} & names
    assert {"requests from one address", "writes from one address", "names from everyone", "photo uploads from everyone", "photo reads from everyone"} <= names
    # the ceiling on what everyone sends together still refuses: the 601st name of the hour
    clock[0] = 10_000.0
    over = [limits.check("POST", "/api/resolve-type", "http", f"203.0.113.{i % 250}") for i in range(601)]
    assert over[599] is None and over[600] is not None and over[600].rule == "names from everyone"


def test_ipv6_64_addresses_and_mapped_ipv4_share_a_limiter_budget():
    import hold_back_a_flood as hb
    limits = hb.Limits((hb.Rule('one network', 1, 60, 'ip', hb.WRITES),), exempt=())
    assert limits.check('POST', '/api/submissions', 'http', '2001:db8:5::1') is None
    assert limits.check('POST', '/api/submissions', 'http', '2001:db8:5::9999') is not None
    assert limits.check('POST', '/api/submissions', 'http', '2001:db8:6::1') is None
    assert limits.check('POST', '/api/submissions', 'http', '::ffff:203.0.113.7') is None
    assert limits.check('POST', '/api/submissions', 'http', '203.0.113.7') is not None


def test_unknown_routes_and_wrong_methods_do_not_consume_global_write_budget(tmp_path, monkeypatch):
    api = make_api(tmp_path, monkeypatch)
    import hold_back_a_flood as hb
    api.app.state.limits = hb.Limits((hb.Rule('shared writes', 1, 60, 'all', hb.WRITES),), exempt=())
    c = TestClient(api.app)
    for n in range(8):
        assert c.post('/api/no-such-route', json={}, headers={'X-Forwarded-For':f'203.0.113.{n+1}'}).status_code == 404
    assert c.patch('/api/submissions', json={}).status_code == 405
    assert c.post('/api/submissions', json=SUB, headers=A).status_code == 201
    assert c.post('/api/submissions/sub-000001/vote', json={'dir':1}, headers=A).status_code == 429


def test_global_write_capacity_is_well_above_one_network():
    import hold_back_a_flood as hb
    by_name = {r.name:r for r in hb.DEFAULT_RULES}
    assert by_name['writes from everyone'].limit >= 50 * by_name['writes from one address'].limit
    assert by_name['new drawings from everyone'].limit >= 50 * by_name['new drawings from one address'].limit


def test_only_exact_get_oauth_handshakes_bypass_the_origin_secret(tmp_path, monkeypatch):
    api = make_api(tmp_path, monkeypatch, SECRET)
    c = TestClient(api.app)
    for path in ['/api/auth/login', '/api/auth/callback']:
        assert c.get(path).status_code != 403  # existing ticket/state handlers still validate the handshake
        assert c.post(path).status_code == 403
        assert c.get(path + '/').status_code == 403
        assert c.get(path + '-other').status_code == 403
    for path in ['/api/auth/start', '/api/auth/redeem', '/api/auth/logout', '/api/auth/fake', '/api/me', '/api/submissions']:
        assert c.get(path).status_code == 403
        assert c.post(path).status_code == 403
