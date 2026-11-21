"""Make conservative browser copies of the large ground JSON files for Exit 12N.

Keep whole geometries whose bounding box touches the board's bounding box plus a
margin. This also keeps a long line that crosses the board without a vertex in it.
The original full files remain available to the fetch and voice-index pipelines.
"""
import json
from pathlib import Path

MARGIN_M = 100


def _near(points, bounds):
    if not points:
        return False
    x = [p[0] for p in points]
    y = [p[1] for p in points]
    return max(x) >= bounds[0] and min(x) <= bounds[2] and max(y) >= bounds[1] and min(y) <= bounds[3]


def _padded(bounds, margin):
    return [bounds[0] - margin, bounds[1] - margin, bounds[2] + margin, bounds[3] + margin]


def trim_site(site, bounds, margin=MARGIN_M):
    box = _padded(bounds, margin)
    result = dict(site)
    result['trees'] = [v for v in site['trees'] if _near([v], box)]
    result['buildings'] = [v for v in site['buildings'] if _near([p for ring in v['rings'] for p in ring], box)]
    result['bridges'] = [v for v in site['bridges'] if _near(v['pts'], box)]
    result['features'] = [v for v in site['features'] if _near(v.get('ring') or v.get('pts') or [], box)]
    result['rails'] = [v for v in site['rails'] if _near(v['pts'], box)]
    return result


def trim_streets(streets, bounds, margin=MARGIN_M):
    box = _padded(bounds, margin)
    result = dict(streets)
    result['ways'] = [v for v in streets['ways'] if _near(v['pts'], box)]
    for key in ('crossings', 'signals'):
        result[key] = [v for v in streets[key] if _near([v], box)]
    return result


def write_view_data(folder: Path):
    """Rebuild both views when all three full source files exist; otherwise leave them alone."""
    paths = [folder / f for f in ('region.json', 'site.json', 'streets.json')]
    if not all(p.exists() for p in paths):
        return False
    region, site, streets = [json.loads(p.read_text()) for p in paths]
    bounds = region['neighbourhood']['bounds']
    for name, data in (('site-view.json', trim_site(site, bounds)), ('streets-view.json', trim_streets(streets, bounds))):
        (folder / name).write_text(json.dumps(data, separators=(',', ':')) + '\n')
    return True
