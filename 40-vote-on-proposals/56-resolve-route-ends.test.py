from conftest import signed_model_client
"""Paired ground endpoints: feature inheritance, real geometry and safe failure."""
import math
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
import resolve_route_ends as rr
import walk_the_voice_index as wv
import decide_cheaply as dc
import keep_the_votes


def resolve(a, b, **kw):
    return rr.resolve_pair(wv.index_of(''), a, b, **kw)


def test_exact_request_inherits_feature_and_keeps_precise_anchors():
    out = resolve('the bottom of exit 12n', 'the top')
    assert out['status'] == 'route'
    assert [out['from'][k] for k in ('x', 'y')] == [-521.1, -789.1]
    assert [out['to'][k] for k in ('x', 'y')] == [-24.2, -15.8]
    assert out['by'] == 'local'


def test_synthetic_feature_relations_are_general():
    feature = {'id': 'osm:7', 'label': 'Cedar Walk', 'kind': 'path', 'aka': ['cedar trail'],
               'geometry': 'line', 'parts': [[[5, 1], [10, 9], [-4, 4]]],
               'elevations': [[8, 25, 2]], 'x': 10, 'y': 9}
    index = {'features': [feature]}
    for a, b, start, end in [('start of cedar trail', 'the end', [5, 1], [-4, 4]),
                              ('north end of cedar walk', 'south end', [10, 9], [5, 1]),
                              ('highest point of cedar walk', 'lowest point', [10, 9], [-4, 4]),
                              ('east end of cedar walk', 'west end', [10, 9], [-4, 4])]:
        out = rr.resolve_pair(index, a, b)
        assert out['status'] == 'route', out
        assert [out['from'][k] for k in ('x', 'y')] == start
        assert [out['to'][k] for k in ('x', 'y')] == end


def test_elevation_is_distinct_from_semantic_top():
    out = resolve('highest point of exit 12n', 'top of exit 12n')
    assert out['status'] == 'route'
    assert (out['from']['x'], out['from']['y']) != (out['to']['x'], out['to']['y'])


def test_courts_use_other_endpoint_and_real_street_line():
    out = resolve('the tennis courts', '120th street', near=[-300, -600])
    assert out['status'] == 'route', out
    assert '120' in out['from']['label']
    assert out['to']['label'] == 'W 120th St'
    street = next(f for f in wv.index_of('')['features'] if f['id'] == out['to']['id'])
    assert min(rr.segment_distance([out['to']['x'], out['to']['y']], a, b)
               for part in street['parts'] for a, b in zip(part, part[1:])) < 1e-6


def test_unknown_and_ambiguous_never_return_half_a_route():
    for a, b in [('unmapped gazebo', 'the top'), ('the tennis courts', 'the basketball courts')]:
        out = resolve(a, b)
        assert out['status'] in ('none', 'ambiguous')
        assert out['from'] is None and out['to'] is None
    assert rr.resolve_pair(wv.index_of('riverside-85-120'), 'bottom of exit 12n', 'the top')['status'] == 'none'


@pytest.fixture
def client(tmp_path):
    app = FastAPI()
    app.state.store = keep_the_votes.SqliteStore(tmp_path / 'votes.sqlite')
    app.state.decider = dc.Decider(app.state.store, dc.DecisionModel(token='', account=''))
    app.include_router(rr.router)
    return signed_model_client(app)


def post(client, **kw):
    return client.post('/api/decide/route', headers={'Origin': 'http://localhost:5311'},
                       json={'app': 'exit12n', 'from': 'bottom of exit 12n', 'to': 'the top', **kw})


def test_endpoint_validation_and_caller_gate(client):
    assert post(client).json()['status'] == 'route'
    assert post(client, area='../bad').status_code == 422
    assert post(client, area='missing').status_code == 404
    assert post(client, **{'from': 'x' * 501}).status_code == 422
    assert post(client, near=['NaN', 0]).status_code == 422
    assert post(client, near=[0, 'Infinity']).status_code == 422
    assert client.post('/api/decide/route', json={'app': 'exit12n', 'from': 'x', 'to': 'y'},
                       headers={'Origin': 'https://evil.example'}).status_code == 403


def test_a_route_is_not_limited_by_address(client):
    """Eric, 11/22: no limit by network address. The decider's per-client window is for servers now, never asked here."""
    client.app.state.decider.allow_client = lambda address: False
    assert post(client).status_code == 200


@pytest.mark.parametrize('value,confidence,by', [('invented-id', 0.95, 'model'), ('osm-way:5669370', 0.4, 'model'), ('osm-way:5669370', 0.95, 'fallback')])
def test_unvalidated_or_uncertain_model_choices_never_form_route(client, value, confidence, by):
    async def decide(*args, **kwargs):
        return dc.Answer(value, confidence, by)
    client.app.state.decider.decide = decide
    out = post(client, **{'from': 'bottom of mysterious ribbon', 'to': 'the top'}).json()
    assert out['status'] == 'none' and out['from'] is None and out['to'] is None


