import scan_the_structures as scan


def test_lines_only_lays_the_markings_and_rails_alone(monkeypatch, tmp_path):
    calls = []
    monkeypatch.setattr(scan, "lay_streets", lambda out, ground, frame, **kw: calls.append(("lay", out, kw)))
    monkeypatch.setattr(scan, "paint_surfaces", lambda *a, **kw: calls.append(("paint",)))
    assert scan.main(["--lines-only", "--out", str(tmp_path)]) == 0
    assert calls == [("lay", tmp_path, {"lines_only": True})]     # no repaint, and surfaces-ground left as it is
