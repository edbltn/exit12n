"""Browser copies retain whole features that can touch the board, including crossing lines."""
from trim_view_data import trim_site, trim_streets


def test_site_keeps_whole_crossing_and_enclosing_features_and_near_trees():
    site = {
        'origin': {'lat': 0, 'lon': 0}, 'ramp': [[-1000, 0], [1000, 0]],
        'trees': [[0, 0, 2], [300, 0, 3]],
        'buildings': [{'rings': [[[-200, -200], [200, -200], [200, 200], [-200, 200]]]}, {'rings': [[[500, 500], [501, 500], [501, 501]]]}],
        'bridges': [{'pts': [[-200, 0], [200, 0]]}, {'pts': [[300, 0], [301, 0]]}],
        'features': [{'ring': [[-200, -200], [200, -200], [200, 200]]}, {'ring': [[500, 500], [501, 500], [501, 501]]}],
        'rails': [{'pts': [[-200, 0], [200, 0]]}],
    }
    out = trim_site(site, [-10, -10, 10, 10], margin=10)
    assert out['ramp'] == site['ramp']
    for k in ('trees', 'buildings', 'bridges', 'features', 'rails'):
        assert out[k] == site[k][:1]
    assert len(site['trees']) == 2


def test_streets_keep_crossing_way_whole_and_filter_point_features():
    streets = {'ways': [{'id': 1, 'pts': [[-200, 0], [200, 0]], 'nodes': [1, 2]}, {'id': 2, 'pts': [[300, 0], [301, 0]]}],
               'crossings': [[0, 0, 10], [300, 0, 11]], 'signals': [[0, 0, 12], [300, 0, 13]]}
    out = trim_streets(streets, [-10, -10, 10, 10], margin=10)
    for k in ('ways', 'crossings', 'signals'):
        assert out[k] == streets[k][:1]
    assert out['ways'][0]['nodes'] == [1, 2]


def test_committed_views_match_full_sources_and_current_board():
    import json
    from pathlib import Path
    data = Path(__file__).parent / 'data'
    read = lambda name: json.loads((data / name).read_text())
    bounds = read('region.json')['neighbourhood']['bounds']
    assert read('site-view.json') == trim_site(read('site.json'), bounds)
    assert read('streets-view.json') == trim_streets(read('streets.json'), bounds)
