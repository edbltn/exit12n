import os
import shutil
import sqlite3
from pathlib import Path

SCHEMA_CHANGES_DIR = Path(__file__).resolve().parent / "schema-changes"
import threading
import time
import uuid
from pathlib import Path

import pytest
import keep_the_votes as kv
from contextlib import contextmanager
from keep_the_votes import Exists, Missing, PostgresStore, SqliteStore, schema_changes

HERE = Path(__file__).resolve().parent
SUB = {"id": "sub-000001", "kind": "point", "typeId": "add-tree", "widthM": 1.5, "shape": "circle", "color": "#6f9b2c",
       "coords": [[1, 2, 3.5]], "waypoints": None, "createdAt": None, "note": None}
LINE = {"id": "line-000001", "kind": "line", "typeId": "add-bike-lane", "widthM": 1.5, "shape": None, "color": "#00a650",
        "coords": [[0, 0, 1], [1, 0, 1.5], [2, 0, 2]], "waypoints": [[0, 0, 1], [2, 0, 2]], "createdAt": 5, "note": "a lane"}


def contract(store) -> None:
    """What every store must do; the same checks run on SQLite and on Postgres."""
    store.ping()
    assert store.list_submissions() == []
    got = store.add_submission(SUB, "author-a", "ip-1", 1000)
    # saved with its author's + in the same write
    assert got["authorId"] == "author-a" and got["createdAt"] == 1000 and got["votes"] == [{"voterId": "author-a", "dir": 1, "phase": got["phase"]}] and got["coords"] == [[1, 2, 3.5]]
    assert got["forkedFrom"] is None and got["othersVoted"] is False
    assert got.get("existing") is None and got.get("from") is None
    with pytest.raises(Exists):
        store.add_submission(SUB, "author-a", "ip-1", 1001)
    line = store.add_submission(LINE, "author-b", "ip-2", 2000)
    assert line["createdAt"] == 2000  # a client timestamp never changes a new row's server time
    assert [s["id"] for s in store.list_submissions()] == ["sub-000001", "line-000001"]  # by server-created_at
    assert store.author_of("sub-000001") == "author-a" and store.author_of("nope") is None
    # votes: one per device, replaced on change, removed on 0
    assert store.cast_vote("sub-000001", "author-a", "ip-1", 1, 3000)["votes"] == [{"voterId": "author-a", "dir": 1, "phase": 1}]
    store.cast_vote("sub-000001", "dev-b", "ip-1", -1, 3001)
    assert sum(v["dir"] for v in store.cast_vote("sub-000001", "author-a", "ip-1", -1, 3002)["votes"]) == -2
    assert len(store.cast_vote("sub-000001", "dev-b", "ip-1", 0, 3003)["votes"]) == 1
    with pytest.raises(Missing):
        store.cast_vote("nope", "dev-a", "ip-1", 1, 3004)
    edited = store.update_submission("sub-000001", {**SUB, "widthM": 4.0, "note": "shade"}, 4000, "author-a")
    assert edited["widthM"] == 4.0 and edited["note"] == "shade" and len(edited["votes"]) == 1
    assert edited["rotationDeg"] is None and edited["label"] is None
    # a placed shape turns, and a "create your own" proposal carries its name
    turned = store.update_submission("sub-000001", {**SUB, "rotationDeg": 32.5, "label": "Reading garden"}, 4001, "author-a")
    assert turned["rotationDeg"] == 32.5 and turned["label"] == "Reading garden"
    # a square with a length along its turned Y axis is a rectangle (schema change 95); none is a square, kept as None
    assert turned["lengthM"] is None
    stretched = store.update_submission("sub-000001", {**SUB, "shape": "square", "lengthM": 6.5}, 4002, "author-a")
    assert stretched["lengthM"] == 6.5 and stretched["widthM"] == 1.5 and store.get_submission("sub-000001")["lengthM"] == 6.5
    assert store.update_submission("sub-000001", {**SUB, "lengthM": None}, 4003, "author-a")["lengthM"] is None
    store.delete_submission("sub-000001", "author-a")
    assert store.get_submission("sub-000001") is None
    line = store.get_submission("line-000001")
    assert line and line["waypoints"] == [[0, 0, 1], [2, 0, 2]] and line["shape"] is None and line["note"] == "a lane"
    own_edits(store)
    forks(store)
    owner_in_the_write(store)
    vote_before_edit(store)
    whole_snapshot(store)
    linked_support(store)
    duplicate_at_once(store, barrier=store.kind == "postgres")
    if any(SCHEMA_CHANGES_DIR.glob("90-*.sql")):  # until the api-store worker lands audit/needs-move-remove-api.md
        changes(store)


