"""Migration rehearsals and transaction contracts, on both disposable SQL engines."""
import json
import os
import threading
import uuid
from concurrent.futures import ThreadPoolExecutor

import pytest
import keep_the_votes as kv

SUB = {"id": "proposal-0001", "kind": "point", "typeId": "add-bench", "widthM": 2, "shape": "circle", "color": "#777777", "coords": [[1, 2, 0]]}


@pytest.fixture(params=["sqlite", "postgres"])
def store(request, tmp_path):
    if request.param == "sqlite":
        yield kv.SqliteStore(tmp_path / "votes.sqlite")
        return
    import psycopg
    dsn = os.environ.get("EXIT12N_TEST_DATABASE_URL")
    if not dsn:
        pytest.skip("throwaway Postgres unavailable")
    schema = "track_b_" + uuid.uuid4().hex
    with psycopg.connect(dsn, autocommit=True) as con:
        con.execute(f"CREATE SCHEMA {schema}")
    st = kv.PostgresStore(dsn + ("&" if "?" in dsn else "?") + f"options=-csearch_path%3D{schema}")
    try:
        yield st
    finally:
        st.close()
        with psycopg.connect(dsn, autocommit=True) as con:
            con.execute(f"DROP SCHEMA {schema} CASCADE")


def old_dump(store):
    """Rebuild exactly the pre-99 schema, seed dump-shaped data, then run the real loader."""
    with store._tx(write=True) as cur:
        for table in ["system_seeds", "admin_removals", "joint_votes", "joints", "placements", "sign_in_codes", "sessions", "users", "votes", "submissions", "schema_changes", "people", "voice_log", "decision_cache", "resolved_types", "hotspot_descriptions"]:
            cur.execute(f"DROP TABLE IF EXISTS {table}")
        cur.execute("CREATE TABLE schema_changes (number INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at BIGINT NOT NULL)")
        for number, name, sql in kv.schema_changes():
            if number >= 99:
                continue
            for stmt in kv.statements(sql):
                cur.execute(stmt)
            cur.execute(store._q("INSERT INTO schema_changes VALUES (?,?,?)"), (number, name, 1))
        for sid, author, at, kind, fork in [("first", "a", 100, "add-bench", None), ("hidden", "a", 100, "add-bench", None), ("fork", "a", 300, "add-bench", "first"), ("removal", "a", 250, "remove-tree", None), ("other", "b", 200, "add-tree", None)]:
            cur.execute(store._q("INSERT INTO submissions (id,kind,type_id,width_m,color,coords,author_id,created_at,updated_at,forked_from) VALUES (?,?,?,?,?,?,?,?,?,?)"), (sid, "point", kind, 2, "#777777", "[[0,0,0]]", author, at, at, fork))
        for sid, user, at, direction in [("first", "a", 100, 1), ("fork", "a", 300, 1), ("removal", "a", 250, 1), ("first", "b", 400, -1), ("other", "b", 200, 1), ("other", "c", 0, 1)]:
            cur.execute(store._q("INSERT INTO votes VALUES (?,?,?,?,?)"), (sid, user, "ip-" + user, direction, at))
        cur.execute(store._q("INSERT INTO people VALUES (?,?,?,?,?)"), ("name-only", "name-only", "Kept name", None, 90))
        before = store._all(cur, "SELECT * FROM submissions ORDER BY id"), store._all(cur, "SELECT * FROM votes ORDER BY submission_id,device_id")
    return before


def test_migration_from_old_dump_preserves_rows_and_backfills_by_hand(store):
    before_subs, before_votes = old_dump(store)
    assert store.migrate() == ["99-know-the-users-and-their-turns", "100-keep-the-email-and-what-admins-remove", "101-reverse-the-placement-turn", "102-seed-the-city-proposals"]  # in number order: 100 after 99
    with store._tx() as cur:
        subs = store._all(cur, "SELECT * FROM submissions ORDER BY id")
        votes = store._all(cur, "SELECT * FROM votes ORDER BY submission_id,device_id")
        assert [{k: v for k, v in r.items() if k not in {"phase", "turn_order"}} for r in subs] == before_subs
        assert [{k: v for k, v in r.items() if k not in {"phase", "turn_order"}} for r in votes] == before_votes
        assert {r["id"]: r["phase"] for r in subs} == {"first": 0, "hidden": 1, "fork": 2, "removal": 2, "other": 0}
        assert {(r["submission_id"], r["device_id"]): r["phase"] for r in votes} == {("first", "a"): 0, ("first", "b"): 1, ("fork", "a"): 2, ("removal", "a"): 2, ("other", "b"): 0, ("other", "c"): 0}
        assert {r["id"]: r["placements"] for r in store._all(cur, "SELECT * FROM users")} == {"a": 3, "b": 1, "c": 0, "name-only": 0}
        assert store._one(cur, "SELECT name FROM people WHERE device_id='name-only'")["name"] == "Kept name"
    assert store.migrate() == []


