import copy
import json
import os
import uuid

import pytest
from keep_the_votes import SqliteStore, PostgresStore, NotYours
from seed_city_proposals import seed_city_proposals, SYSTEM_VOTER, SYSTEM_AUTHOR

SOURCE = 'https://montreal.ca/articles/reunification-du-parc-du-pere-marquette-97239'


def city_row(i: int, **over) -> dict:
    row = {'id': f'mtl-city-{i}', 'kind': 'point', 'typeId': 'car-free-block', 'label': f'Close block {i}', 'widthM': 6,
           'shape': 'circle', 'color': '#808080', 'coords': [[0.1 * i, 0.0, 0]], 'createdAt': 1796054400000 + i,
           'note': f'City plan item {i}.', 'source': SOURCE}
    row.update(over)
    return row


AREA = {'key': 'pere-marquette', 'cityProposals': [city_row(1), city_row(2), city_row(3)]}


@pytest.fixture(params=['sqlite', 'postgres'])
def store(request, tmp_path):
    if request.param == 'sqlite':
        return SqliteStore(tmp_path / 'city.sqlite', 'device')
    url = os.environ.get('EXIT12N_TEST_DATABASE_URL')
    if not url:
        pytest.skip('no test Postgres')
    import psycopg
    from psycopg.conninfo import make_conninfo
    schema = 'city_' + uuid.uuid4().hex
    with psycopg.connect(url, autocommit=True) as c:
        c.execute(f'CREATE SCHEMA {schema}')
    result = PostgresStore(make_conninfo(url, options=f'-c search_path={schema}'), 'device')

    def drop():
        result.pool.close()
        with psycopg.connect(url, autocommit=True) as c:
            c.execute(f'DROP SCHEMA {schema} CASCADE')
    request.addfinalizer(drop)
    return result


def count(store, table, where='1=1', args=()):
    with store._tx() as cur:
        return store._one(cur, f'SELECT COUNT(*) AS n FROM {table} WHERE {where}', args)['n']


def test_each_city_proposal_has_exactly_one_system_seed_and_nothing_else(store):
    seed_city_proposals(store, AREA)
    rows = store.list_submissions()
    assert len(rows) == 3
    for row in rows:
        assert row['authorId'] == SYSTEM_AUTHOR == 'system:ville-de-montreal'
        assert row['phase'] == 0
        assert row['votes'] == [{'voterId': SYSTEM_VOTER, 'dir': 1, 'phase': 0, 'systemSeed': {'source': SOURCE}}]
        assert row['othersVoted'] is False
    assert SYSTEM_VOTER == 'system:ville-de-montreal'
    # nothing in people's tables
    assert count(store, 'votes') == 0 and count(store, 'placements') == 0 and count(store, 'users') == 0
    assert count(store, 'system_seeds') == 3


def test_restart_keeps_one_seed_and_a_human_vote_and_its_undo_are_independent(store):
    seed_city_proposals(store, AREA)
    seed_city_proposals(store, AREA)
    assert count(store, 'system_seeds') == 3 and len(store.list_submissions()) == 3
    sid = 'mtl-city-1'
    got = store.cast_vote(sid, 'resident-a', 'ip-a', 1, 10000)
    assert {v['voterId'] for v in got['votes']} == {SYSTEM_VOTER, 'resident-a'}
    assert got['othersVoted'] is True
    human = [v for v in got['votes'] if v['voterId'] == 'resident-a'][0]
    assert human == {'voterId': 'resident-a', 'dir': 1, 'phase': human['phase']}  # an ordinary vote's shape is unchanged
    seed_city_proposals(store, AREA)  # a restart with a resident vote in place
    got = store.get_submission(sid)
    assert len(got['votes']) == 2 and count(store, 'system_seeds') == 3
    got = store.cast_vote(sid, 'resident-a', 'ip-a', 0, 10001)  # undo
    assert [v['voterId'] for v in got['votes']] == [SYSTEM_VOTER] and got['othersVoted'] is False
    got = store.cast_vote(sid, 'resident-a', 'ip-a', -1, 10002)  # a down vote sits beside the seed
    assert len(got['votes']) == 2 and {v['dir'] for v in got['votes']} == {1, -1}


def test_nobody_changes_or_deletes_a_city_proposal_or_its_seed(store):
    seed_city_proposals(store, AREA)
    sub = {k: v for k, v in store.get_submission('mtl-city-1').items()}
    with pytest.raises(NotYours):
        store.update_submission('mtl-city-1', sub, 20000, 'resident-a')
    with pytest.raises(NotYours):
        store.delete_submission('mtl-city-1', 'resident-a')
    assert count(store, 'system_seeds', 'submission_id = ?', ('mtl-city-1',)) == 1
    assert count(store, 'votes') == 0


