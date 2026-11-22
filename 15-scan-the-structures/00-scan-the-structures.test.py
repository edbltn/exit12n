import scan_the_structures as scan


def test_lines_only_lays_the_markings_and_rails_alone(monkeypatch, tmp_path):
    calls = []
    monkeypatch.setattr(scan, "lay_streets", lambda out, ground, frame, **kw: calls.append(("lay", out, kw)))
    monkeypatch.setattr(scan, "paint_surfaces", lambda *a, **kw: calls.append(("paint",)))
    monkeypatch.setattr(scan, "AREA", object())  # the existing-area path keeps its original output
    assert scan.main(["--lines-only", "--out", str(tmp_path)]) == 0
    assert calls == [("lay", tmp_path, {"lines_only": True})]     # no repaint, and surfaces-ground left as it is


def test_pack_only_compacts_exit12n_but_leaves_other_areas_alone(monkeypatch, tmp_path):
    calls = []
    monkeypatch.setattr(scan, "pack_existing", lambda out: {})
    monkeypatch.setattr(scan, "compact_packed_structures", lambda out, region: calls.append((out, region)) or {}, raising=False)
    monkeypatch.setattr(scan, "GROUND", tmp_path / "ground")
    monkeypatch.setattr(scan, "AREA", None)
    assert scan.main(["--pack-only", "--out", str(tmp_path)]) == 0
    assert calls == [(tmp_path, tmp_path / "ground" / "region.json")]
    calls.clear()
    monkeypatch.setattr(scan, "AREA", object())
    assert scan.main(["--pack-only", "--out", str(tmp_path)]) == 0
    assert calls == []


def test_lines_only_compacts_exit12n_tiles_after_generation(monkeypatch, tmp_path):
    calls = []
    monkeypatch.setattr(scan, "AREA", None)
    monkeypatch.setattr(scan, "GROUND", tmp_path / "ground")
    monkeypatch.setattr(scan, "lay_streets", lambda *args, **kwargs: calls.append("lay"))
    monkeypatch.setattr(scan, "compact_surface_tiles", lambda out, region, stems: calls.append((out, region, stems)) or {}, raising=False)
    assert scan.main(["--lines-only", "--out", str(tmp_path)]) == 0
    assert calls == ["lay", (tmp_path, tmp_path / "ground" / "region.json", ("surfaces-lines",))]


def test_exit12n_street_tiles_are_thinned_after_they_are_compacted(monkeypatch, tmp_path):
    calls = []
    monkeypatch.setattr(scan, "AREA", None)
    monkeypatch.setattr(scan, "GROUND", tmp_path / "ground")
    monkeypatch.setattr(scan, "lay_streets", lambda *args, **kwargs: calls.append("lay"))
    monkeypatch.setattr(scan, "compact_surface_tiles", lambda out, region, stems=None: calls.append(("compact", stems)) or {}, raising=False)
    monkeypatch.setattr(scan, "thin_surface_tiles", lambda out, stems=None: calls.append(("thin", out, stems)) or {}, raising=False)
    assert scan.main(["--lines-only", "--out", str(tmp_path)]) == 0
    assert calls == ["lay", ("compact", ("surfaces-lines",)), ("thin", tmp_path, ("surfaces-lines",))]
    calls.clear()
    monkeypatch.setattr(scan, "paint_surfaces", lambda *a, **kw: calls.append("paint"))
    assert scan.main(["--surfaces-only", "--out", str(tmp_path)]) == 0
    assert calls == ["paint", "lay", ("compact", None), ("thin", tmp_path, ("surfaces-ground", "surfaces-lines"))]


def test_other_areas_street_tiles_are_not_thinned(monkeypatch, tmp_path):
    calls = []
    monkeypatch.setattr(scan, "AREA", object())
    monkeypatch.setattr(scan, "lay_streets", lambda *args, **kwargs: calls.append("lay"))
    monkeypatch.setattr(scan, "thin_surface_tiles", lambda *a, **kw: calls.append("thin") or {}, raising=False)
    assert scan.main(["--lines-only", "--out", str(tmp_path)]) == 0
    assert calls == ["lay"]
