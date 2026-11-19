"""Resolve two spoken ends atomically over map features; models may select IDs, never coordinates."""
from __future__ import annotations

import math
import re
import time

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field, field_validator
from starlette.concurrency import run_in_threadpool

from decide_cheaply import Choice, Answer, caller_allowed, decider_of, key_text, limit_address, log_line, match_locally
from walk_the_voice_index import index_of, scores

router = APIRouter(prefix="/api")
RELATIONS = (
    (r"highest(?: point)?|upper by elevation", "highest"),
    (r"lowest(?: point)?|lower by elevation", "lowest"),
    (r"north(?:ern)?(?:most| end)", "north"),
    (r"south(?:ern)?(?:most| end)", "south"),
    (r"east(?:ern)?(?:most| end)", "east"),
    (r"west(?:ern)?(?:most| end)", "west"),
    (r"top|upper(?: end)?", "top"),
    (r"bottom|lower(?: end)?|foot", "bottom"),
    (r"start|beginning", "start"),
    (r"end|finish", "end"),
)


def words(text):
    return re.sub(r"\b(?:the|of|at)\b", " ", key_text(text)).strip()


def description(text):
    # Offset/midpoint instructions need their own geometry operation. Do not erase them
    # and accidentally return the feature's ordinary anchor instead.
    raw = key_text(text)
    if re.search(r"\b(?:north|south|east|west) of\b|\b\d+ (?:feet|foot|ft|metres|meters|m|yards)\b", raw) or re.match(r"^(?:the )?(?:middle|halfway)\b", raw):
        return 'unsupported', " ".join(words(text).split())
    text = " ".join(words(text).split())
    for pattern, relation in RELATIONS:
        m = re.match(r"^(?:" + pattern + r")\b", text)
        if m:
            return relation, " ".join(words(text[m.end():]).split())
    return None, text


def feature_choices(features):
    return [Choice(f['id'], f['label'], f.get('kind', ''), f.get('aka', [])) for f in features]


def candidates(features, text):
    if not text:
        return []
    exact = [f for f in features if any(" ".join(words(a).split()) == text for a in [f['label'], *f.get('aka', [])])]
    if exact:
        return exact
    choices = feature_choices(features)
    got = match_locally(text, choices)
    if not got.best or got.score < 4:
        return []
    ranked = scores(text, choices)
    return [f for f, score in zip(features, ranked) if score >= got.score - 0.5]


def segment_projection(point, a, b):
    dx, dy = b[0] - a[0], b[1] - a[1]
    t = 0 if dx == dy == 0 else max(0, min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / (dx * dx + dy * dy)))
    return [a[0] + t * dx, a[1] + t * dy]


def segment_distance(point, a, b):
    p = segment_projection(point, a, b)
    return math.dist(point, p)


def anchor(f, relation=None, near=None):
    pts = [p for part in f.get('parts', []) for p in part]
    if relation in f.get('ends', {}):
        return f['ends'][relation]
    if relation:
        if not pts:
            return None
        if relation in ('north', 'south', 'east', 'west'):
            axis = 1 if relation in ('north', 'south') else 0
            return (max if relation in ('north', 'east') else min)(pts, key=lambda p: p[axis])
        if relation in ('start', 'end') and f.get('geometry') == 'line' and len(f.get('parts', [])) == 1:
            return pts[0 if relation == 'start' else -1]
        if relation in ('highest', 'lowest', 'top', 'bottom'):
            elevated = [(z, p) for part, zs in zip(f.get('parts', []), f.get('elevations', []))
                        for p, z in zip(part, zs) if z is not None and math.isfinite(z)]
            if elevated:
                return (max if relation in ('highest', 'top') else min)(elevated, key=lambda v: v[0])[1]
        return None
    if near is not None and f.get('geometry') == 'line':
        projections = [segment_projection(near, a, b) for part in f.get('parts', []) for a, b in zip(part, part[1:])]
        if projections:
            return min(projections, key=lambda p: math.dist(near, p))
    return [f['x'], f['y']]


def result(status='none', message=None, by='local'):
    out = {'status': status, 'from': None, 'to': None, 'confidence': 0.0, 'by': by}
    if message:
        out['message'] = message
    return out


def prepare(index, start, end):
    features = index.get('features', [])
    descriptions = [description(start), description(end)]
    options = [candidates(features, text) for _, text in descriptions]
    # A bare relation inherits only the unique feature explicitly named at the other end.
    for i in range(2):
        if descriptions[i][0] and not descriptions[i][1] and len(options[1 - i]) == 1:
            options[i] = options[1 - i]
    return descriptions, options


