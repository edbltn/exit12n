import numpy as np
from clip_packed_structures import clip_tree_table, clip_building_table


def test_tree_rows_are_filtered_by_location_without_changing_other_fields():
    rows = np.array([[10, 20, 30, 40, 50, 60, 2], [-10, 30, 31, 41, 51, 61, 3]], dtype='<i2')
    kept = clip_tree_table(rows, [0.1, 0.1], lambda x, y: x >= 0)
    assert kept.tolist() == [rows[0].tolist()]


def test_buildings_keep_whole_spans_and_rebase_offsets():
    raw = np.array([[0, 0, 0], [2, 0, 0], [0, 2, 0], [0, 0, 0], [2, 0, 0], [0, 2, 0]], dtype='<i2')
    spans = [[0, 3, 1, -10, 0, 0, 1], [3, 3, 1, 10, 0, 0, 1]]
    packed, kept = clip_building_table(raw, spans, lambda x, y: x >= 0)
    assert packed.tolist() == raw[3:].tolist()
    assert kept == [[0, 3, 1, 10, 0, 0, 1]]


def test_building_selection_uses_actual_vertex_mean_not_span_origin():
    raw = np.array([[0, 0, 0], [4, 0, 0], [2, 3, 0]], dtype='<i2')
    spans = [[0, 3, 1, -1, 0, 0, 1]]
    packed, kept = clip_building_table(raw, spans, lambda x, y: x > 0)
    assert packed.shape == (3, 3)
    assert len(kept) == 1
