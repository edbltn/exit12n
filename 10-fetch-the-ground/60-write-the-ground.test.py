import gzip
import io
import json
from pathlib import Path

import numpy as np
import pytest
from write_the_ground import NODATA16, GroundMeta, RegionFile, SiteFile, to_int16, web_ortho, write_binary, write_heights

DATA = Path(__file__).resolve().parent / "data"


def test_int16_centimetres_round_trip_within_half_a_centimetre():
    a = np.array([[-0.63, 3.7412], [46.95, np.nan]], dtype=np.float32)
    raw, offset = to_int16(a)
    assert offset == 0.0 and raw.dtype == np.dtype("<i2") and raw[1, 1] == NODATA16
    back = raw.astype(np.float32) * 0.01 + offset
    assert np.abs(back[np.isfinite(a)] - a[np.isfinite(a)]).max() <= 0.005


def test_int16_moves_its_offset_when_the_heights_sit_high():
    a = np.array([400.0, 420.5], dtype=np.float32)
    raw, offset = to_int16(a)
    assert offset == 410
    assert np.allclose(raw * 0.01 + offset, a, atol=0.005)
    with pytest.raises(ValueError):
        to_int16(np.array([0.0, 900.0], dtype=np.float32))


def test_binaries_get_a_gz_sibling_and_heights_both_copies(tmp_path):
    write_binary(tmp_path / "x.bin", b"abc" * 100)
    assert gzip.decompress((tmp_path / "x.bin.gz").read_bytes()) == b"abc" * 100
    f32, enc = write_heights(tmp_path, "heights", np.ones((2, 3), np.float32) * 4.2)
    assert f32 == "heights.f32" and enc.file == "heights.i16" and enc.scale == 0.01
    assert np.fromfile(tmp_path / "heights.i16", "<i2").tolist() == [420] * 6
    assert (tmp_path / "heights.i16.gz").exists()


def test_web_ortho_is_capped_and_still_a_jpeg():
    from PIL import Image
    buf = io.BytesIO()
    Image.new("RGB", (300, 200), (120, 140, 90)).save(buf, "JPEG")
    small = Image.open(io.BytesIO(web_ortho(buf.getvalue(), 150, 85)))
    assert small.size == (150, 100) and small.format == "JPEG"


# A checkout carries only the web copies of the data; the full grids are pipeline outputs.
@pytest.mark.skipif(not all((DATA / n).exists() for n in ("heights.f32", "heights-middle.f32", "heights-context.json")),
                    reason="10-fetch-the-ground has not run (a checkout carries only the web copies)")
def test_the_written_files_match_their_models():
    for name in ("heights.json", "heights-middle.json", "heights-context.json"):
        meta = GroundMeta.model_validate_json((DATA / name).read_text())
        assert (DATA / meta.heightsFile).stat().st_size == meta.width * meta.height * 4
        if meta.int16:
            assert (DATA / meta.int16.file).stat().st_size == meta.width * meta.height * 2
    region = RegionFile.model_validate_json((DATA / "region.json").read_text())
    assert region.easement.ramp and region.neighbourhood.outlines
    site = SiteFile.model_validate(json.loads((DATA / "site.json").read_text()))
    assert site.trees and site.buildings
