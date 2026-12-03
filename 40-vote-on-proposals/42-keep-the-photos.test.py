import io
from contextlib import nullcontext
from pathlib import Path

import pytest
from keep_the_photos import MAX_SIDE, NotAPicture, PhotoShelf, clean, shelf_from_environment
from PIL import Image


def picture(size=(300, 200), fmt="JPEG", exif=None) -> bytes:
    out = io.BytesIO()
    img = Image.new("RGB", size, (30, 120, 60))
    kwargs = {"exif": exif} if exif is not None else {}
    img.save(out, fmt, **kwargs)
    return out.getvalue()


def gps_exif() -> bytes:
    e = Image.Exif()
    e[0x010F] = "PhoneMaker"          # Make
    e[0x0112] = 1                      # Orientation
    e[0x8825] = {1: "N", 2: (40.0, 48.0, 3.0)}  # a GPS block
    return e.tobytes()


def test_the_kept_photo_has_no_exif_at_all():
    raw = picture(exif=gps_exif())
    assert b"PhoneMaker" in raw and Image.open(io.BytesIO(raw)).getexif()   # the upload carried them
    kept = clean(raw)
    img = Image.open(io.BytesIO(kept))
    assert img.format == "JPEG" and len(img.getexif()) == 0 and b"PhoneMaker" not in kept and b"Exif" not in kept
    assert "exif" not in img.info and "icc_profile" not in img.info


def test_a_turned_phone_photo_is_stood_upright_before_the_tag_goes():
    e = Image.Exif(); e[0x0112] = 6   # rotate 90 to display
    kept = clean(picture((300, 200), exif=e.tobytes()))
    assert Image.open(io.BytesIO(kept)).size == (200, 300)


def test_a_big_picture_is_shrunk_and_png_and_webp_are_taken():
    assert max(Image.open(io.BytesIO(clean(picture((3000, 2000))))).size) == MAX_SIDE
    for fmt in ("PNG", "WEBP"):
        assert Image.open(io.BytesIO(clean(picture(fmt=fmt)))).format == "JPEG"


@pytest.mark.parametrize("raw", [b"", b"GIF89a....", b"<svg xmlns='http://www.w3.org/2000/svg'/>", b"%PDF-1.4 hello", b"x" * 1000])
def test_what_is_not_a_photo_is_refused(raw):
    with pytest.raises(NotAPicture):
        clean(raw)


def test_a_gif_is_not_a_photo_type_and_an_oversized_upload_is_refused_before_decoding():
    out = io.BytesIO(); Image.new("RGB", (10, 10)).save(out, "GIF")
    with pytest.raises(NotAPicture, match="photo type"):
        clean(out.getvalue())
    with pytest.raises(NotAPicture, match="too big"):
        clean(b"\xff\xd8" + b"0" * 1_600_000)


def test_the_shelf_keeps_one_photo_a_drawing_and_forgets_it_with_the_drawing(tmp_path):
    shelf = PhotoShelf(tmp_path / "photos")
    assert shelf.read("sub-000001") is None and shelf.ids() == []
    shelf.save("sub-000001", picture())
    shelf.save("sub-000001", picture((50, 50)))   # a second photo replaces the first
    assert shelf.ids() == ["sub-000001"] and Image.open(io.BytesIO(shelf.read("sub-000001"))).size == (50, 50)
    shelf.delete("sub-000001"); shelf.delete("sub-000001")
    assert shelf.ids() == []
    assert shelf.read("../../etc/passwd") is None   # a drawing id is not a path
    with pytest.raises(ValueError):
        shelf.save("../x", picture())


def test_the_folder_is_the_environments_or_beside_the_database(tmp_path):
    assert shelf_from_environment({"EXIT12N_PHOTO_DIR": str(tmp_path / "p")}).folder == tmp_path / "p"
    assert shelf_from_environment({"EXIT12N_DB_PATH": str(tmp_path / "v.sqlite")}).folder == tmp_path / "photos"
    assert shelf_from_environment({}, tmp_path).folder == tmp_path / "photos"


def test_transparent_pixels_become_white_not_black():
    out = io.BytesIO(); Image.new("RGBA", (20, 20), (0, 0, 0, 0)).save(out, "PNG")
    px = Image.open(io.BytesIO(clean(out.getvalue()))).getpixel((10, 10))
    assert min(px) > 240


def test_too_many_pixels_and_damaged_exif_are_not_a_picture_never_a_crash(monkeypatch):
    import keep_the_photos
    monkeypatch.setattr(keep_the_photos, "MAX_PIXELS", 100)
    with pytest.raises(NotAPicture, match="pixels"):
        clean(picture((50, 50)))
    monkeypatch.undo()
    raw = bytearray(picture(exif=gps_exif()))
    raw[40:80] = b"\xff" * 40   # damage inside the metadata
    try:
        clean(bytes(raw))
    except NotAPicture:
        pass