def test_model_can_only_pick_a_feature_then_relation_uses_map_geometry(client):
    async def decide(*args, **kwargs):
        return dc.Answer('osm-way:5669370', 0.95, 'model')
    client.app.state.decider.decide = decide
    out = post(client, **{'from': 'bottom of mysterious ribbon', 'to': 'the top'}).json()
    assert out['status'] == 'route' and out['by'] == 'model'
    assert [out['to'][k] for k in ('x', 'y')] == [-24.2, -15.8]


def test_relative_first_end_and_reversal():
    out = resolve('the top', 'the bottom of exit 12n')
    assert out['status'] == 'route'
    assert out['from']['y'] == -15.8 and out['to']['y'] == -789.1


@pytest.mark.parametrize('said', ['north end of the ramp', 'north end of the off-ramp', 'north end of exit 12n'])
def test_ramp_north_south_aliases(said):
    out = resolve(said, 'south end of the ramp')
    assert out['status'] == 'route'
    ramp = next(f for f in wv.index_of('')['features'] if f['kind'] == 'ramp')
    pts = ramp['parts'][0]
    assert out['from']['y'] == max(p[1] for p in pts)
    assert out['to']['y'] == min(p[1] for p in pts)


def test_west_street_name_does_not_become_directional_relation():
    relation, name = rr.description('West 120th Street')
    assert relation is None and name == 'west 120th street'


def test_disconnected_parts_have_no_invented_start_end_order():
    index = {'features': [{'id': 'split', 'label': 'Split Walk', 'kind': 'path', 'geometry': 'line',
                           'parts': [[[0, 0], [1, 0]], [[100, 0], [110, 0]]], 'x': 0, 'y': 0}]}
    assert rr.resolve_pair(index, 'start of split walk', 'the end')['status'] == 'none'


@pytest.mark.parametrize('start', ['100 feet north of the ramp', 'middle of exit 12n', 'north of the ramp'])
def test_unsupported_relations_do_not_silently_become_feature_anchor(start):
    out = resolve(start, 'top of exit 12n')
    assert out['status'] == 'none' and out['from'] is None and out['to'] is None


# Eric, 11/22: "a bike path running the whole length" and its kin found no ends (route confidence 0 twice). The whole
# length is the full length of the road or strip in view, or of the one named; its two ends, never a guess between two.
RAMP_VIEW = [-282.8, -417.02]  # the camera's focus on the middle of the off-ramp


@pytest.mark.parametrize('a, b', [('the whole length', 'the whole length'), ('one end', 'the other end'),
                                  ('one end', 'the other'), ('start', 'finish'), ('the beginning', 'the end'),
                                  ('end', 'end')])
def test_the_whole_length_is_the_strip_in_view_end_to_end(a, b):
    out = resolve(a, b, near=RAMP_VIEW)
    assert out['status'] == 'route', out
    assert {(out['from']['x'], out['from']['y']), (out['to']['x'], out['to']['y'])} == {(-521.1, -789.1), (-24.2, -15.8)}
    assert out['from']['id'] == out['to']['id'] == 'osm-way:5669370'


def test_the_whole_length_of_a_named_road_needs_no_view():
    out = resolve('the whole length of exit 12n', 'the whole length')
    assert out['status'] == 'route', out
    assert [out['from'][k] for k in ('x', 'y')] == [-521.1, -789.1]
    assert [out['to'][k] for k in ('x', 'y')] == [-24.2, -15.8]


def test_the_whole_length_of_a_road_without_a_start_runs_along_its_longer_axis():
    index = {'features': [{'id': 'split', 'label': 'Split Walk', 'kind': 'path', 'geometry': 'line',
                           'parts': [[[0, 0], [1, 40]], [[2, 60], [3, 200]]], 'x': 0, 'y': 0}]}
    out = rr.resolve_pair(index, 'the whole length', 'the whole length', near=[1, 50])
    assert out['status'] == 'route', out
    assert [out['from'][k] for k in ('x', 'y')] == [0, 0] and [out['to'][k] for k in ('x', 'y')] == [3, 200]


def test_the_whole_length_asks_which_road_when_none_or_two_are_in_view():
    assert resolve('the whole length', 'the whole length')['status'] != 'route'  # no view: which road?
    assert 'road' in resolve('the whole length', 'the whole length')['message'].lower()
    far = resolve('one end', 'the other end', near=[5000, 5000])
    assert far['status'] != 'route' and far['from'] is None and 'road' in far['message'].lower()
    cross = {'features': [{'id': f, 'label': f, 'kind': 'street', 'geometry': 'line', 'parts': [p], 'x': 0, 'y': 0}
                          for f, p in [('A St', [[-100, 0], [100, 0]]), ('B Ave', [[0, -100], [0, 100]])]]}
    tie = rr.resolve_pair(cross, 'the whole length', 'the whole length', near=[0, 0])
    assert tie['status'] == 'ambiguous' and 'A St' in tie['message'] and 'B Ave' in tie['message']