def test_migration_uses_recorded_vote_timing_when_client_and_server_clocks_differ(store):
    """R10 uses recorded times; an initial vote later than browser creation can count the placement.
    Historical clock skew is not recoverable from these rows, so do not guess an earlier cast time."""
    old_dump(store)
    with store._tx(write=True) as cur:
        add = lambda sid, author, created, updated: cur.execute(store._q("INSERT INTO submissions (id,kind,type_id,width_m,color,coords,author_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)"), (sid, "point", "add-bench", 2, "#777777", "[[0,0,0]]", author, created, updated))  # noqa: E731
        vote = lambda sid, user, at, direction=1: cur.execute(store._q("INSERT INTO votes VALUES (?,?,?,?,?)"), (sid, user, "ip-" + user, direction, at))  # noqa: E731
        add("clocked-1", "d", 500, 520); vote("clocked-1", "d", 520)         # the browser said 500, the server stamped 520
        add("clocked-2", "d", 600, 640); vote("clocked-2", "d", 640)
        vote("other", "d", 700)                                               # someone else's, after two placements
        add("revoted", "e", 700, 705); vote("revoted", "e", 900)              # the + taken back and given again later, never edited
        add("edited", "f", 800, 1000); vote("edited", "f", 805)               # the + of its placement; the row edited afterwards
    store.migrate()
    with store._tx() as cur:
        phase = {r["id"]: r["phase"] for r in store._all(cur, "SELECT id, phase FROM submissions")}
        votes = {(r["submission_id"], r["device_id"]): r["phase"] for r in store._all(cur, "SELECT * FROM votes")}
    assert (phase["clocked-1"], phase["clocked-2"], phase["revoted"], phase["edited"]) == (0, 1, 0, 0)
    assert votes[("clocked-1", "d")] == 1 and votes[("clocked-2", "d")] == 2    # its recorded cast time follows creation
    assert votes[("other", "d")] == 2                                           # a vote elsewhere counts both placements
    assert votes[("revoted", "e")] == 1                                         # recast later: the phase e was in by then
    assert votes[("edited", "f")] == 1
    assert votes[("first", "a")] == 0 and votes[("fork", "a")] == 2 and votes[("first", "b")] == 1  # the rest as before


def test_two_racing_placements_have_consecutive_phases_and_undo_keeps_counter(store):
    with ThreadPoolExecutor(2) as pool:
        rows = list(pool.map(lambda i: store.add_submission({**SUB, "id": f"proposal-{i:04d}"}, "a", "ip-a", 100 + i), range(2)))
    assert sorted(r["phase"] for r in rows) == [0, 1]
    assert sorted(r["votes"][0]["phase"] for r in rows) == [0, 1]
    store.cast_vote(rows[0]["id"], "a", "ip-a", 0, 200)
    assert store.cast_vote(rows[0]["id"], "a", "ip-a", 1, 201)["votes"][0]["phase"] == 2
    store.delete_submission(rows[0]["id"], "a")
    assert store.user_state("a")["placements"] == 2


