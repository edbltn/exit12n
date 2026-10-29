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
    assert got["authorId"] == "author-a" and got["createdAt"] == 1000 and got["votes"] == [{"voterId": "author-a", "dir": 1}] and got["coords"] == [[1, 2, 3.5]]
    assert got["forkedFrom"] is None and got["othersVoted"] is False
    with pytest.raises(Exists):
        store.add_submission(SUB, "author-a", "ip-1", 1001)
    store.add_submission(LINE, "author-b", "ip-2", 2000)
    assert [s["id"] for s in store.list_submissions()] == ["line-000001", "sub-000001"]  # by created_at: the line says 5
    assert store.author_of("sub-000001") == "author-a" and store.author_of("nope") is None
    # votes: one per device, replaced on change, removed on 0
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
    own_edits(store)
    forks(store)


def own_edits(store) -> None:
    """A drawing is always its author's to change or delete, whoever else has voted on it; others_voted only says so."""
    sub = {**SUB, "id": "own-000001"}
    store.add_submission(sub, "author-a", "ip-1", 5000)
    assert not store.others_voted("own-000001", "author-a") and store.get_submission("own-000001")["othersVoted"] is False
    store.cast_vote("own-000001", "dev-b", "ip-2", -1, 5003)  # someone else votes (against counts too)
    assert store.others_voted("own-000001", "author-a") and store.get_submission("own-000001")["othersVoted"] is True
    edited = store.update_submission("own-000001", {**sub, "widthM": 9.0}, 5004)
    assert edited["widthM"] == 9.0 and len(edited["votes"]) == 2  # their vote stays with it
    store.delete_submission("own-000001")  # and its votes go with it
    assert store.get_submission("own-000001") is None
    store.delete_submission("own-000001")  # already gone: nothing to do


def forks(store) -> None:
    """Someone else's drawing, changed by me: a new drawing of mine that remembers the one it came from."""
    store.add_submission({**SUB, "id": "orig-000001"}, "author-a", "ip-1", 6000)
    fork = store.add_submission({**SUB, "id": "fork-000001", "widthM": 5.0, "forkedFrom": "orig-000001"}, "dev-b", "ip-2", 6001)
    assert fork["forkedFrom"] == "orig-000001" and fork["authorId"] == "dev-b" and fork["votes"] == [{"voterId": "dev-b", "dir": 1}]
    orig = store.get_submission("orig-000001")
    assert orig["widthM"] == 1.5 and orig["votes"] == [{"voterId": "author-a", "dir": 1}] and orig["forkedFrom"] is None
    store.delete_submission("fork-000001"); store.delete_submission("orig-000001")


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
        store.update_submission("race-000001", {**sub, "note": "moved"}, 3)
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
    store.delete_submission("race-000001")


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
    assert sub["note"] is None and sub["forkedFrom"] is None and sub["votes"] == [{"voterId": "dev-x", "dir": 1}]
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
