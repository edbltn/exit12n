"""R10: migrate legacy rows using placement times, preserving rows and repeating safely.

Public staging exports omit cast_at. Use explicit synthetic vote times here rather than
pretending that a public export can reconstruct real vote history.
"""
import keep_the_votes as kv
import os
import uuid
import pytest


@pytest.fixture(params=['sqlite', 'postgres'])
def legacy_store(request, tmp_path):
    schema = None
    if request.param == 'sqlite':
        store = kv.SqliteStore(tmp_path / 'backfill.sqlite')
    else:
        import psycopg
        dsn = os.environ.get('EXIT12N_TEST_DATABASE_URL')
        if not dsn:
            pytest.skip('disposable Postgres required')
        schema = 'phase_backfill_' + uuid.uuid4().hex
        with psycopg.connect(dsn, autocommit=True) as con:
            con.execute(f'CREATE SCHEMA {schema}')
        store = kv.PostgresStore(dsn + ('&' if '?' in dsn else '?') + 'options=-csearch_path%3D' + schema)
    with store._tx(write=True) as cur:
        for table in ['system_seeds', 'admin_removals', 'joint_votes', 'joints', 'placements', 'sign_in_claims', 'sign_in_codes', 'sessions', 'device_issue_budgets', 'device_ids', 'users', 'votes', 'submissions', 'schema_changes', 'people', 'voice_log', 'decision_cache', 'resolved_types', 'hotspot_descriptions']:
            cur.execute(f'DROP TABLE IF EXISTS {table}')
        cur.execute('CREATE TABLE schema_changes (number INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at BIGINT NOT NULL)')
        for number, name, sql in kv.schema_changes():
            if number >= 99:
                continue
            for stmt in kv.statements(sql):
                cur.execute(stmt)
            cur.execute(store._q('INSERT INTO schema_changes VALUES (?,?,?)'), (number, name, 1))
    try:
        yield store
    finally:
        if schema:
            store.close()
            with psycopg.connect(dsn, autocommit=True) as con:
                con.execute(f'DROP SCHEMA {schema} CASCADE')


def test_legacy_phase_backfill_starts_at_zero_and_counts_prior_placements(legacy_store):
    store = legacy_store
    with store._tx(write=True) as cur:
        for sid, author, at in [('first', 'a', 100), ('second', 'a', 300), ('other', 'b', 200)]:
            cur.execute(store._q('INSERT INTO submissions (id,kind,type_id,width_m,color,coords,author_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)'),
                        (sid, 'point', 'add-bench', 2, '#777777', '[[0,0,0]]', author, at, at))
        for sid, user, at in [('other','a',250), ('first','b',50), ('second','b',400)]:
            cur.execute(store._q('INSERT INTO votes VALUES (?,?,?,?,?)'), (sid,user,'ip-'+user,1,at))
    # Rehearse the new migration from the real previous release (99/100), read-only first.
    with store._tx(write=True) as cur:
        for number, name, sql in kv.schema_changes():
            if not 99 <= number < 101:
                continue
            for stmt in kv.statements(sql):
                cur.execute(stmt)
            cur.execute(store._q('INSERT INTO schema_changes VALUES (?,?,?)'), (number, name, 1))
    from backfill_the_turns import backfill_turns
    tables = ['submissions', 'votes', 'placements', 'users', 'schema_changes']
    with store._tx() as cur:
        before = {t:store._all(cur, f'SELECT * FROM {t}') for t in tables}
        plan = backfill_turns(store, cur, dry_run=True)
        after = {t:store._all(cur, f'SELECT * FROM {t}') for t in tables}
    assert before == after
    assert plan['dry_run'] and plan['proposals_changed'] == 3 and plan['votes'] == 3
    if store.kind == 'sqlite':
        import subprocess
        import sys
        from pathlib import Path
        raw_before = Path(store.path).read_bytes()
        subprocess.run([sys.executable, str(Path(kv.__file__).resolve().with_name('47-backfill-the-turns.py')),
                        '--sqlite', str(store.path), '--dry-run'], check=True, capture_output=True)
        assert Path(store.path).read_bytes() == raw_before
    store.migrate()
    with store._tx() as cur:
        phases = {r['id']:r['phase'] for r in store._all(cur,'SELECT * FROM submissions')}
        votes = {(r['submission_id'],r['device_id']):r['phase'] for r in store._all(cur,'SELECT * FROM votes')}
    assert store.migrate() == []
    assert phases == {'first':0,'second':1,'other':0}
    assert votes == {('other','a'):1,('first','b'):0,('second','b'):1}


def test_public_fixture_placement_expectations_are_explicit():
    """The saved GET fixture is evidence outside git; no remote access during pytest."""
    import json
    import os
    from pathlib import Path
    import pytest
    path = os.environ.get('EXIT12N_PHASE_PUBLIC_FIXTURE')
    if not path:
        pytest.skip('set EXIT12N_PHASE_PUBLIC_FIXTURE to the saved public staging GET fixture')
    fixture = json.loads(Path(path).read_text())
    assert fixture['rows']
    assert set(fixture['expectedPlacementPhases']) == {row['id'] for row in fixture['rows']}
    assert 'cast_at' in fixture['limitation']
    # Do not silently synthesize historical vote timestamps from placement timestamps.
    assert all('castAt' not in vote for row in fixture['rows'] for vote in row['votes'])


def test_public_fixture_loaded_without_phases_migrates_placements(legacy_store):
    import json
    import os
    from pathlib import Path
    import pytest
    path = os.environ.get('EXIT12N_PHASE_PUBLIC_FIXTURE')
    if not path:
        pytest.skip('set EXIT12N_PHASE_PUBLIC_FIXTURE to saved public GET data')
    fixture = json.loads(Path(path).read_text())
    store = legacy_store
    with store._tx(write=True) as cur:
        for row in fixture['rows']:
            cur.execute(store._q('INSERT INTO submissions (id,kind,type_id,width_m,color,coords,author_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)'),
                        (row['id'], row['kind'], row['typeId'], row['widthM'], row['color'], json.dumps(row['coords']), row['authorId'], row['createdAt'], row['createdAt']))
            for vote in row['votes']:
                # Unknown cast time remains unknown (0); never invent a historical timestamp.
                cur.execute(store._q('INSERT INTO votes VALUES (?,?,?,?,?)'), (row['id'],vote['voterId'],'fixture',vote['dir'],0))
    store.migrate()
    with store._tx() as cur:
        actual = {row['id']:row['phase'] for row in store._all(cur,'SELECT * FROM submissions')}
        assert len(store._all(cur,'SELECT * FROM votes')) == sum(len(r['votes']) for r in fixture['rows'])
    assert store.migrate() == []
    assert actual == fixture['expectedPlacementPhases']