def finish(descriptions, options, near=None, by='local'):
    # Context resolves a shared name only with a clear spatial margin. Equal/near ties ask.
    for i in range(2):
        if len(options[i]) > 1:
            references = []
            if len(options[1 - i]) == 1:
                other = anchor(options[1 - i][0], descriptions[1 - i][0])
                if other:
                    references.append(other)
            if near is not None:
                references.append(near)
            if references:
                ranked = sorted((sum(math.dist(anchor(f), p) for p in references) / len(references), n, f)
                                for n, f in enumerate(options[i]))
                if ranked[1][0] - ranked[0][0] >= 80:
                    options[i] = [ranked[0][2]]
    if any(not x for x in options):
        return result(message='Name both mapped endpoints more specifically.', by=by)
    if any(len(x) != 1 for x in options):
        labels = list(dict.fromkeys(f['label'] for group in options if len(group) > 1 for f in group))
        return result('ambiguous', 'Which endpoint: ' + '; '.join(labels[:4]) + '?', by)
    a, b = options[0][0], options[1][0]
    pa, pb = anchor(a, descriptions[0][0]), anchor(b, descriptions[1][0])
    if pa is None or pb is None:
        return result(message='That feature has no mapped endpoint for this relation.', by=by)
    # A street's endpoint lies on its real centreline nearest the other end, not its fly-to anchor.
    if not descriptions[0][0]:
        pa = anchor(a, near=pb)
    if not descriptions[1][0]:
        pb = anchor(b, near=pa)
    if not all(math.isfinite(v) for p in (pa, pb) for v in p) or math.dist(pa, pb) < 0.01:
        return result(message='Choose two distinct mapped endpoints.', by=by)
    def endpoint(f, p, relation):
        names = {'north': 'north end', 'south': 'south end', 'east': 'east end', 'west': 'west end',
                 'highest': 'highest point', 'lowest': 'lowest point'}
        label = names.get(relation, relation)
        return {'id': f['id'], 'label': (label + ' of ' if label else '') + f['label'],
                'kind': f['kind'], 'x': p[0], 'y': p[1]}
    return {'status': 'route', 'from': endpoint(a, pa, descriptions[0][0]),
            'to': endpoint(b, pb, descriptions[1][0]), 'confidence': 0.9 if by == 'local' else 0.75, 'by': by}


def resolve_pair(index, start, end, near=None):
    descriptions, options = prepare(index, start, end)
    return finish(descriptions, options, near)


class RouteIn(BaseModel):
    app: str = Field(pattern=r'^[a-z0-9][a-z0-9-]{0,39}$')
    area: str = Field(default='', pattern=r'^([a-z0-9][a-z0-9-]{0,63})?$')
    from_: str = Field(alias='from', min_length=1, max_length=500)
    to: str = Field(min_length=1, max_length=500)
    near: list[float] | None = Field(default=None, min_length=2, max_length=2)

    @field_validator('near')
    @classmethod
    def finite_near(cls, value):
        if value is not None and not all(math.isfinite(v) and abs(v) <= 1e7 for v in value):
            raise ValueError('near must contain finite local coordinates')
        return value


@router.post('/decide/route')
async def route_ends(body: RouteIn, request: Request):
    if not caller_allowed(request.headers.get('origin'), request.headers.get('x-decide-key')):
        raise HTTPException(403, 'this caller is not allowed to ask for decisions')
    try:
        index = index_of(body.area)
    except KeyError:
        raise HTTPException(404, 'no voice index for this area') from None
    d = decider_of(request)
    if not d.allow_client(limit_address(request.scope)[0]):
        raise HTTPException(429, 'too many decisions; try again in a minute', headers={'Retry-After': '60'})
    started = time.perf_counter()
    descriptions, options = await run_in_threadpool(prepare, index, body.from_, body.to)
    out = finish(descriptions, options, body.near)
    if out['status'] == 'none':
        used_model = False
        for i in range(2):
            relation, text = descriptions[i]
            if relation == 'unsupported' or options[i] or not text:
                continue
            # The existing gate owns cache, budget, circuit breaker and time limits.
            features = index.get('features', [])
            if not features or len(features) > 253:
                continue
            answer = await d.decide(body.app, 'choice', text, feature_choices(features),
                                    context='route endpoint feature: ' + index.get('area', ''),
                                    hint='Select only a clearly named mapped feature. Answer none for unknown or ambiguous places.')
            if answer.by == 'model' and answer.confidence >= 0.7:
                options[i] = [f for f in features if f['id'] == answer.value]
                used_model |= bool(options[i])
        for i in range(2):
            if descriptions[i][0] and not descriptions[i][1] and len(options[1 - i]) == 1:
                options[i] = options[1 - i]
        out = finish(descriptions, options, body.near, 'model' if used_model else 'local')
    log_line(body.app, 'route', Answer(None, out['confidence'], out['by']), (time.perf_counter() - started) * 1000, 0)
    return out
