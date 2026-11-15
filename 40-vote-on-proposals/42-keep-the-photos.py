"""Keep the photos: one photo a drawing (a ponding report's, after rain), on disk beside the votes, local only. What is
kept is never what was sent: the upload is decoded as a picture (JPEG, PNG or WebP by its content, not its header),
turned upright by its orientation tag, and written again as a plain JPEG no longer than 1280 px a side, so no EXIF
(the phone's location, its make, the time) survives; the bytes are capped before they are decoded."""
from __future__ import annotations

import io
import os
import re
import uuid
from pathlib import Path

from PIL import Image, ImageOps, UnidentifiedImageError

MAX_UPLOAD_BYTES = 1_500_000
MAX_SIDE = 1280
MAX_PIXELS = 8_000_000  # decoded size cap (the page sends at most 1280 px a side, under 2 million): a small file that unpacks huge is refused, and one decode stays near 25 MB
KINDS = {"JPEG", "PNG", "WEBP"}
ID = re.compile(r"[A-Za-z0-9_-]{8,64}")  # used with fullmatch: `$` would let a trailing newline through


class NotAPicture(ValueError):
    """The bytes are not a JPEG, PNG or WebP picture of a sane size."""


def clean(raw: bytes) -> bytes:
    """The upload as a plain upright JPEG of at most MAX_SIDE a side with no metadata."""
    if len(raw) > MAX_UPLOAD_BYTES:
        raise NotAPicture("too big")
    try:
        img = Image.open(io.BytesIO(raw))
        if img.format not in KINDS:
            raise NotAPicture(f"{img.format or 'unknown'} is not a photo type")
        if img.width * img.height > MAX_PIXELS:  # Pillow only warns up to twice its own limit, so the cap is checked here, before any decoding
            raise NotAPicture("too many pixels")
        img = ImageOps.exif_transpose(img)  # upright first: the orientation tag is metadata and is dropped below
        if img.format == "JPEG":
            img.draft("RGB", (MAX_SIDE * 2, MAX_SIDE * 2))  # the decoder may skip detail it will throw away
        img.load()
    except NotAPicture:
        raise
    except Exception as e:  # noqa: BLE001 - a damaged file fails in many ways (bad EXIF, truncation); every one is "not a picture"
        raise NotAPicture("not a picture") from e
    if img.mode in ("RGBA", "LA", "P") and ("A" in img.getbands() or "transparency" in img.info):
        flat = Image.new("RGB", img.size, (255, 255, 255))  # transparent pixels become white, not black
        flat.paste(img.convert("RGBA"), mask=img.convert("RGBA").getchannel("A"))
        img = flat
    img = img.convert("RGB")
    img.thumbnail((MAX_SIDE, MAX_SIDE))
    out = io.BytesIO()
    img.save(out, "JPEG", quality=82, optimize=True)  # no exif= argument: nothing of the original's metadata is written
    return out.getvalue()


class PhotoShelf:
    """The photos in one folder, a file a drawing."""

    def __init__(self, folder: Path) -> None:
        self.folder = folder

    def _path(self, sid: str) -> Path:
        if not ID.fullmatch(sid):
            raise ValueError("not a drawing id")
        return self.folder / f"{sid}.jpg"

    def save(self, sid: str, raw: bytes) -> None:
        final = self._path(sid)  # the id is checked before anything is decoded or any folder made
        data = clean(raw)
        self.folder.mkdir(parents=True, exist_ok=True)
        tmp = final.with_suffix(f".{uuid.uuid4().hex[:8]}.part")  # its own name, so two saves of one id do not share a file
        tmp.write_bytes(data)
        tmp.replace(final)

    def read(self, sid: str) -> bytes | None:
        try:
            return self._path(sid).read_bytes()
        except (FileNotFoundError, ValueError):
            return None

    def ids(self) -> list[str]:
        return sorted(p.stem for p in self.folder.glob("*.jpg")) if self.folder.is_dir() else []

    def delete(self, sid: str) -> None:
        try:
            self._path(sid).unlink()
        except (FileNotFoundError, ValueError):
            pass


_TABLE_MADE: set[str] = set()


class PostgresPhotoShelf:
    """The same shelf in the votes database, where Cloud Run's restarts cannot lose it: a `photos` table (made when first
    used; one row a drawing, the cleaned JPEG as bytea, never more than a megabyte or so). Short connections, as the
    photos are few and a request is one statement."""

    def __init__(self, url: str) -> None:
        self.url = url

    def _connect(self):
        import psycopg  # noqa: PLC0415 (only a database-backed API has it)
        con = psycopg.connect(self.url, connect_timeout=10)
        if self.url not in _TABLE_MADE:
            con.execute("CREATE TABLE IF NOT EXISTS photos (id text PRIMARY KEY, jpeg bytea NOT NULL, created_at timestamptz NOT NULL DEFAULT now())")
            con.commit()
            _TABLE_MADE.add(self.url)
        return con

    @staticmethod
    def _checked(sid: str) -> str:
        if not ID.fullmatch(sid):
            raise ValueError("not a drawing id")
        return sid

    def save(self, sid: str, raw: bytes) -> None:
        sid = self._checked(sid)
        data = clean(raw)
        with self._connect() as con:
            con.execute("INSERT INTO photos (id, jpeg) VALUES (%s, %s) ON CONFLICT (id) DO UPDATE SET jpeg = EXCLUDED.jpeg, created_at = now()", (sid, data))

    def read(self, sid: str) -> bytes | None:
        if not ID.fullmatch(sid):
            return None
        with self._connect() as con:
            row = con.execute("SELECT jpeg FROM photos WHERE id = %s", (sid,)).fetchone()
        return bytes(row[0]) if row else None

    def ids(self) -> list[str]:
        with self._connect() as con:
            return [r[0] for r in con.execute("SELECT id FROM photos ORDER BY id").fetchall()]

    def delete(self, sid: str) -> None:
        if ID.fullmatch(sid):
            with self._connect() as con:
                con.execute("DELETE FROM photos WHERE id = %s", (sid,))


def shelf_from_environment(env: dict[str, str] | None = None, here: Path | None = None):
    """EXIT12N_PHOTO_DIR, else the votes database when it is Postgres (EXIT12N_DATABASE_URL), else a `photos` folder beside the
    SQLite votes database, else beside this file."""
    env = os.environ if env is None else env
    if env.get("EXIT12N_PHOTO_DIR"):
        return PhotoShelf(Path(env["EXIT12N_PHOTO_DIR"]))
    if env.get("EXIT12N_DATABASE_URL"):
        return PostgresPhotoShelf(env["EXIT12N_DATABASE_URL"])
    if env.get("EXIT12N_DB_PATH"):
        return PhotoShelf(Path(env["EXIT12N_DB_PATH"]).parent / "photos")
    return PhotoShelf((here or Path(__file__).resolve().parent) / "photos")
