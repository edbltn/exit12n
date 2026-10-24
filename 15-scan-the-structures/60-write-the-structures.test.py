import json
from pathlib import Path

import numpy as np
import pytest
from write_the_structures import NODATA16, DecksFile, PiersFile, TreesFile, pack_buildings, pack_trees

DATA = Path(__file__).resolve().parent / "data"


def test_trees_table_keeps_each_field_within_its_step(tmp_path):
    trees = [[505.93, 929.27, 2.5, 24.92, 2.68, None, None], [-1200.04, -2800.0, None, 15.0, 3.0, 14.2, "Quercus rubra"]]
    pack_trees(tmp_path, trees)
    web = json.loads((tmp_path / "trees-web.json").read_text())
    raw = np.fromfile(tmp_path / "trees.i16", "<i2").reshape(2, 7)
    assert web["species"] == [None, "Quercus rubra"] and raw[1, 6] == 1 and raw[0, 6] == 0
    assert raw[0, 5] == NODATA16 and raw[1, 2] == NODATA16
    back = raw[:, :6] * np.array(web["scales"][:6])
    assert abs(back[0, 0] - 505.93) <= 0.05 and abs(back[0, 3] - 24.92) <= 0.005 and abs(back[1, 5] - 14.2) < 1e-6
    assert (tmp_path / "trees.i16.gz").exists()


def test_buildings_come_back_to_the_centimetre(tmp_path):
    xyz = np.array([[100, -50, 20], [101.237, -52.5, 30.01], [-8, 7, 3], [500.5, 7, 3]], dtype="<f4")
    index = [{"bin": "1", "offset": 0, "count": 2, "roofCount": 2}, {"bin": "2", "offset": 2, "count": 2, "roofCount": 0}]
    pack_buildings(tmp_path, xyz, index)
    web = json.loads((tmp_path / "buildings-web.json").read_text())
    raw = np.fromfile(tmp_path / "buildings.i16", "<i2").reshape(-1, 3)
    back = np.zeros_like(xyz)
    for offset, count, _, ox, oy, oz, scale in web["spans"]:
        back[offset:offset + count] = raw[offset:offset + count] * scale + [ox, oy, oz]
    assert np.abs(back - xyz).max() <= 0.005 + 1e-4
    assert web["vertexCount"] == 4 and web["spans"][1][2] == 0


def test_a_wide_building_gets_coarser_steps_rather_than_wrapping(tmp_path):
    xyz = np.array([[0, 0, 0], [900, 0, 0]], dtype="<f4")
    pack_buildings(tmp_path, xyz, [{"bin": "w", "offset": 0, "count": 2, "roofCount": 0}])
    span = json.loads((tmp_path / "buildings-web.json").read_text())["spans"][0]
    raw = np.fromfile(tmp_path / "buildings.i16", "<i2").reshape(-1, 3)
    assert span[6] > 0.01 and abs(raw[1, 0] * span[6] + span[3] - 900) <= span[6]


@pytest.mark.skipif(not (DATA / "trees.json").exists(), reason="15-scan-the-structures has not run")
def test_the_written_files_match_their_models():
    assert TreesFile.model_validate_json((DATA / "trees.json").read_text()).count > 0
    DecksFile.model_validate_json((DATA / "decks.json").read_text())
    PiersFile.model_validate_json((DATA / "piers.json").read_text())
