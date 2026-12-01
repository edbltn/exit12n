"""Resolve two spoken ends atomically over map features; models may select IDs, never coordinates."""
from __future__ import annotations

import math
import re
import time

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, field_validator
from starlette.concurrency import run_in_threadpool

from decide_cheaply import Choice, Answer, caller_allowed, decider_of, key_text, log_line, match_locally
from walk_the_voice_index import index_of, scores

from decide_cheaply import model_admission

router = APIRouter(prefix="/api")
RELATIONS = (
    # "the whole length (of the ramp)", "end to end", "from one end to the other": the road's two ends (Eric, 11/22)
    (r"(?:whole|full|entire) (?:length|way|stretch)(?: of)?", "whole"),
    (r"one end|one side", "start"),
    (r"other(?: end| side| one)?", "end"),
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


# "The whole length" with no road named is the road or strip in view: the mapped line with the most length within this
# many metres of the camera's focus, each metre counted less the farther it lies (so the line looked at beats a parallel
# one 60 m off), and only when it clearly leads the next (by this factor); otherwise ask which road.
WHOLE_VIEW_M = 150.0
WHOLE_CLEAR_LEAD = 1.25
WHOLE_KIN = ('whole', 'start', 'end')


def length_within(f, centre, radius):
    """Metres of the feature's line within `radius` of `centre`, each weighted by how near it lies (1 at the centre, 0 at
    the radius), by its segments cut into 5 m steps."""
    total = 0.0
    for part in f.get('parts', []):
        for a, b in zip(part, part[1:]):
            seg = math.dist(a, b)
            steps = max(1, int(seg // 5))
            for k in range(steps):
                t = (k + 0.5) / steps
                d = math.dist(centre, [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])])
                if d <= radius:
                    total += seg / steps * (1 - d / radius)
    return total


def in_view(features, near):
    """The one line in view for "the whole length", or the message that asks which road."""
    if near is None:
        return None, 'Which road or path, along its whole length? Say its name.'
    ranked = sorted(((length_within(f, near, WHOLE_VIEW_M), f) for f in features
                     if f.get('geometry') == 'line' and f.get('parts')), key=lambda t: -t[0])
    if not ranked or ranked[0][0] <= 0:
        return None, 'No road or path is in view to run the whole length of. Say which one.'
    if len(ranked) > 1 and ranked[1][0] * WHOLE_CLEAR_LEAD > ranked[0][0]:
        return None, 'Along which road: ' + ' or '.join(f['label'] for _, f in ranked[:2]) + '?'
    return ranked[0][1], None


def whole_ends(f, by_axis=True):
    """The two ends of a feature's whole length: its own start and end, a single line's first and last point, or else
    its extremes along its longer axis (south to north, west to east), never an invented order of disconnected parts."""
    ends = f.get('ends', {})
    if 'start' in ends and 'end' in ends:
        return (ends['start'], 'start'), (ends['end'], 'end')
    parts = [p for p in f.get('parts', []) if p]
    if f.get('geometry') == 'line' and len(parts) == 1 and len(parts[0]) > 1:
        return (parts[0][0], 'start'), (parts[0][-1], 'end')
    pts = [p for part in parts for p in part]
    if not pts or not by_axis:
        return None
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    if max(ys) - min(ys) >= max(xs) - min(xs):
        return (min(pts, key=lambda p: p[1]), 'south'), (max(pts, key=lambda p: p[1]), 'north')
    return (min(pts, key=lambda p: p[0]), 'west'), (max(pts, key=lambda p: p[0]), 'east')


def is_whole(descriptions):
    """Both ends say only "the whole length", "one end ... the other", "start ... finish": one road, end to end."""
    relations = [r for r, _ in descriptions]
    return all(r in WHOLE_KIN for r in relations) and ('whole' in relations or set(relations) <= {'start', 'end'})


def fill_whole(features, descriptions, options, near):
    """A whole-length pair takes the road named at either end, else the one in view. Returns a result that asks, or None."""
    if not is_whole(descriptions):
        return None
    named = [o for o in options if len(o) == 1]
    if any(text for _, text in descriptions):
        if named and all(len(o) <= 1 for o in options):
            options[0] = options[1] = named[0]
        return None
    f, ask = in_view(features, near)
    if f is None:
        return result(message=ask) if 'Along which' not in (ask or '') else result('ambiguous', ask)
    options[0] = options[1] = [f]
    return None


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


def endpoint(f, p, relation):
    names = {'north': 'north end', 'south': 'south end', 'east': 'east end', 'west': 'west end',
             'highest': 'highest point', 'lowest': 'lowest point'}
    label = names.get(relation, relation)
    return {'id': f['id'], 'label': (label + ' of ' if label else '') + f['label'],
            'kind': f['kind'], 'x': p[0], 'y': p[1]}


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
    # "start ... the end" of disconnected parts has no order to read; only "the whole length" may run along the axis
    if a is b and is_whole(descriptions) and (whole := whole_ends(a, by_axis='whole' in [r for r, _ in descriptions])):
        (pa, ra), (pb, rb) = whole
        descriptions = [(ra, ''), (rb, '')]
        return {'status': 'route', 'from': endpoint(a, pa, ra), 'to': endpoint(b, pb, rb),
                'confidence': 0.9 if by == 'local' else 0.75, 'by': by}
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
    return {'status': 'route', 'from': endpoint(a, pa, descriptions[0][0]),
            'to': endpoint(b, pb, descriptions[1][0]), 'confidence': 0.9 if by == 'local' else 0.75, 'by': by}


def resolve_pair(index, start, end, near=None):
    descriptions, options = prepare(index, start, end)
    asked = fill_whole(index.get('features', []), descriptions, options, near)
    return asked or finish(descriptions, options, near)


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


@router.post('/decide/route', dependencies=[Depends(model_admission)])
async def route_ends(body: RouteIn, request: Request):
    if not caller_allowed(request.headers.get('origin'), request.headers.get('x-decide-key')):
        raise HTTPException(403, 'this caller is not allowed to ask for decisions')
    try:
        index = index_of(body.area)
    except KeyError:
        raise HTTPException(404, 'no voice index for this area') from None
    d = decider_of(request)  # no limit by network address (Eric, 11/22; 51-decide-cheaply.py says what bounds the cost)
    started = time.perf_counter()
    descriptions, options = await run_in_threadpool(prepare, index, body.from_, body.to)
    asked = fill_whole(index.get('features', []), descriptions, options, body.near)
    out = asked or finish(descriptions, options, body.near)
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
