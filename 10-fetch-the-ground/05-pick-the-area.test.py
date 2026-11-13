import json
from pathlib import Path

import pytest
from pick_the_area import AREAS, EXIT12N_ORIGIN, area_named, current_area, data_folder, origin_of


def write_area(folder: Path, key: str = "somewhere", **over) -> None:
    d = {"key": key, "name": "Somewhere", "origin": {"lat": 40.8, "lon": -73.97}} | over
    (folder / f"{key}.json").write_text(json.dumps(d))


def test_with_no_area_set_everything_is_exit12n_as_it_was(tmp_path):
    assert current_area({}) is None
    assert current_area({"EXIT12N_AREA": ""}) is None
    assert current_area({"EXIT12N_AREA": "  "}) is None
    assert origin_of(None) == EXIT12N_ORIGIN == (40.81765, -73.961037)
    assert data_folder(tmp_path / "10-fetch-the-ground", None) == tmp_path / "10-fetch-the-ground" / "data"


def test_an_area_has_its_own_origin_and_data_folder(tmp_path):
    write_area(tmp_path)
    area = current_area({"EXIT12N_AREA": "somewhere"}, tmp_path)
    assert area and area.key == "somewhere" and area.name == "Somewhere"
    assert origin_of(area) == (40.8, -73.97)
    assert data_folder(tmp_path / "15-scan-the-structures", area) == tmp_path / "15-scan-the-structures" / "data" / "somewhere"


def test_an_unknown_area_says_which_ones_there_are(tmp_path):
    write_area(tmp_path)
    with pytest.raises(SystemExit, match="somewhere"):
        current_area({"EXIT12N_AREA": "nowhere"}, tmp_path)
    with pytest.raises(SystemExit):
        area_named("../x", tmp_path)


def test_a_file_must_carry_its_own_key(tmp_path):
    write_area(tmp_path, "one")
    (tmp_path / "two.json").write_text((tmp_path / "one.json").read_text())
    with pytest.raises(SystemExit, match="one"):
        area_named("two", tmp_path)


def test_the_riverside_area_is_defined():
    a = area_named("riverside-85-120")
    d = a.definition
    assert 40.78 < a.origin[0] < 40.82 and -73.99 < a.origin[1] < -73.95
    assert d["park"]["id"] == "M071" and d["park"]["marginM"] > 0
    assert {"south", "north"} <= d["park"]["cuts"].keys()
    assert (AREAS / "riverside-85-120.json").is_file()