@pytest.fixture
def postgres_shelf():
    import os
    url = os.environ.get("EXIT12N_TEST_DATABASE_URL")
    if not url:
        pytest.skip("no Postgres for the tests")
    from keep_the_photos import PostgresPhotoShelf
    shelf = PostgresPhotoShelf(url)
    for sid in shelf.ids():
        shelf.delete(sid)
    yield shelf
    for sid in shelf.ids():
        shelf.delete(sid)


def test_the_postgres_shelf_keeps_one_clean_photo_a_drawing(postgres_shelf):
    s = postgres_shelf
    assert s.read("sub-000001") is None and s.ids() == []
    s.save("sub-000001", picture(exif=gps_exif()))
    kept = s.read("sub-000001")
    assert kept and b"PhoneMaker" not in kept and len(Image.open(io.BytesIO(kept)).getexif()) == 0
    s.save("sub-000001", picture((50, 50)))
    assert Image.open(io.BytesIO(s.read("sub-000001"))).size == (50, 50) and s.ids() == ["sub-000001"]
    assert s.read("../x") is None
    with pytest.raises(ValueError):
        s.save("../x", picture())
    with pytest.raises(NotAPicture):
        s.save("sub-000002", b"not a picture")
    s.delete("sub-000001"); s.delete("sub-000001")
    assert s.ids() == []


def test_a_database_url_picks_the_postgres_shelf():
    from keep_the_photos import PostgresPhotoShelf
    assert isinstance(shelf_from_environment({"EXIT12N_DATABASE_URL": "postgresql://x"}), PostgresPhotoShelf)
    assert isinstance(shelf_from_environment({"EXIT12N_DATABASE_URL": "postgresql://x", "EXIT12N_PHOTO_DIR": "/tmp/p"}), PhotoShelf)


def test_a_postgres_shelf_reuses_the_vote_pool_and_invalidates_its_id_cache():
    from keep_the_photos import PostgresPhotoShelf

    class Result:
        def __init__(self, rows=()): self.rows = rows
        def fetchall(self): return self.rows
        def fetchone(self): return self.rows[0] if self.rows else None

    class Connection:
        def __init__(self): self.photos = {"sub-000001": b"old"}
        def transaction(self): return nullcontext()
        def execute(self, sql, args=()):
            if sql.startswith("SELECT id"): return Result([(sid,) for sid in sorted(self.photos)])
            if sql.startswith("INSERT"): self.photos[args[0]] = args[1]; return Result()
            if sql.startswith("DELETE"): self.photos.pop(args[0], None); return Result()
            return Result()

    class Pool:
        def __init__(self): self.con, self.checkouts = Connection(), 0
        def connection(self): self.checkouts += 1; return nullcontext(self.con)

    pool = Pool(); shelf = PostgresPhotoShelf(pool)
    assert shelf.ids() == ["sub-000001"]
    assert shelf.ids() == ["sub-000001"] and pool.checkouts == 1  # cached list, same shared pool
    shelf.save("sub-000002", picture())
    assert shelf.ids() == ["sub-000001", "sub-000002"] and pool.checkouts == 3  # write invalidated the cache
    shelf.delete("sub-000001")
    assert shelf.ids() == ["sub-000002"]


def test_an_id_with_a_trailing_newline_is_refused_and_a_huge_decode_is_not_attempted():
    shelf = PhotoShelf(Path("/nonexistent/x"))
    assert shelf.read("sub-000001\n") is None
    with pytest.raises(ValueError):
        shelf.save("sub-000001\n", picture())
    with pytest.raises(NotAPicture, match="pixels"):
        clean(picture((3200, 3000)))     # 9.6 million pixels: over the cap


def test_photo_routes_use_the_real_vote_pool_and_refresh_other_instance_writes(monkeypatch):
    import os
    import keep_the_photos as photos
    from keep_the_votes import PostgresStore
    url = os.environ.get('EXIT12N_TEST_DATABASE_URL')
    if not url: pytest.skip('throwaway Postgres unavailable')
    store = PostgresStore(url)
    clock = [100.0]
    if hasattr(photos, 'time'):
        monkeypatch.setattr(photos.time, 'monotonic', lambda: clock[0])
    a = photos.shelf_from_store(store, {})
    b = photos.shelf_from_store(store, {})
    sid = 'pooled-photo-check-01'
    try:
        a.delete(sid)
        before = a.ids()
        b.save(sid, picture())
        assert a.ids() == before
        clock[0] += 31
        assert sid in a.ids()
        assert Image.open(io.BytesIO(a.read(sid))).format == 'JPEG'
        a.delete(sid)
        assert sid not in a.ids()
    finally:
        a.delete(sid)
        store.pool.close()