def test_legacy_example_rows_are_converted_in_place_keeping_resident_votes(store):
    legacy = copy.deepcopy(AREA)
    old = [city_row(i, label=f'Example: item {i}', note=f'Example from the public plan. Source: {SOURCE}') for i in (1, 2, 3)]
    with store._tx(write=True) as cur:
        for sub in old:
            cur.execute(store._q('INSERT INTO submissions (id,kind,type_id,width_m,shape,color,coords,waypoints,author_id,created_at,updated_at,note,rotation_deg,label,length_m,phase) '
                                 'VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)'),
                        (sub['id'], sub['kind'], sub['typeId'], 6, 'circle', sub['color'], json.dumps(sub['coords']), None,
                         'public-plan-example', sub['createdAt'], sub['createdAt'], sub['note'], None, sub['label'], None, 0))
    store.cast_vote('mtl-city-2', 'resident-a', 'ip-a', 1, 5000)
    store.cast_vote('mtl-city-2', 'resident-b', 'ip-b', -1, 5001)
    seed_city_proposals(store, legacy)
    rows = {r['id']: r for r in store.list_submissions()}
    assert len(rows) == 3
    assert rows['mtl-city-2']['label'] == 'Close block 2' and rows['mtl-city-2']['note'] == 'City plan item 2.'
    assert all(r['authorId'] == SYSTEM_AUTHOR for r in rows.values())
    two = rows['mtl-city-2']['votes']
    assert len(two) == 3 and {v['voterId'] for v in two} == {SYSTEM_VOTER, 'resident-a', 'resident-b'}
    assert count(store, 'votes') == 2 and count(store, 'system_seeds') == 3
    seed_city_proposals(store, legacy)
    assert count(store, 'votes') == 2 and count(store, 'system_seeds') == 3


def test_a_city_proposal_updates_from_config_on_restart(store):
    seed_city_proposals(store, AREA)
    changed = copy.deepcopy(AREA)
    changed['cityProposals'][0].update(label='Renamed', coords=[[9, 9, 0]], source=SOURCE + '#new')
    seed_city_proposals(store, changed)
    row = store.get_submission('mtl-city-1')
    assert row['label'] == 'Renamed' and row['coords'] == [[9, 9, 0]]
    assert row['votes'] == [{'voterId': SYSTEM_VOTER, 'dir': 1, 'phase': 0, 'systemSeed': {'source': SOURCE + '#new'}}]
    assert count(store, 'system_seeds') == 3


def test_migration_from_before_the_seed_table_keeps_everything(store):
    seed_city_proposals(store, AREA)
    store.cast_vote('mtl-city-3', 'resident-a', 'ip-a', 1, 7000)
    with store._tx(write=True) as cur:
        cur.execute('DROP TABLE system_seeds')
        cur.execute('DELETE FROM schema_changes WHERE number = 102')
    assert store.migrate() == ['102-seed-the-city-proposals']
    assert count(store, 'system_seeds') == 0
    assert len(store.get_submission('mtl-city-3')['votes']) == 1  # just the human, until the next start seeds
    seed_city_proposals(store, AREA)
    assert len(store.get_submission('mtl-city-3')['votes']) == 2
    assert store.migrate() == []


def test_a_resident_row_with_a_city_id_is_not_taken_over(store):
    mine = {'id': 'mtl-city-1', 'kind': 'point', 'typeId': 'car-free-block', 'widthM': 6, 'shape': 'circle', 'color': '#111',
            'coords': [[1, 1, 0]], 'note': 'mine', 'label': 'Mine'}
    store.add_submission(mine, 'resident-a', 'ip-a', 100)
    seed_city_proposals(store, AREA)
    row = store.get_submission('mtl-city-1')
    assert row['authorId'] == 'resident-a' and row['label'] == 'Mine'
    assert [v['voterId'] for v in row['votes']] == ['resident-a']
    assert count(store, 'system_seeds') == 2


def test_other_sites_and_regular_submissions_are_untouched(store):
    seed_city_proposals(store, {'key': 'riverside-85-120'})
    assert store.list_submissions() == []
    assert count(store, 'system_seeds') == 0
    got = store.add_submission({'id': 'r1', 'kind': 'point', 'typeId': 'tree', 'widthM': 3, 'shape': 'circle', 'color': '#0a0',
                                'coords': [[0, 0, 0]], 'note': None}, 'resident-a', 'ip-a', 100)
    assert got['votes'] == [{'voterId': 'resident-a', 'dir': 1, 'phase': 0}]
    assert 'systemSeed' not in json.dumps(got)
    assert store.user_state('resident-a')['placements'] == 1


def test_a_city_proposal_needs_its_official_source(store):
    bad = {'key': 'x', 'cityProposals': [city_row(1, source='https://example.com/x')]}
    with pytest.raises(ValueError):
        seed_city_proposals(store, bad)
    bad = {'key': 'x', 'cityProposals': [city_row(1, votes=[{'voterId': 'a', 'dir': 1}])]}
    with pytest.raises(ValueError):
        seed_city_proposals(store, bad)
    assert store.list_submissions() == []


def test_postgres_resident_claiming_id_during_seed_is_never_given_city_support(store, monkeypatch):
    if store.kind != 'postgres':
        pytest.skip('SQLite serializes writers before the initial read')
    from keep_the_votes import PostgresStore
    other = PostgresStore(store.pool.conninfo, 'device')
    original = store._one
    claimed = False
    row = city_row(91, typeId='add-tree')
    def race(cur, sql, args=()):
        nonlocal claimed
        result = original(cur, sql, args)
        if not claimed and sql.startswith('SELECT author_id FROM submissions WHERE id') and args == (row['id'],):
            claimed = True
            other.add_submission(row, 'resident-race', 'ip-race', 1000)
        return result
    monkeypatch.setattr(store, '_one', race)
    try:
        seed_city_proposals(store, {'cityProposals': [row]})
        saved = store.get_submission(row['id'])
        assert saved['authorId'] == 'resident-race'
        assert not any(v.get('systemSeed') for v in saved['votes'])
    finally:
        other.pool.close()
