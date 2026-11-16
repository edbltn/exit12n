"""Pack the API's staged files (15-stage-the-api.sh) as one bundle for the fast lane, and say its sha256:

    python3 72-pack-the-api.py STAGED_FOLDER OUT.tgz      prints the sha256 of OUT.tgz
    python3 72-pack-the-api.py --image-key                prints the key of what the image is built from

The same files always make the same bytes (names sorted, no times, no owners), so the hash names the code: a
revision names its bundle by it, the container checks it before running a line (25-start-the-api.py), and /api/health
says which bundle is running. The image key is the hash of the files a bundle cannot change (the Dockerfile, the
requirements, the start script, the import hook): while it is the same as the serving image's, a fix needs no build.
"""
from __future__ import annotations

import gzip
import hashlib
import io
import sys
import tarfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
IMAGE_FILES = [HERE / "Dockerfile", HERE / "requirements.txt", HERE / "25-start-the-api.py", HERE.parent / "00-set-up" / "05-find-numbered-modules.py"]


def pack(folder: Path) -> bytes:
    """The folder as a gzipped tar whose bytes depend only on the files' names and contents."""
    raw = io.BytesIO()
    with tarfile.open(fileobj=raw, mode="w", format=tarfile.PAX_FORMAT) as tar:
        for path in sorted(p for p in folder.rglob("*") if p.is_file()):
            info = tarfile.TarInfo(path.relative_to(folder).as_posix())
            data = path.read_bytes()
            info.size, info.mtime, info.mode, info.uid, info.gid, info.uname, info.gname = len(data), 0, 0o644, 0, 0, "", ""
            tar.addfile(info, io.BytesIO(data))
    out = io.BytesIO()
    with gzip.GzipFile(fileobj=out, mode="wb", mtime=0, compresslevel=6) as gz:
        gz.write(raw.getvalue())
    return out.getvalue()


def image_key(files: list[Path] = IMAGE_FILES) -> str:
    h = hashlib.sha256()
    for f in files:
        h.update(f.name.encode() + b"\0" + f.read_bytes() + b"\0")
    return h.hexdigest()[:24]


if __name__ == "__main__":
    if sys.argv[1:] == ["--image-key"]:
        print(image_key())
    elif len(sys.argv) == 3:
        data = pack(Path(sys.argv[1]))
        Path(sys.argv[2]).write_bytes(data)
        print(hashlib.sha256(data).hexdigest())
    else:
        sys.exit(__doc__)
