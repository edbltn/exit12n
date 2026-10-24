import numpy as np
from find_the_crowns import segment_crowns


def test_crowns_split_a_two_blob_canopy():
    cell = 0.5
    yy, xx = np.mgrid[0:80, 0:120] * cell
    blob = lambda cx, cy, h, r: h * np.exp(-((xx - cx) ** 2 + (yy - cy) ** 2) / (2 * r * r))
    chm = np.maximum(blob(18, 20, 20, 3.5), blob(36, 20, 14, 3.0)).astype(np.float32)
    crowns = segment_crowns(chm, cell)
    assert len(crowns) == 2
    crowns.sort(key=lambda c: c[1])
    (r0, c0, h0, rad0), (r1, c1, h1, rad1) = crowns
    assert abs(c0 * cell - 18) <= 1 and abs(r0 * cell - 20) <= 1
    assert abs(c1 * cell - 36) <= 1 and abs(r1 * cell - 20) <= 1
    assert abs(h0 - 20) < 0.5 and abs(h1 - 14) < 0.5
    assert rad0 > rad1 > 1.0


def test_small_and_low_bumps_are_not_trees():
    cell = 0.5
    yy, xx = np.mgrid[0:40, 0:40] * cell
    low = 2.5 * np.exp(-((xx - 10) ** 2 + (yy - 10) ** 2) / 8)  # under the 3 m minimum
    assert segment_crowns(low.astype(np.float32), cell) == []


def test_a_tall_thin_strip_is_not_a_tree():
    # a 40 m high, 1.5 m wide wall edge next to a 15 m tree: only the tree survives
    cell = 0.5
    yy, xx = np.mgrid[0:80, 0:80] * cell
    chm = (15 * np.exp(-((xx - 10) ** 2 + (yy - 20) ** 2) / (2 * 3.0 ** 2))).astype(np.float32)
    chm[10:70, 60:63] = 40.0
    crowns = segment_crowns(chm, cell)
    assert len(crowns) == 1 and abs(crowns[0][2] - 15) < 0.5
