import json
from pathlib import Path

import pytest
from keep_the_votes import SqliteStore, PostgresStore
from seed_public_examples import seed_public_examples


@pytest.fixture(params=['sqlite', 'postgres'])
def store(request, tmp_path):
    if request.param == 'sqlite':
        return SqliteStore(tmp_path / 'examples.sqlite', 'device')
    import os
    url = os.environ.get('EXIT12N_TEST_DATABASE_URL')
    if not url:
        pytest.skip('no test Postgres')
    import psycopg
    import uuid
    schema = 'examples_' + uuid.uuid4().hex
    with psycopg.connect(url, autocommit=True) as c:
        c.execute(f'CREATE SCHEMA {schema}')
    from psycopg.conninfo import make_conninfo
    result = PostgresStore(make_conninfo(url, options=f'-c search_path={schema}'), 'device')
    yield_value = result
    request.addfinalizer(lambda: _drop(url, schema, result))
    return yield_value


def _drop(url, schema, store):
    import psycopg
    store.pool.close()
    with psycopg.connect(url, autocommit=True) as c:
        c.execute(f'DROP SCHEMA {schema} CASCADE')


def test_examples_start_without_votes_and_restart_preserves_resident_votes(store):
    path = Path(__file__).parents[1] / '10-fetch-the-ground/areas/pere-marquette.json'
    area = json.loads(path.read_text())
    seed_public_examples(store, area)
    rows = store.list_submissions()
    assert len(rows) == 5
    assert all(row['votes'] == [] and row['phase'] == 0 for row in rows)
    assert all('Example from the public plan' in row['note'] and 'https://montreal.ca/' in row['note'] for row in rows)
    sid = rows[0]['id']
    store.cast_vote(sid, 'resident-test', 'test-ip', 1, 10000)
    seed_public_examples(store, area)
    assert len(store.list_submissions()) == 5
    assert len(store.get_submission(sid)['votes']) == 1


def test_no_examples_for_other_sites(store):
    seed_public_examples(store, {'key': 'riverside-85-120'})
    assert store.list_submissions() == []