def own_edits(store) -> None:
    """Other votes lock content, retries succeed, and withdrawal unlocks; deletion stays unchanged."""
    sub = {**SUB, "id": "own-000001"}
    store.add_submission(sub, "author-a", "ip-1", 5000)
    assert not store.others_voted("own-000001", "author-a") and store.get_submission("own-000001")["othersVoted"] is False
    store.cast_vote("own-000001", "dev-b", "ip-2", -1, 5003)  # someone else votes (against counts too)
    assert store.others_voted("own-000001", "author-a") and store.get_submission("own-000001")["othersVoted"] is True
    for change in ({"widthM": 9.0}, {"lengthM": 12}, {"shape": "square"}, {"coords": [[3, 4, 5]]},
                   {"rotationDeg": 45}, {"typeId": "add-bench"}, {"label": "Garden"}, {"note": "Shade"},
                   {"kind": "line"}, {"color": "#000000"}, {"waypoints": [[1, 2, 3.5]]},
                   {"existing": {"kind": "tree"}}, {"from": [1, 2, 3]}):
        with pytest.raises(kv.Voted):
            store.update_submission("own-000001", {**sub, **change}, 5004, "author-a")
    assert store.update_submission("own-000001", sub, 5004, "author-a")["widthM"] == sub["widthM"]
    store.cast_vote("own-000001", "dev-b", "ip-2", 0, 5005)
    edited = store.update_submission("own-000001", {**sub, "widthM": 9.0}, 5006, "author-a")
    assert edited["widthM"] == 9.0 and len(edited["votes"]) == 1  # their vote stays with it
    store.cast_vote("own-000001", "dev-b", "ip-2", 1, 5007)
    store.delete_submission("own-000001", "author-a")  # and its votes go with it
    assert store.get_submission("own-000001") is None
    store.delete_submission("own-000001", "author-a")  # already gone: nothing to do


def forks(store) -> None:
    """Someone else's drawing, changed by me: a new drawing of mine that remembers the one it came from."""
    store.add_submission({**SUB, "id": "orig-000001"}, "author-a", "ip-1", 6000)
    fork = store.add_submission({**SUB, "id": "fork-000001", "widthM": 5.0, "forkedFrom": "orig-000001"}, "dev-b", "ip-2", 6001)
    assert fork["forkedFrom"] == "orig-000001" and fork["authorId"] == "dev-b" and fork["votes"] == [{"voterId": "dev-b", "dir": 1, "phase": fork["phase"]}]
    orig = store.get_submission("orig-000001")
    assert orig["widthM"] == 1.5 and orig["votes"] == [{"voterId": "author-a", "dir": 1, "phase": orig["phase"]}] and orig["forkedFrom"] is None
    store.delete_submission("fork-000001", "dev-b"); store.delete_submission("orig-000001", "author-a")


def owner_in_the_write(store) -> None:
    """The store compares the actor to the row it holds inside the write (A-06): someone else's edit or delete is
    refused there, whatever a check outside the transaction saw; a missing row is Missing; the author's own go through."""
    sub = {**SUB, "id": "own-000002"}
    store.add_submission(sub, "author-a", "ip-1", 8000)
    with pytest.raises(kv.NotYours):
        store.update_submission("own-000002", {**sub, "note": "not mine"}, 8001, "dev-b")
    with pytest.raises(kv.NotYours):
        store.delete_submission("own-000002", "dev-b")
    kept = store.get_submission("own-000002")
    assert kept["note"] is None and kept["authorId"] == "author-a" and len(kept["votes"]) == 1
    with pytest.raises(Missing):
        store.update_submission("nope-000001", sub, 8002, "author-a")
    assert store.update_submission("own-000002", {**sub, "note": "mine"}, 8003, "author-a")["note"] == "mine"
    store.delete_submission("own-000002", "author-a")
    assert store.get_submission("own-000002") is None
    store.delete_submission("own-000002", "dev-b")  # gone: nothing to refuse