@pytest.mark.parametrize("prior", [None, -1, 1])
def test_instead_and_undo_are_atomic_idempotent_and_restore_previous_vote(store, prior):
    mine = store.add_submission(SUB, "a", "ip-a", 100)
    store.add_submission({**SUB, "id": "other-first"}, "b", "ip-b", 101)
    target = store.add_submission({**SUB, "id": "target-0001"}, "b", "ip-b", 102)
    if prior:
        store.cast_vote(target["id"], "a", "ip-a", prior, 103)
    pair = store.take_instead(mine["id"], target["id"], "a", "ip-a", 200)
    assert pair["mine"]["votes"] == [] and pair["target"]["phase"] == 1
    assert store.take_instead(mine["id"], target["id"], "a", "ip-a", 201) == pair
    assert store.user_state("a")["placements"] == 1
    undone = store.undo_instead(mine["id"], target["id"], "a", "ip-a", 202)
    assert undone["mine"]["votes"] == [{"voterId": "a", "dir": 1, "phase": 1}]
    assert undone["target"]["phase"] == 1
    assert next((v["dir"] for v in undone["target"]["votes"] if v["voterId"] == "a"), None) == prior
    assert store.undo_instead(mine["id"], target["id"], "a", "ip-a", 203) == undone
    assert store.take_instead(mine["id"], target["id"], "a", "ip-a", 204)["target"]["phase"] == 1


def test_instead_refusal_rolls_back_and_joint_votes_have_independent_phases(store):
    store.add_submission(SUB, "a", "ip-a", 100)
    store.add_submission({**SUB, "id": "target-0001"}, "b", "ip-b", 101)
    store.cast_vote(SUB["id"], "b", "ip-b", -1, 102)
    before = store.list_submissions()
    with pytest.raises(kv.Conflict):
        store.take_instead(SUB["id"], "target-0001", "a", "ip-a", 103)
    assert store.list_submissions() == before
    j = store.save_joint(["target-0001", SUB["id"], SUB["id"]], 104)
    assert j == store.save_joint([SUB["id"], "target-0001"], 105)
    assert j["members"] == sorted([SUB["id"], "target-0001"])
    voted = store.vote_joint(j["id"], [SUB["id"]], "a", 1, 106)
    assert voted["votes"] == [{"voterId": "a", "submissionId": SUB["id"], "phase": 1}]
    store.add_submission({**SUB, "id": "next-000001"}, "a", "ip-a", 107)
    assert store.vote_joint(j["id"], [SUB["id"]], "a", 1, 108) == voted
    assert store.vote_joint(j["id"], [SUB["id"]], "a", 0, 109)["votes"] == []
    assert store.get_submission(SUB["id"])["votes"] == before[0]["votes"]
    assert store.list_joints() == [j]
    for ids in [[SUB["id"]], [SUB["id"], "unknown"], [str(i) for i in range(51)]]:
        with pytest.raises(kv.BadJoint):
            store.save_joint(ids, 110)


def test_take_fault_after_first_vote_rolls_back_entire_transaction(store, monkeypatch):
    store.add_submission(SUB, "a", "ip-a", 100)
    store.add_submission({**SUB, "id": "target-0001"}, "b", "ip-b", 101)
    before, user = store.list_submissions(), store.user_state("a")
    real = store._direct_vote
    def fail_after_mine(cur, sid, *args):
        real(cur, sid, *args)
        if sid == SUB["id"]:
            raise RuntimeError("simulated connection failure after mine was hidden")
    monkeypatch.setattr(store, "_direct_vote", fail_after_mine)
    with pytest.raises(RuntimeError):
        store.take_instead(SUB["id"], "target-0001", "a", "ip-a", 102)
    assert store.list_submissions() == before and store.user_state("a") == user
    with store._tx() as cur:
        assert store._placement(cur, "a", SUB["id"]) is not None
        assert store._placement(cur, "a", "target-0001") is None


def test_accounts_codes_and_sessions_on_both_engines(store):
    import sign_in_with_city_edit as auth
    store.add_submission(SUB, "anonymous-a", "ip-a", 100)
    store.add_submission({**SUB, "id": "second-00001"}, "anonymous-b", "ip-b", 101)
    before = store.list_submissions()
    code = auth.complete_sign_in(store, "anonymous-a", "anonymous-a", "subject-one", "Account", 102)
    answer = auth.redeem_code(store, code, 103, "anonymous-a")
    assert answer["userId"] == "anonymous-a" and answer["rotateDevice"] is True
    assert auth.redeem_code(store, code, 104, "anonymous-a") is None
    assert auth.session_user(store, answer["token"], 105)["kind"] == "account"
    second = auth.complete_sign_in(store, "anonymous-b", "anonymous-b", "subject-one", "Other name", 106)
    joined = auth.redeem_code(store, second, 107, "anonymous-b")
    assert joined["userId"] == "anonymous-a" and joined["rotateDevice"] is False and joined["name"] == "Account"
    assert store.user_state("anonymous-b")["kind"] == "anon"
    assert store.list_submissions() == before
    auth.revoke_session(store, answer["token"], 108)
    assert auth.session_user(store, answer["token"], 109) is None
    assert auth.session_user(store, joined["token"], 107 + auth.SESSION_MAX_AGE_MS) is None
    with pytest.raises(ValueError):
        auth.complete_sign_in(store, "anonymous-a", "anonymous-a", "subject-two", "Intruder", 110)


