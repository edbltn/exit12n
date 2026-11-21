from types import SimpleNamespace
import fetch_the_ground as fetch


def test_exit12n_pipeline_applies_compact_region_after_study_area(monkeypatch):
    raw = {"original": True}
    compact = {"compact": True}
    calls = []
    monkeypatch.setattr(fetch, "AREA", None)
    monkeypatch.setattr(fetch, "build_study_area", lambda *a, **k: raw)
    monkeypatch.setattr(fetch, "compact_exit12n_region", lambda region, pieces, streets: calls.append((region, pieces, streets)) or compact, raising=False)
    pieces, streets = {"source": "pieces"}, {"source": "streets"}
    assert fetch.draw_study_areas({}, pieces, (40.8, -73.9), 3, [], streets) is compact
    assert calls == [(raw, pieces, streets)]


def test_other_area_pipeline_keeps_its_existing_park_builder(monkeypatch):
    area, park = SimpleNamespace(key="riverside-85-120"), {"park": True}
    monkeypatch.setattr(fetch, "AREA", area)
    monkeypatch.setattr(fetch, "build_park_area", lambda *args: park)
    monkeypatch.setattr(fetch, "compact_exit12n_region", lambda *args: (_ for _ in ()).throw(AssertionError("wrong area")), raising=False)
    assert fetch.draw_study_areas({}, {}, (0, 0), 0, [], {}) is park


def test_compact_region_rejects_a_different_coordinate_origin():
    import pytest
    with pytest.raises(ValueError, match="origin"):
        fetch.compact_exit12n_region({"origin": {"lat": 0, "lon": 0}}, {}, {})


def test_compact_region_keeps_pinned_street_cuts_when_live_fetch_is_narrow(monkeypatch):
    captured = []
    monkeypatch.setattr(fetch, "build_compact_extent", lambda source: captured.append(source) or {"region": source["region"]})
    origin = {"lat": 40.81765, "lon": -73.961037}
    fetch.compact_exit12n_region({"origin": origin}, {}, {"ways": []})
    ids = {way["id"] for way in captured[0]["streets"]["ways"]}
    assert {497250990, 497250991, 1320550162} <= ids


def test_middle_grid_only_skipped_when_exit12n_board_fits_with_margin():
    from measure_in_local_metres import Box
    inner = Box(-1, -1, 1, 1)
    board = [-.5, -.5, .5, .5]
    assert fetch.middle_grid_files(None, inner, board) == []
    assert fetch.middle_grid_files(None, inner, [-1.1, -.5, .5, .5]) == ["heights-middle.json"]
    assert fetch.middle_grid_files(object(), inner, board) == ["heights-middle.json"]


def test_committed_inner_only_metadata_covers_the_committed_board():
    import json
    from pathlib import Path
    from measure_in_local_metres import Box
    data = Path(__file__).parent / "data"
    meta = json.loads((data / "heights.json").read_text())
    region = json.loads((data / "region.json").read_text())
    # W 114th lies beyond the one-metre ramp grid.  The compact board therefore
    # loads its already-compact two-metre board grid instead of sampling beyond
    # the inner grid's edge.
    assert meta.get("coarserFiles") == ["heights-middle.json"]
    assert fetch.middle_grid_files(None, Box(*meta["bbox"]), region["neighbourhood"]["bboxLonLat"]) == ["heights-middle.json"]
