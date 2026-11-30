"""Keep public-plan examples without an author vote. Repeated starts never reset resident votes.

Only an area's explicit publicExamples is used. The insert is conflict-aware and contains
no votes or placements; examples belong to phase 0, before the first resident turn and visible on a resident's first visit.
"""
from __future__ import annotations

import json
from pathlib import Path


def seed_public_examples(store, area: dict) -> None:
    examples = area.get('publicExamples', [])
    if not examples:
        return
    # Validate provenance before opening the transaction (the area is trusted repository data).
    for sub in examples:
        if sub.get('votes'):
            raise ValueError('Public examples cannot contain votes')
        if 'Example from the public plan' not in sub['note'] or 'https://montreal.ca/' not in sub['note']:
            raise ValueError('Public examples must name their public source')
    with store._tx(write=True) as cur:
        for sub in examples:
            cur.execute(store._q(
                'INSERT INTO submissions (id,kind,type_id,width_m,shape,color,coords,waypoints,author_id,created_at,updated_at,note,rotation_deg,label,length_m,phase) '
                'VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (id) DO NOTHING'),
                (sub['id'], sub['kind'], sub['typeId'], sub['widthM'], sub.get('shape'), sub['color'], json.dumps(sub['coords']),
                 store._json_or_none(sub.get('waypoints')), 'public-plan-example', sub['createdAt'], sub['createdAt'],
                 sub['note'], sub.get('rotationDeg'), sub.get('label'), sub.get('lengthM'), 0))


def seed_area(store, key: str) -> None:
    if not key or '/' in key or '\\' in key:
        return
    path = Path(__file__).parents[1] / '10-fetch-the-ground/areas' / f'{key}.json'
    if path.is_file():
        seed_public_examples(store, json.loads(path.read_text()))
