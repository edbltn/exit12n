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
from keep_the_votes import Exists, LockedByVotes, Missing, PostgresStore, SqliteStore, schema_changes

HERE = Path(__file__).resolve().parent
SUB = {"id": "sub-000001", "kind": "point", "typeId": "add-tree", "widthM": 1.5, "shape": "circle", "color": "#6f9b2c",
       "coords": [[1, 2, 3.5]], "waypoints": None, "createdAt": None, "note": None}
LINE = {"id": "line-000001", "kind": "line", "typeId": "add-bike-lane", "widthM": 1.5, "shape": None, "color": "#00a650",
        "coords": [[0, 0, 1], [1, 0, 1.5], [2, 0, 2]], "waypoints": [[0, 0, 1], [2, 0, 2]], "createdAt": 5, "note": "a lane"}


def contract(store) -> None:
    """What every store must do; the same checks run on SQLite and on Postgres."""
    store.ping()
    assert store.list_submissions() == []
    got = store.add_submission(SUB, "author-a", 1000)
    assert got["authorId"] == "author-a" and got["createdAt"] == 1000 and got["votes"] == [] and got["coords"] == [[1, 2, 3.5]]
    with pytest.raises(Exists):
        store.add_submission(SUB, "author-a", 1001)
    store.add_submission(LINE, "author-b", 2000)
    assert [s["id"] for s in store.list_submissions()] == ["line-000001", "sub-000001"]  # by created_at: the line says 5
    assert store.author_of("sub-000001") == "author-a" and store.author_of("nope") is None
    # votes: one per device, replaced on change, removed on 0 (the remaining one the author's own, so the edits below are allowed)
    assert store.cast_vote("sub-000001", "author-a", "ip-1", 1, 3000)["votes"] == [{"voterId": "author-a", "dir": 1}]
    store.cast_vote("sub-000001", "dev-b", "ip-1", -1, 3001)
    assert sum(v["dir"] for v in store.cast_vote("sub-000001", "author-a", "ip-1", -1, 3002)["votes"]) == -2
    assert len(store.cast_vote("sub-000001", "dev-b", "ip-1", 0, 3003)["votes"]) == 1
    with pytest.raises(Missing):
        store.cast_vote("nope", "dev-a", "ip-1", 1, 3004)
    edited = store.update_submission("sub-000001", {**SUB, "widthM": 4.0, "note": "shade"}, 4000)
    assert edited["widthM"] == 4.0 and edited["note"] == "shade" and len(edited["votes"]) == 1
    assert edited["rotationDeg"] is None and edited["label"] is None
    # a placed shape turns, and a "create your own" proposal carries its name
    turned = store.update_submission("sub-000001", {**SUB, "rotationDeg": 32.5, "label": "Reading garden"}, 4001)
    assert turned["rotationDeg"] == 32.5 and turned["label"] == "Reading garden"
    store.delete_submission("sub-000001")
    assert store.get_submission("sub-000001") is None
    line = store.get_submission("line-000001")
    assert line and line["waypoints"] == [[0, 0, 1], [2, 0, 2]] and line["shape"] is None and line["note"] == "a lane"
    # hotspot descriptions: open, re-open keeps the description, close
    row = {"hotspot_id": "hs-p-1", "turn": 1, "room_url": "http://x/1", "prompt": "p", "name": "n", "description": None, "opened_at": 10}
    assert store.save_description(row)["closed_at"] is None
    store.close_description("hs-p-1", 1, "Benches.", 20)
    assert store.description("hs-p-1")["description"] == "Benches."
    again = store.save_description({**row, "turn": 2, "room_url": "http://x/2", "description": "Benches.", "opened_at": 30})
    assert again["turn"] == 2 and again["description"] == "Benches." and again["closed_at"] is None
    locks(store)


def locks(store) -> None:
    """A drawing is its author's to change until someone else votes on it (either way); then it is fixed."""
    sub = {**SUB, "id": "lock-000001"}
    store.add_submission(sub, "author-a", 5000)
    store.cast_vote("lock-000001", "author-a", "ip-1", 1, 5001)  # the author's own + places it, and does not fix it
    assert not store.others_voted("lock-000001", "author-a") and store.get_submission("lock-000001")["lockedByOthers"] is False
    assert store.update_submission("lock-000001", {**sub, "widthM": 3.0}, 5002)["widthM"] == 3.0
    store.cast_vote("lock-000001", "dev-b", "ip-1", -1, 5003)  # someone else votes (against counts too)
    assert store.others_voted("lock-000001", "author-a") and store.get_submission("lock-000001")["lockedByOthers"] is True
    for write in (lambda: store.update_submission("lock-000001", {**sub, "widthM": 9.0}, 5004), lambda: store.delete_submission("lock-000001")):
        with pytest.raises(LockedByVotes) as e:
            write()
        assert e.value.votes == 2
    assert store.get_submission("lock-000001")["widthM"] == 3.0
    store.cast_vote("lock-000001", "dev-b", "ip-1", 0, 5005)  # taken back: the author's again
    store.delete_submission("lock-000001")
    assert store.get_submission("lock-000001") is None
    store.delete_submission("lock-000001")  # already gone: nothing to do


def race(store) -> None:
    """A PUT racing a vote never lands after it. The PUT checks the votes and then, before writing, waits;
    the vote arrives in that gap. It must wait for the PUT to commit (the check and the write are one
    transaction holding the lock), and the PUT after it must be refused."""
    sub = {**SUB, "id": "race-000001"}
    store.add_submission(sub, "author-a", 1)
    store.cast_vote("race-000001", "author-a", "ip-a", 1, 2)
    checked, done = threading.Event(), {}
    real = store._voters

    def slow(cur, sid):
        got = real(cur, sid)
        checked.set()
        time.sleep(0.4)
        return got

    store._voters = slow

    def put():
        store.update_submission("race-000001", {**sub, "note": "moved"}, 3)
        done["put"] = time.monotonic()

    def vote():
        checked.wait(5)
        store.cast_vote("race-000001", "dev-b", "ip-b", 1, 4)
        done["vote"] = time.monotonic()

    threads = [threading.Thread(target=put), threading.Thread(target=vote)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(10)
    store._voters = real
    assert done["put"] < done["vote"], "the vote landed while the PUT stood between its check and its write"
    with pytest.raises(LockedByVotes):
        store.update_submission("race-000001", {**sub, "note": "again"}, 5)
    got = store.get_submission("race-000001")
    assert got["note"] == "moved" and len(got["votes"]) == 2
    store.cast_vote("race-000001", "dev-b", "ip-b", 0, 6)
    store.delete_submission("race-000001")


def test_sqlite_store_keeps_the_contract(tmp_path):
    contract(SqliteStore(tmp_path / "t.sqlite"))


def test_a_put_racing_a_vote_on_sqlite_never_lands_after_it(tmp_path):
    race(SqliteStore(tmp_path / "t.sqlite"))


def test_counting_by_ip_collapses_devices(tmp_path):
    store = SqliteStore(tmp_path / "t.sqlite", count_by="ip")
    store.add_submission(SUB, "author-a", 1)
    for dev in ("dev-a", "dev-b", "dev-c"):
        store.cast_vote("sub-000001", dev, "ip-1", 1, 2)
    assert store.get_submission("sub-000001")["votes"] == [{"voterId": "ip-1", "dir": 1}]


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
    assert sub["note"] is None and sub["votes"] == [{"voterId": "dev-x", "dir": 1}]
    assert store.description("hs-none") is None  # the descriptions table now exists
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