def test_racing_promotions_find_one_account_and_redeem_is_one_time(store):
    import sign_in_with_city_edit as auth
    with ThreadPoolExecutor(2) as pool:
        codes = list(pool.map(lambda u: (auth.complete_sign_in(store, u, u, "same-subject", "Name", 100), u), ["a", "b"]))
    with ThreadPoolExecutor(2) as pool:
        sessions = list(pool.map(lambda c: auth.redeem_code(store, c[0], 101, c[1]), codes))
    assert len({s["userId"] for s in sessions}) == 1
    assert sorted(s["rotateDevice"] for s in sessions) == [False, True]
    code = auth.complete_sign_in(store, "c", "c", "same-subject", "Ignored", 102)
    with ThreadPoolExecutor(2) as pool:
        answers = list(pool.map(lambda _: auth.redeem_code(store, code, 103, "c"), range(2)))
    assert sum(answer is not None for answer in answers) == 1


def test_code_redeems_on_a_second_store_instance(store):
    import sign_in_with_city_edit as auth
    code = auth.complete_sign_in(store, "a", "a", "subject-one", "Name", 100)
    other = kv.SqliteStore(store.path) if store.kind == "sqlite" else kv.PostgresStore(store.pool.conninfo)
    try:
        session = auth.redeem_code(other, code, 101, "a")
        assert session and auth.session_user(store, session["token"], 102)["id"] == "a"
        assert auth.redeem_code(store, code, 103, "a") is None
    finally:
        if other.kind == "postgres":
            other.close()


def test_an_uncounted_removal_cannot_impersonate_a_take_with_the_same_phase(store):
    store.add_submission({**SUB, "id": "removal-0001", "typeId": "remove-tree"}, "a", "ip-a", 100)
    store.add_submission(SUB, "a", "ip-a", 101)
    store.add_submission({**SUB, "id": "target-0001"}, "b", "ip-b", 102)
    store.take_instead(SUB["id"], "target-0001", "a", "ip-a", 103)
    before = store.list_submissions()
    with pytest.raises(kv.Conflict):
        store.undo_instead("removal-0001", "target-0001", "a", "ip-a", 104)
    assert store.list_submissions() == before

    # Editing the uncounted removal into another type must not make it the origin either.
    store.update_submission("removal-0001", {**SUB, "id": "removal-0001"}, 105, "a")
    before = store.list_submissions()
    with pytest.raises(kv.Conflict):
        store.undo_instead("removal-0001", "target-0001", "a", "ip-a", 106)
    with pytest.raises(kv.Conflict):
        store.take_instead("removal-0001", "target-0001", "a", "ip-a", 107)
    assert store.list_submissions() == before
    assert store.undo_instead(SUB["id"], "target-0001", "a", "ip-a", 108)["mine"]["votes"][0]["phase"] == 1


def test_zero_based_turns_and_explicit_placement_undo_redo(store):
    assert store.user_state('new')['placements'] == 0
    first = store.add_submission({**SUB, 'id': 'turn-first'}, 'new', 'ip', 100)
    assert first['phase'] == 0
    assert first['votes'][0]['phase'] == 0
    assert store.user_state('new')['placements'] == 1
    store.cast_vote(first['id'], 'new', 'ip', 0, 101)
    assert store.user_state('new')['placements'] == 1
    assert store.cast_vote(first['id'], 'new', 'ip', 1, 102)['votes'][0]['phase'] == 1
    undone = store.set_placement_active(first['id'], 'new', 'ip', False, 103)
    assert undone['phase'] == 0 and undone['submission']['votes'] == []
    assert store.set_placement_active(first['id'], 'new', 'ip', False, 104) == undone
    redone = store.set_placement_active(first['id'], 'new', 'ip', True, 105)
    assert redone['phase'] == 1 and redone['submission']['phase'] == 0
    assert store.set_placement_active(first['id'], 'new', 'ip', True, 106) == redone
    with pytest.raises(kv.Conflict):
        store.set_placement_active(first['id'], 'other', 'ip', False, 107)


