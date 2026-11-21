"""The production-to-staging copy against two schemas of a throwaway Postgres: nothing here reaches Google."""
import importlib.util
import os
import uuid
from pathlib import Path

import pytest

import keep_the_votes as kv
from keep_the_votes import PostgresStore

DSN = os.environ.get("EXIT12N_TEST_DATABASE_URL")


def the_script():
    """The script, loaded from its file (this folder is not on the import path: its files run as scripts)."""
    spec = importlib.util.spec_from_file_location("copy_production_to_staging", Path(__file__).with_name("65-copy-production-to-staging.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod

pytestmark = pytest.mark.skipif(not DSN, reason="EXIT12N_TEST_DATABASE_URL names no Postgres to test against")


def in_schema(schema: str, **more: str) -> str:
    options = f"-csearch_path%3D{schema}" + "".join(f"%20-c%20{k}%3D{v}" for k, v in more.items())
    return f"{DSN}{'&' if '?' in DSN else '?'}options={options}"


@pytest.fixture
def databases():
    """`production`: a schema as production is today (every change before 99), with rows. `staging`: a full store."""
    import psycopg
    from psycopg.rows import dict_row
    prod, stag = f"copy_prod_{uuid.uuid4().hex[:8]}", f"copy_stag_{uuid.uuid4().hex[:8]}"
    with psycopg.connect(DSN, autocommit=True) as con:
        con.execute(f"CREATE SCHEMA {prod}")
        con.execute(f"CREATE SCHEMA {stag}")
    with psycopg.connect(in_schema(prod), autocommit=True) as con:
        con.execute("CREATE TABLE schema_changes (number INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at BIGINT NOT NULL)")
        for number, name, sql in kv.schema_changes():
            if number >= 99:
                continue
            for stmt in kv.statements(sql):
                con.execute(stmt)
            con.execute("INSERT INTO schema_changes VALUES (%s,%s,%s)", (number, name, 1))
        subs = [("bench-a1", "ann", 100, "add-bench", 7.6, None), ("tree-a2", "ann", 300, "add-tree", 40.0, None), ("gone-a3", "ann", 200, "remove-tree", 3.0, None),
                ("truck-b1", "bob", 150, "food-truck", 32.8, 32.8), ("hidden-b2", "bob", 400, "add-bench", 1.8, None)]
        for sid, author, at, kind, w, l in subs:
            con.execute("INSERT INTO submissions (id,kind,type_id,width_m,shape,color,coords,author_id,created_at,updated_at,note,length_m) VALUES (%s,'point',%s,%s,'square','#777777','[[0,0,0]]',%s,%s,%s,%s,%s)",
                        (sid, kind, w, author, at, at + 5, "a note" if sid == "bench-a1" else None, l))
        # as production stamps them: a proposal's created_at is the browser's clock, its author's + the server's 5 ms later
        # (the row's updated_at); hidden-b2's author took the + back
        votes = [("bench-a1", "ann", 105, 1), ("tree-a2", "ann", 305, 1), ("gone-a3", "ann", 205, 1), ("truck-b1", "bob", 155, 1),
                 ("bench-a1", "bob", 500, -1), ("truck-b1", "ann", 250, 1), ("bench-a1", "cy", 0, 1)]
        for sid, user, at, direction in votes:
            con.execute("INSERT INTO votes VALUES (%s,%s,%s,%s,%s)", (sid, user, "ip-" + user, direction, at))
        con.execute("INSERT INTO people VALUES ('ann','ann','Ann',NULL,90)")
    staging = PostgresStore(in_schema(stag))
    try:
        yield {"prod": prod, "stag": stag, "staging": staging,
               "read": lambda: psycopg.connect(in_schema(prod, default_transaction_read_only="on"), row_factory=dict_row),
               "write": lambda: psycopg.connect(in_schema(stag), row_factory=dict_row),
               "plain": lambda schema: psycopg.connect(in_schema(schema), row_factory=dict_row, autocommit=True)}
    finally:
        staging.close()
        with psycopg.connect(DSN, autocommit=True) as con:
            con.execute(f"DROP SCHEMA {prod} CASCADE")
            con.execute(f"DROP SCHEMA {stag} CASCADE")


def run(d, dry_run):
    mod = the_script()
    with d["read"]() as production, d["write"]() as staging:
        return mod.copy(production, staging, dry_run=dry_run)


def table(d, schema, sql):
    with d["plain"](schema) as con:
        return [dict(r) for r in con.execute(sql).fetchall()]


def test_a_dry_run_counts_and_writes_nothing(databases):
    d = databases
    out = run(d, dry_run=True)
    assert out["mode"].startswith("dry run") and out["production"]["submissions"] == 5 and out["production"]["votes"] == 7
    assert out["copied"] == {"submissions": 5, "new": 5, "updated": 0, "votes": 7, "placements": 4, "users": 3, "people": 1}
    assert d["staging"].list_submissions() == [] and table(d, d["stag"], "SELECT COUNT(*) AS n FROM users")[0]["n"] == 0


def test_the_copy_keeps_ids_votes_and_times_and_derives_what_change_99_would(databases):
    d = databases
    out = run(d, dry_run=False)
    assert out["mode"] == "written" and out["staging_after"]["submissions"] == 5 and out["staging_after"]["votes"] == 7
    got = {s["id"]: s for s in d["staging"].list_submissions()}
    assert set(got) == {"bench-a1", "tree-a2", "gone-a3", "truck-b1", "hidden-b2"}
    assert got["bench-a1"]["authorId"] == "ann" and got["bench-a1"]["note"] == "a note" and got["bench-a1"]["widthM"] == 7.6   # over a bench's limit, as stored
    assert got["truck-b1"]["widthM"] == 32.8 and got["truck-b1"]["lengthM"] == 32.8
    assert got["hidden-b2"]["votes"] == []                                                              # hidden, as production has it
    assert sorted((v["voterId"], v["dir"]) for v in got["bench-a1"]["votes"]) == [("ann", 1), ("bob", -1), ("cy", 1)]
    assert d["staging"].user_state("ann")["placements"] == 2 and d["staging"].user_state("bob")["placements"] == 2
    # the + that came with a placement is of that placement's phase (not one late), a vote elsewhere of the phase by then
    by = {(v["voterId"], sid): v["phase"] for sid, s in got.items() for v in s["votes"]}
    assert got["bench-a1"]["phase"] == 1 and by[("ann", "bench-a1")] == 1 and got["tree-a2"]["phase"] == 2 and by[("ann", "tree-a2")] == 2
    assert by[("ann", "truck-b1")] == 2 and by[("bob", "bench-a1")] == 3 and by[("cy", "bench-a1")] is None
    assert {r["device_id"]: r["name"] for r in table(d, d["stag"], "SELECT * FROM people")} == {"ann": "Ann"}
    # exactly what the real migration makes of production: migrate the production schema itself and compare
    PostgresStore(in_schema(d["prod"])).close()
    for sql in ("SELECT id, phase, created_at, updated_at, author_id, width_m FROM submissions ORDER BY id",
                "SELECT submission_id, device_id, ip_hash, dir, cast_at, phase FROM votes ORDER BY submission_id, device_id",
                "SELECT user_id, submission_id, phase, how, at FROM placements ORDER BY user_id, submission_id",
                "SELECT id, kind, placements FROM users ORDER BY id"):
        assert table(d, d["stag"], sql) == table(d, d["prod"], sql), sql


def test_running_it_again_copies_nothing_twice_and_leaves_stagings_own_rows(databases):
    d = databases
    run(d, dry_run=False)
    store = d["staging"]
    # a tester on staging: their own proposal, their vote on a copied one, and a joint vote on two copied ones
    own = {"id": "tester-own-1", "kind": "point", "typeId": "add-tree", "widthM": 3, "shape": "circle", "color": "#6f9b2c", "coords": [[5, 5, 0]], "waypoints": None, "createdAt": None, "note": None}
    store.add_submission(own, "tester", "ip-t", 9000)
    store.cast_vote("bench-a1", "tester", "ip-t", 1, 9001)
    joint = store.save_joint(["bench-a1", "tree-a2"], 9002)
    store.vote_joint(joint["id"], ["bench-a1", "tree-a2"], "tester", 1, 9003)
    # production moves on: bob takes back his − on the bench, and a new proposal appears
    with d["plain"](d["prod"]) as con:
        con.execute("DELETE FROM votes WHERE submission_id='bench-a1' AND device_id='bob'")
        con.execute("INSERT INTO submissions (id,kind,type_id,width_m,shape,color,coords,author_id,created_at,updated_at) VALUES ('late-c1','point','add-tree',2,'circle','#777777','[[1,1,0]]','cy',600,600)")
        con.execute("INSERT INTO votes VALUES ('late-c1','cy','ip-cy',1,600)")
    out = run(d, dry_run=False)
    assert out["copied"]["new"] == 1 and out["copied"]["updated"] == 5 and out["copied"]["submissions"] == 6
    got = {s["id"]: s for s in store.list_submissions()}
    assert len(got) == 7 and "tester-own-1" in got
    assert sorted((v["voterId"], v["dir"]) for v in got["bench-a1"]["votes"]) == [("ann", 1), ("cy", 1), ("tester", 1)]   # bob's is gone, the tester's stays
    assert len(store.list_joints()[0]["votes"]) == 2 and store.user_state("tester")["placements"] == 1
    again = run(d, dry_run=False)
    assert again["copied"]["new"] == 0 and again["staging_after"] == out["staging_after"]


def test_a_connection_that_could_write_to_production_is_refused(databases):
    d = databases
    mod = the_script()
    with d["write"]() as not_read_only, d["write"]() as staging:
        with pytest.raises(RuntimeError, match="not read-only"):
            mod.copy(not_read_only, staging, dry_run=True)


def test_the_read_only_connection_cannot_write(databases):
    import psycopg
    with databases["read"]() as production:
        with pytest.raises(psycopg.errors.ReadOnlySqlTransaction):
            production.execute("DELETE FROM votes")