def vote_before_edit(store) -> None:
    """A PUT waiting behind a vote sees that vote under the held row and refuses the change."""
    sid = "vote-first-01"
    sub = {**SUB, "id": sid}
    store.add_submission(sub, "author-a", "ip-a", 1)
    voted, editing, release = threading.Event(), threading.Event(), threading.Event()
    original = store._direct_vote
    errors = []

    def pause(cur, *args):
        original(cur, *args)
        if threading.current_thread().name == "vote-first":
            voted.set()
            assert release.wait(5)

    def vote():
        try:
            store.cast_vote(sid, "dev-b", "ip-b", -1, 2)
        except Exception as e:
            errors.append(e)

    def edit():
        editing.set()
        try:
            store.update_submission(sid, {**sub, "note": "changed"}, 3, "author-a")
        except Exception as e:
            errors.append(e)

    store._direct_vote = pause
    a, b = threading.Thread(target=vote, name="vote-first"), threading.Thread(target=edit)
    try:
        a.start()
        assert voted.wait(5)
        b.start()
        assert editing.wait(5)
        release.set()
        a.join(10); b.join(10)
        assert not a.is_alive() and not b.is_alive()
        assert len(errors) == 1 and isinstance(errors[0], kv.Voted), errors
        saved = store.get_submission(sid)
        assert saved["note"] is None and len(saved["votes"]) == 2
    finally:
        release.set()
        a.join(10)
        if b.ident is not None:
            b.join(10)
        store._direct_vote = original
    store.delete_submission(sid, "author-a")


def linked_support(store) -> None:
    """The same reciprocal-link transaction and zero feed count on SQLite and PostgreSQL."""
    mine, target = "linked-00001", "linked-00002"
    store.add_submission({**SUB, "id": mine}, "link-author", "link-ip", 11000)
    store.add_submission({**SUB, "id": target}, "link-other", "other-ip", 11001)
    result = store.link_proposal(mine, target, "link-author", 11002)
    assert result["mine"]["votes"] == []
    assert result["mine"]["conditionalVotes"] == 1
    assert len(result["joint"]["votes"]) == 2
    assert store.link_proposal(mine, target, "link-author", 11003) == result
    assert next(s for s in store.list_submissions() if s["id"] == mine)["conditionalVotes"] == 1
    store.vote_joint(result["joint"]["id"], [mine, target], "link-author", 0, 11004)
    assert store.get_submission(mine)["conditionalVotes"] == 0


def whole_snapshot(store) -> None:
    """A list reads the drawings and their votes from one state (A-07): a change to both, committed between the two
    reads, is wholly seen or wholly not. SQLite holds the writer's commit until the read ends; Postgres commits it
    beside the reader's snapshot."""
    sub = {**SUB, "id": "snap-000001"}
    store.add_submission(sub, "author-a", "ip-1", 9000)
    phase = store.get_submission("snap-000001")["phase"]
    seen, committed = threading.Event(), threading.Event()
    real = store._all

    def pause(cur, sql, args=()):
        rows = real(cur, sql, args)
        if threading.current_thread().name == "reader" and sql.startswith("SELECT * FROM submissions ORDER"):
            seen.set()
            committed.wait(1.0)
        return rows

    store._all = pause
    got: dict = {}
    reader = threading.Thread(name="reader", target=lambda: got.update(rows=store.list_submissions()))
    reader.start()
    assert seen.wait(5)

    def change():
        with store._tx(write=True) as cur:
            cur.execute(store._q("UPDATE submissions SET note = ? WHERE id = ?"), ("after", "snap-000001"))
            cur.execute(store._q("UPDATE votes SET dir = -1 WHERE submission_id = ?"), ("snap-000001",))
        committed.set()

    writer = threading.Thread(target=change)
    writer.start()
    reader.join(20)
    writer.join(20)
    store._all = real
    row = next(r for r in got["rows"] if r["id"] == "snap-000001")
    before = (None, [{"voterId": "author-a", "dir": 1, "phase": phase}])
    after = ("after", [{"voterId": "author-a", "dir": -1, "phase": phase}])
    assert (row["note"], row["votes"]) in (before, after), f"a torn read: {row['note']!r} with {row['votes']}"
    assert store.get_submission("snap-000001")["note"] == "after"
    store.delete_submission("snap-000001", "author-a")


