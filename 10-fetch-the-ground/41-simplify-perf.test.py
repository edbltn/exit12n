import importlib.util
from pathlib import Path
import numpy as np
HERE=Path(__file__).parent
spec=importlib.util.spec_from_file_location('simplify_perf',HERE/'41-simplify-perf.py')
mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)

def test_exported_polygon_preserves_land_campus_and_park_policy():
    r=mod.build(); rings=r['region']['neighbourhood']['outlines']; base=r['base']
    board=mod.land.strict.rasterize_rings(base['raster'],rings)
    assert np.all(~base['protected'] | board)
    assert np.all(~base['campus'] | board)
    assert not np.any(board & base['forbidden'] & ~base['protected'])
    assert mod.land.exact_land_contained(base['editable_rings'],rings)
    assert mod.land.exact_land_contained(base['returned_rings'],rings)
    assert sum(map(len,rings)) < 2274

def test_region_schema_and_determinism():
    from write_the_ground import RegionFile
    a=mod.build(); b=mod.build()
    assert a['region']==b['region']
    RegionFile.model_validate(a['region'])

def test_land_and_campus_share_main_component_without_new_park():
    from scipy import ndimage
    r=mod.build(); b=r['base']; labels,n=ndimage.label(r['board'])
    for mask in (b['campus'],b['protected']):
        assert len(np.unique(labels[mask])) == 1
    assert np.unique(labels[b['campus']])[0] == np.unique(labels[b['protected']])[0] != 0
    outside=b['park'] & ~b['wedge']
    assert not np.any(outside & r['board'] & ~b['board'])
    assert not np.any(r['immutable'] & (r['board'] ^ b['board']))
