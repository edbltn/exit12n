import importlib.util
from pathlib import Path
import numpy as np
from scipy import ndimage
HERE=Path(__file__).parent
spec=importlib.util.spec_from_file_location('land_perf',HERE/'41-land-perf.py')
mod=importlib.util.module_from_spec(spec); spec.loader.exec_module(mod)

def test_exported_board_covers_protected_land_and_only_exempts_protected_park():
    r=mod.build(); exported=mod.strict.rasterize_rings(r['raster'],r['region']['neighbourhood']['outlines'])
    assert np.array_equal(exported,r['board'])
    assert not np.any(r['protected'] & ~exported)
    assert not np.any(exported & r['forbidden'] & ~r['protected'])
    assert not np.any(r['campus'] & ~exported)
    assert sum(map(len,r['region']['neighbourhood']['outlines'])) <= 8192

def test_source_polygon_boundaries_are_in_exported_board():
    r=mod.build()
    for rings in (r['editable_rings'],r['returned_rings']):
        assert mod.edge_samples_outside(rings,r['region']['neighbourhood']['outlines'],0.5)==0

def test_schema_determinism_and_easement_unchanged():
    from write_the_ground import RegionFile
    a=mod.build(); b=mod.build()
    assert a['region']==b['region']
    assert a['region']['easement']==mod.strict.base.load_inputs()['region']['easement']
    RegionFile.model_validate(a['region'])

def test_exact_polygon_containment_of_each_source_land():
    r=mod.build(); board=r['region']['neighbourhood']['outlines']
    assert mod.exact_land_contained(r['editable_rings'],board)
    assert mod.exact_land_contained(r['returned_rings'],board)

def test_one_cell_margin_is_needed_for_these_sources():
    r=mod.build(); R=r['raster']
    no_margin=(r['board'] & ~r['forbidden']) | mod.protect_polygon(R,r['editable_rings'],0) | mod.protect_polygon(R,r['returned_rings'],0)
    rings=mod.strict.exact_rings(R,no_margin)
    assert not mod.exact_land_contained(r['editable_rings'],rings)
    assert not mod.exact_land_contained(r['returned_rings'],rings)