def test_parallel_tabs_place_and_undo_exactly_once(store):
    with ThreadPoolExecutor(4) as pool:
        rows = list(pool.map(lambda i: store.add_submission({**SUB, 'id': f'turn-parallel-{i}'}, 'tabs', 'ip', 200+i), range(4)))
    assert sorted(r['phase'] for r in rows) == [0, 1, 2, 3]
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(lambda _: store.set_placement_active(rows[0]['id'], 'tabs', 'ip', False, 300), range(4)))
    assert store.user_state('tabs')['placements'] == 3
    with ThreadPoolExecutor(4) as pool:
        list(pool.map(lambda _: store.set_placement_active(rows[0]['id'], 'tabs', 'ip', True, 301), range(4)))
    assert store.user_state('tabs')['placements'] == 4


def test_turn_backfill_is_zero_based_and_dry_run_writes_nothing(store):
    from backfill_the_turns import backfill_turns
    old_dump(store)
    store.migrate()
    with store._tx(write=True) as cur:
        assert store._one(cur, "SELECT phase FROM submissions WHERE id='first'")['phase'] == 0
        assert store._one(cur, "SELECT phase FROM submissions WHERE id='fork'")['phase'] == 2
        cur.execute("UPDATE submissions SET phase=99 WHERE id='first'")
        before = store._all(cur, 'SELECT * FROM submissions')
        plan = backfill_turns(store, cur, dry_run=True)
        assert plan['proposals_changed'] == 1
        assert store._all(cur, 'SELECT * FROM submissions') == before
        backfill_turns(store, cur)
        assert backfill_turns(store, cur, dry_run=True)['proposals_changed'] == 0
    assert store.migrate() == []


def test_instead_keeps_original_objects_phase_and_casts_at_current_turn(store):
    store.add_submission({**SUB, 'id': 'my-first'}, 'me', 'ip', 100)
    store.add_submission({**SUB, 'id': 'their-first'}, 'them', 'ip', 101)
    target = store.add_submission({**SUB, 'id': 'their-second'}, 'them', 'ip', 102)
    pair = store.take_instead('my-first', target['id'], 'me', 'ip', 103)
    assert pair['target']['phase'] == 1
    assert next(v for v in pair['target']['votes'] if v['voterId'] == 'me')['phase'] == 1
    assert store.user_state('me')['placementIds'] == ['their-second']
    store.undo_instead('my-first', target['id'], 'me', 'ip', 104)
    assert store.user_state('me')['placementIds'] == ['my-first']


def test_backfill_does_not_erase_lifetime_placements_deleted_without_undo(store):
    from backfill_the_turns import backfill_turns
    store.add_submission(SUB, 'me', 'ip', 100)
    store.delete_submission(SUB['id'], 'me')
    with store._tx(write=True) as cur:
        backfill_turns(store, cur)
    assert store.user_state('me')['placements'] == 1


def test_an_undone_placement_cannot_be_taken_instead(store):
    store.add_submission(SUB, 'me', 'ip', 100)
    store.add_submission({**SUB, 'id': 'neighbour'}, 'them', 'ip', 101)
    store.set_placement_active(SUB['id'], 'me', 'ip', False, 102)
    with pytest.raises(kv.Conflict):
        store.take_instead(SUB['id'], 'neighbour', 'me', 'ip', 103)
    assert store.user_state('me')['placements'] == 0


def test_backfill_preserves_fallback_order_before_earlier_migrations_update_rows(store, monkeypatch):
    old_dump(store)
    statements = kv.statements

    def moving_update(sql):
        yield from statements(sql)
        if 'CREATE TABLE users' in sql:
            # PostgreSQL changes physical row order on UPDATE. Earlier migrations
            # must not change the fallback order that migration 101 sees.
            yield "UPDATE submissions SET phase=phase WHERE id='first'"

    monkeypatch.setattr(kv, 'statements', moving_update)
    store.migrate()
    with store._tx() as cur:
        phases = {r['id']: r['phase'] for r in store._all(cur, 'SELECT id, phase FROM submissions')}
    assert phases['first'] == 0 and phases['hidden'] == 1
