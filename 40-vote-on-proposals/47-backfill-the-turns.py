"""Backfill zero-based turns from recorded times; rehearse on a local database or public JSON without writes."""
from __future__ import annotations
import argparse
import json
import sqlite3
from collections import defaultdict
from pathlib import Path

REMOVALS = {'remove-tree', 'remove-court', 'remove-playground', 'remove-plaza', 'remove-path', 'remove-road', 'remove-building'}


def placement_phases(rows):
    """Timestamp order, with physical/export row order settling missing/equal times."""
    groups = defaultdict(list)
    for index, row in enumerate(rows):
        if row['type_id'] not in REMOVALS:
            groups[row['author_id']].append((index, row))
    phases = {}
    for group in groups.values():
        # Where a timestamp is absent, retain table order for that person's sequence;
        # interleaving an unknown timestamp among known ones cannot be recovered exactly.
        if all(r.get('created_at', 0) and r['created_at'] > 0 for _, r in group):
            group.sort(key=lambda item: (item[1]['created_at'], item[0]))
        for phase, (_, row) in enumerate(group):
            phases[row['id']] = phase
    return phases, groups


def capture_turn_order(store, cur):
    """Snapshot physical order before older migrations can move PostgreSQL tuples."""
    order = 'rowid' if store.kind == 'sqlite' else 'ctid'
    tables = store._tables(cur)
    keys = {'submissions': ('id',), 'votes': ('submission_id', 'device_id'), 'joint_votes': ('submission_id', 'user_id', 'joint_id')}
    return {table: {tuple(row[key] for key in fields): i for i, row in enumerate(store._all(cur, f"SELECT {','.join(fields)} FROM {table} ORDER BY {order}"))}
            for table, fields in keys.items() if table in tables}


def backfill_turns(store, cur, dry_run=False, original_order=None):
    order = 'rowid' if store.kind == 'sqlite' else 'ctid'
    originals = original_order or {}

    def ordered(table, fields):
        rows = store._all(cur, f'SELECT * FROM {table} ORDER BY {order}')
        snapshot = originals.get(table, {})
        current = {tuple(r[key] for key in fields): i for i, r in enumerate(rows)}
        def position(row):
            key = tuple(row[field] for field in fields)
            return row.get('turn_order') if row.get('turn_order') is not None else snapshot.get(key, current[key])
        return sorted(rows, key=position)

    rows = ordered('submissions', ('id',))
    phases, groups = placement_phases(rows)
    indices = {r['id']: i for i, r in enumerate(rows)}
    fallback = 0

    def vote_phase(user, at, sid):
        nonlocal fallback
        group = groups.get(user, [])
        if at and at > 0 and all(r.get('created_at', 0) and r['created_at'] > 0 for _, r in group):
            return sum(r['created_at'] < at for _, r in group)
        fallback += 1
        return sum(index < indices.get(sid, len(rows)) for index, _ in group)

    counts = dict(proposals=len(rows), proposals_changed=0, votes=0, votes_changed=0, linked_votes=0, linked_votes_changed=0, placements_changed=0, users_changed=0)
    changes = [('UPDATE submissions SET turn_order=? WHERE id=?', (i, r['id'])) for i, r in enumerate(rows) if r.get('turn_order') is None]
    for r in rows:
        phase = phases.get(r['id'])
        if phase is None:
            phase = vote_phase(r['author_id'], r.get('created_at'), r['id'])
        if r.get('phase') != phase:
            counts['proposals_changed'] += 1
            changes.append(('UPDATE submissions SET phase=? WHERE id=?', (phase, r['id'])))
    for table, user_key, prefix in [('votes', 'device_id', 'votes'), ('joint_votes', 'user_id', 'linked_votes')]:
        for index, v in enumerate(ordered(table, ('submission_id', user_key) + (('joint_id',) if table == 'joint_votes' else ()))):
            if v.get('turn_order') is None:
                sql_order = f'UPDATE {table} SET turn_order=? WHERE submission_id=? AND {user_key}=?'
                args_order = (index, v['submission_id'], v[user_key])
                if table == 'joint_votes':
                    sql_order += ' AND joint_id=?'
                    args_order += (v['joint_id'],)
                changes.append((sql_order, args_order))
            counts[prefix] += 1
            phase = vote_phase(v[user_key], v.get('cast_at'), v['submission_id'])
            if v.get('phase') != phase:
                counts[prefix + '_changed'] += 1
                sql = f'UPDATE {table} SET phase=? WHERE submission_id=? AND {user_key}=?'
                args = (phase, v['submission_id'], v[user_key])
                if table == 'joint_votes':
                    sql += ' AND joint_id=?'
                    args += (v['joint_id'],)
                changes.append((sql, args))
    active = defaultdict(int)
    for r in store._all(cur, 'SELECT * FROM placements'):
        active[r['user_id']] += r.get('active', 1)
        original = r.get('instead_from') or r['submission_id']
        phase = phases.get(original, r['phase'])
        if r['phase'] != phase:
            counts['placements_changed'] += 1
            changes.append(('UPDATE placements SET phase=? WHERE user_id=? AND submission_id=?', (phase, r['user_id'], r['submission_id'])))
    for r in store._all(cur, 'SELECT * FROM users'):
        kept = max(r['placements'], active[r['id']])
        if r['placements'] != kept:
            counts['users_changed'] += 1
            changes.append(('UPDATE users SET placements=? WHERE id=?', (kept, r['id'])))
    counts['fallback_vote_times'] = fallback
    counts['dry_run'] = dry_run
    if not dry_run:
        for sql, args in changes:
            cur.execute(store._q(sql), args)
    return counts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument('--sqlite', type=Path)
    source.add_argument('--public-json', type=Path)
    parser.add_argument('--dry-run', action='store_true', required=True, help='Read only; the release migration is the sole apply path')
    args = parser.parse_args()
    if args.public_json:
        data = json.loads(args.public_json.read_text())
        rows = data.get('rows', []) if isinstance(data, dict) else data
        raw = [{**r, 'author_id': r['authorId'], 'type_id': r['typeId'], 'created_at': r.get('createdAt')} for r in rows]
        phases, groups = placement_phases(raw)
        for r in raw:
            if r['id'] not in phases:
                phases[r['id']] = sum(p['created_at'] < r['created_at'] for _, p in groups.get(r['author_id'], []))
        result = dict(dry_run=True, proposals=len(rows), placement_proposals=sum(r['type_id'] not in REMOVALS for r in raw), proposals_changed=sum(r.get('phase') != phases[r['id']] for r in raw if r['id'] in phases), votes=sum(len(r['votes']) for r in rows), vote_times_unavailable=sum('castAt' not in v for r in rows for v in r['votes']), votes_changed=None, limitation='Public GET has no cast_at or original database row order; historical vote changes cannot be certified from this file.')
    else:
        # mode=ro forbids writes even if the planner regresses. Do not instantiate the
        # normal store here: its constructor applies migrations.
        con = sqlite3.connect(args.sqlite.resolve().as_uri() + '?mode=ro', uri=True)
        con.row_factory = sqlite3.Row
        class ReadOnly:
            kind = 'sqlite'
            def _all(self, cur, sql):
                return [dict(r) for r in cur.execute(sql).fetchall()]
        try:
            result = backfill_turns(ReadOnly(), con.cursor(), dry_run=True)
        finally:
            con.close()
    print(json.dumps(result, indent=2))


if __name__ == '__main__':
    main()
