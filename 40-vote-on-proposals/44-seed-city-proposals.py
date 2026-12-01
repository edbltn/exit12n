"""Keep the city's own proposals for an area, each with one system seed in support. Restarts never touch resident votes.

An area's `cityProposals` (from its JSON; each has a stable id, its content and the official `source` URL) are upserted at
startup. A row with that id that the city owns (author `system:ville-de-montreal`, or `public-plan-example` from the first
deployment's examples) is updated in place, so the votes, forks and other people's proposals around it stay; a row of a
resident's with that id is left alone. Each city proposal then gets exactly one row in `system_seeds` (schema change 102):
one + from the reserved voter `system:ville-de-montreal`, at phase 0, carrying its source. It lives apart from people's
votes, users and placements, so it never counts as a person and no ordinary vote, undo, edit or delete can change it.
"""
from __future__ import annotations

import json
import time
from pathlib import Path

SYSTEM_AUTHOR = 'system:ville-de-montreal'
SYSTEM_VOTER = 'system:ville-de-montreal'
CITY_OWNED = (SYSTEM_AUTHOR, 'public-plan-example')
OFFICIAL = 'https://montreal.ca/'


def check(sub: dict) -> None:
    """Validate before opening the transaction (the area is trusted repository data, but a bad row must not half-seed)."""
    if sub.get('votes'):
        raise ValueError('City proposals cannot carry votes: the seed is added by the system')
    source = sub.get('source') or ''
    if not source.startswith(OFFICIAL):
        raise ValueError(f'City proposal {sub.get("id")} must name its official source under {OFFICIAL}')


def seed_city_proposals(store, area: dict) -> None:
    proposals = area.get('cityProposals', [])
    if not proposals:
        return
    for sub in proposals:
        check(sub)
    now = int(time.time() * 1000)
    with store._tx(write=True) as cur:
        for sub in proposals:
            args = (sub['kind'], sub['typeId'], sub['widthM'], sub.get('shape'), sub['color'], json.dumps(sub['coords']),
                    store._json_or_none(sub.get('waypoints')), SYSTEM_AUTHOR, sub['note'], sub.get('rotationDeg'), sub.get('label'),
                    sub.get('lengthM'), 0)
            held = store._one(cur, f"SELECT author_id FROM submissions WHERE id = ?{store.row_lock}", (sub['id'],))
            if held is None:
                cur.execute(store._q(
                    'INSERT INTO submissions (id,kind,type_id,width_m,shape,color,coords,waypoints,author_id,created_at,updated_at,note,rotation_deg,label,length_m,phase) '
                    'VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (id) DO NOTHING'),
                    (sub['id'], sub['kind'], sub['typeId'], sub['widthM'], sub.get('shape'), sub['color'], json.dumps(sub['coords']),
                     store._json_or_none(sub.get('waypoints')), SYSTEM_AUTHOR, sub['createdAt'], sub['createdAt'], sub['note'],
                     sub.get('rotationDeg'), sub.get('label'), sub.get('lengthM'), 0))
            elif held['author_id'] in CITY_OWNED:
                cur.execute(store._q(
                    'UPDATE submissions SET kind=?, type_id=?, width_m=?, shape=?, color=?, coords=?, waypoints=?, author_id=?, note=?,'
                    ' rotation_deg=?, label=?, length_m=?, phase=? WHERE id=?'), args + (sub['id'],))
            else:
                continue  # a resident's own proposal that happens to have this id: not the city's to change or to support
            # A missing row cannot be locked in Postgres: a resident may win the insert race.
            # Hold the row that actually exists before attaching system support.
            owner = store._one(cur, f"SELECT author_id FROM submissions WHERE id = ?{store.row_lock}", (sub['id'],))
            if owner is None or owner['author_id'] != SYSTEM_AUTHOR:
                continue
            cur.execute(store._q('INSERT INTO system_seeds (submission_id,voter_id,source,created_at) VALUES (?,?,?,?) ON CONFLICT (submission_id) DO NOTHING'),
                        (sub['id'], SYSTEM_VOTER, sub['source'], now))
            cur.execute(store._q('UPDATE system_seeds SET source=? WHERE submission_id=?'), (sub['source'], sub['id']))


def seed_area(store, key: str) -> None:
    if not key or '/' in key or '\\' in key:
        return
    path = Path(__file__).parents[1] / '10-fetch-the-ground/areas' / f'{key}.json'
    if path.is_file():
        seed_city_proposals(store, json.loads(path.read_text()))
