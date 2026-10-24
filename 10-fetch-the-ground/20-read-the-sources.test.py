import numpy as np
from read_the_sources import ortho_tiles


def test_ortho_tiles_cover_the_image_within_the_wms_limit():
    tiles = ortho_tiles(9000, 5000, 4096)
    assert all(x1 - x0 <= 4096 and y1 - y0 <= 4096 for x0, y0, x1, y1 in tiles)
    covered = np.zeros((5000, 9000), dtype=np.int8)
    for x0, y0, x1, y1 in tiles:
        covered[y0:y1, x0:x1] += 1
    assert (covered == 1).all()
    assert ortho_tiles(1750, 1700, 4096) == [(0, 0, 1750, 1700)]