def duplicate_at_once(store, barrier: bool) -> None:
    """Two concurrent creates of one id: one is saved, the other raises Exists. Postgres
    meets before the shared quota lock; SQLite serializes at BEGIN IMMEDIATE."""
    sub = {**SUB, "id": "dup-000001"}
    meet = threading.Barrier(2, timeout=5)
    real = store._lock_schema

    def at_lock(cur):
        if barrier:
            meet.wait()
        return real(cur)

    store._lock_schema = at_lock
    out: list[str] = []

    def create():
        try:
            store.add_submission(sub, "author-a", "ip-1", 1)
            out.append("created")
        except Exists:
            out.append("exists")
        except Exception as e:  # noqa: BLE001 - the point is what leaks
            out.append(type(e).__name__)

    threads = [threading.Thread(target=create) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(20)
    store._lock_schema = real
    assert sorted(out) == ["created", "exists"], out
    assert [s["id"] for s in store.list_submissions() if s["id"] == "dup-000001"] == ["dup-000001"]
    store.delete_submission("dup-000001", "author-a")


@pytest.fixture
def pg_schema():
    """A schema of its own on the Postgres EXIT12N_TEST_DATABASE_URL names, dropped afterwards; skipped without one."""
    dsn = os.environ.get("EXIT12N_TEST_DATABASE_URL")
    if not dsn:
        pytest.skip("EXIT12N_TEST_DATABASE_URL names no Postgres to test against")
    import psycopg
    schema = f"exit12n_test_{uuid.uuid4().hex[:8]}"
    with psycopg.connect(dsn, autocommit=True) as con:
        con.execute(f"CREATE SCHEMA {schema}")
    try:
        yield f"{dsn}{'&' if '?' in dsn else '?'}options=-csearch_path%3D{schema}"
    finally:
        with psycopg.connect(dsn, autocommit=True) as con:
            con.execute(f"DROP SCHEMA {schema} CASCADE")


def test_two_postgres_starts_apply_a_missing_change_once(pg_schema, monkeypatch):
    """Two instances starting on a database that lacks change 80 (A-04): both come up, the column is added once."""
    first = PostgresStore(pg_schema)
    with first._tx(write=True) as cur:
        cur.execute("ALTER TABLE submissions DROP COLUMN forked_from")
        cur.execute("DELETE FROM schema_changes WHERE number = 80")
    first.close()
    meet = threading.Barrier(2, timeout=5)
    real_tx = PostgresStore._tx

    @contextmanager
    def together(self, write=False, **kw):
        with real_tx(self, write, **kw) as cur:
            if write:  # both transactions are open before either reads the ledger
                meet.wait()
            yield cur

    monkeypatch.setattr(PostgresStore, "_tx", together)
    out: list[str] = []

    def start():
        try:
            PostgresStore(pg_schema).close()
            out.append("started")
        except Exception as e:  # noqa: BLE001
            out.append(f"{type(e).__name__}: {str(e).splitlines()[0]}")

    threads = [threading.Thread(target=start) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(30)
    monkeypatch.setattr(PostgresStore, "_tx", real_tx)
    assert out == ["started", "started"], out
    third = PostgresStore(pg_schema)
    try:
        assert third.migrate() == []
        with third._tx() as cur:
            assert "forked_from" in third._columns(cur, "submissions")
    finally:
        third.close()


def test_a_postgres_store_that_fails_to_start_closes_its_pool(pg_schema, monkeypatch):
    import psycopg_pool
    closed: list[bool] = []
    real_close = psycopg_pool.ConnectionPool.close

    def close(self, *a, **k):
        closed.append(True)
        return real_close(self, *a, **k)

    monkeypatch.setattr(psycopg_pool.ConnectionPool, "close", close)

    def fail(self):
        raise RuntimeError("the schema cannot be read")

    monkeypatch.setattr(PostgresStore, "migrate", fail)
    with pytest.raises(RuntimeError):
        PostgresStore(pg_schema)
    assert closed, "the pool stayed open after the store failed to start"


def test_a_postgres_connection_that_died_while_idle_is_replaced_not_handed_out(pg_schema):
    """The server's side of a pooled connection goes away during a quiet spell (production, 11/8 to 11/20: every 500
    the API answered was "server closed the connection unexpectedly" on the first call after one). The next call gets
    a working connection, not that one."""
    import psycopg
    mark = f"idle-{uuid.uuid4().hex[:8]}"  # this pool's sessions only: nothing else on the test server is ended
    store = PostgresStore(f"{pg_schema}&application_name={mark}")
    try:
        store.ping()
        with psycopg.connect(os.environ["EXIT12N_TEST_DATABASE_URL"], autocommit=True) as other:
            ended = other.execute("SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity WHERE application_name = %s", (mark,)).fetchone()[0]
        assert ended >= 1, "the test ended no session of the pool: it proves nothing"
        store.ping()  # the first call after: psycopg.OperationalError before the pool checked what it hands out
        assert store.list_submissions() == []
    finally:
        store.close()


def changes(store) -> None:
    """A proposal about a thing already there keeps the thing (and, for a move, where it stands today) with the row."""
    thing = {"kind": "tree", "id": "tree:1.0:2.0", "footprint": {"x": 1, "y": 2, "radiusM": 3, "ring": None}}
    change = {**SUB, "id": "chg-000001", "typeId": "remove-tree", "widthM": 6.0, "existing": thing, "from": None}
    got = store.add_submission(change, "author-a", "ip-1", 7000)
    assert got["existing"] == thing and got["from"] is None and got["votes"] == [{"voterId": "author-a", "dir": 1, "phase": got["phase"]}]
    ring = [[0, 0], [2, 0], [2, 4]]
    moved = store.update_submission("chg-000001", {**change, "typeId": "move-tree", "coords": [[5, 6, 7]], "from": [1, 2, 3], "existing": {**thing, "footprint": {**thing["footprint"], "ring": ring}}}, 7001, "author-a")
    assert moved["from"] == [1, 2, 3] and moved["existing"]["footprint"]["ring"] == ring and moved["coords"] == [[5, 6, 7]]
    assert store.get_submission("chg-000001")["from"] == [1, 2, 3]
    store.delete_submission("chg-000001", "author-a")


def race(store) -> None:
    """A vote cast while an edit is being written waits for it (they share the row lock) and is kept."""
    sub = {**SUB, "id": "race-000001"}
    store.add_submission(sub, "author-a", "ip-a", 1)
    checked, done = threading.Event(), {}
    real = store._one

    def slow(cur, sql, args=()):
        got = real(cur, sql, args)
        if "FROM submissions WHERE id" in sql and threading.current_thread().name == "put":
            checked.set()
            time.sleep(0.4)
        return got

    store._one = slow

    def put():
        store.update_submission("race-000001", {**sub, "note": "moved"}, 3, "author-a")
        done["put"] = time.monotonic()

    def vote():
        checked.wait(5)
        store.cast_vote("race-000001", "dev-b", "ip-b", 1, 4)
        done["vote"] = time.monotonic()

    threads = [threading.Thread(target=put, name="put"), threading.Thread(target=vote)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(10)
    store._one = real
    assert done["put"] < done["vote"], "the vote landed while the PUT was writing"
    got = store.get_submission("race-000001")
    assert got["note"] == "moved" and len(got["votes"]) == 2
    store.delete_submission("race-000001", "author-a")


def test_sqlite_store_keeps_the_contract(tmp_path):
    contract(SqliteStore(tmp_path / "t.sqlite"))


def test_a_vote_racing_a_put_on_sqlite_waits_for_it(tmp_path):
    race(SqliteStore(tmp_path / "t.sqlite"))


def test_counting_by_ip_collapses_devices(tmp_path):
    store = SqliteStore(tmp_path / "t.sqlite", count_by="ip")
    store.add_submission(SUB, "author-a", "ip-0", 1)
    for dev in ("dev-a", "dev-b", "dev-c"):
        store.cast_vote("sub-000001", dev, "ip-1", 1, 2)
    assert sorted(v["voterId"] for v in store.get_submission("sub-000001")["votes"]) == ["ip-0", "ip-1"]


def test_every_change_is_applied_once_and_recorded(tmp_path):
    path = tmp_path / "t.sqlite"
    SqliteStore(path)
    again = SqliteStore(path)
    assert again.migrate() == []
    con = sqlite3.connect(path)
    numbers = [r[0] for r in con.execute("SELECT number FROM schema_changes ORDER BY number")]
    expected = sorted(int(f.name.split("-", 1)[0]) for f in SCHEMA_CHANGES_DIR.glob("*.sql"))
    assert numbers == [n for n, _, _ in schema_changes()] == expected
    assert expected[:4] == [10, 20, 30, 40]


def test_a_database_from_before_the_record_keeps_its_rows_and_gains_the_note(tmp_path):
    """The schema of the first days: no note column, no descriptions table, no record of changes."""
    path = tmp_path / "old.sqlite"
    con = sqlite3.connect(path)
    con.executescript("""
      CREATE TABLE submissions (id TEXT PRIMARY KEY, kind TEXT NOT NULL, type_id TEXT NOT NULL, width_m REAL NOT NULL,
        shape TEXT, color TEXT NOT NULL, coords TEXT NOT NULL, waypoints TEXT, author_id TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
      CREATE TABLE votes (submission_id TEXT NOT NULL REFERENCES submissions(id) ON DELETE CASCADE, device_id TEXT NOT NULL,
        ip_hash TEXT NOT NULL, dir INTEGER NOT NULL CHECK (dir IN (1, -1)), cast_at INTEGER NOT NULL, PRIMARY KEY (submission_id, device_id));
      INSERT INTO submissions VALUES ('old-000001', 'point', 'add-bench', 1.8, 'square', '#7a4fbf', '[[0,0,3]]', NULL, 'author-x', 1, 1);
      INSERT INTO votes VALUES ('old-000001', 'dev-x', 'ip-x', 1, 2);""")
    con.commit(); con.close()
    store = SqliteStore(path)
    sub = store.get_submission("old-000001")
    assert sub["note"] is None and sub["forkedFrom"] is None and sub["votes"] == [{"voterId": "dev-x", "dir": 1, "phase": 0}]
    assert sub.get("existing") is None and sub.get("from") is None  # schema change 90 adds the columns to the old database
    con = sqlite3.connect(path)
    names = dict(con.execute("SELECT number, name FROM schema_changes"))
    assert "found in place" in names[10] and "found in place" not in names[20]


@pytest.mark.skipif(not (HERE / "votes.sqlite").exists(), reason="no local votes database")
def test_a_copy_of_the_local_database_opens_with_every_row(tmp_path):
    copy = tmp_path / "votes.sqlite"
    src = sqlite3.connect(HERE / "votes.sqlite")
    dst = sqlite3.connect(copy)
    src.backup(dst)
    before = (src.execute("SELECT count(*) FROM submissions").fetchone()[0], src.execute("SELECT count(*) FROM votes").fetchone()[0])
    src.close(); dst.close()
    store = SqliteStore(copy)
    subs = store.list_submissions()
    assert len(subs) == before[0]
    con = sqlite3.connect(copy)
    assert con.execute("SELECT count(*) FROM votes").fetchone()[0] == before[1]


@pytest.mark.skipif(not os.environ.get("EXIT12N_TEST_DATABASE_URL"), reason="EXIT12N_TEST_DATABASE_URL names no Postgres to test against")
def test_postgres_store_keeps_the_contract():
    """Runs in a schema of its own, dropped afterwards, so a real database is left as it was."""
    import psycopg
    dsn = os.environ["EXIT12N_TEST_DATABASE_URL"]
    schema = f"exit12n_test_{uuid.uuid4().hex[:8]}"
    with psycopg.connect(dsn, autocommit=True) as con:
        con.execute(f"CREATE SCHEMA {schema}")
    try:
        store = PostgresStore(f"{dsn}{'&' if '?' in dsn else '?'}options=-csearch_path%3D{schema}")
        try:
            contract(store)
            race(store)
            assert store.migrate() == []
        finally:
            store.close()
    finally:
        with psycopg.connect(dsn, autocommit=True) as con:
            con.execute(f"DROP SCHEMA {schema} CASCADE")
