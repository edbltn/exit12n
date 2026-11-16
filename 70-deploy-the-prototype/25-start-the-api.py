"""Start the votes API in its container. The image carries the API's files as they were when it was built; a fast-lane
release names a bundle of newer ones (EXIT12N_BUNDLE_URL, a gs:// object in the project's bundles bucket, and
EXIT12N_BUNDLE_SHA256), which is fetched with the service's own account, checked against that hash, unpacked and run in
their place: a fix reaches the API as a new revision of the same image, with no build.

A named bundle that cannot be fetched, or whose bytes are not the ones named, is tried a few times and then the start
fails: the revision never comes up, traffic stays where it was, and the files baked into the image are never run under a
release that names a bundle. With no bundle named, the baked files run (what a full deploy leaves, and Exit 12N's way).
EXIT12N_RUNNING_BUNDLE tells the API which bundle it is, for /api/health.
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import re
import sys
import tarfile
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

BAKED = Path("/app")
TRIES = 4
TOKEN_URL = "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token"
BUNDLE = re.compile(r"gs://([a-z0-9][a-z0-9._-]{1,61}[a-z0-9])/([A-Za-z0-9][A-Za-z0-9._/-]{0,200})")
SHA = re.compile(r"[0-9a-f]{64}")


class NoBundle(Exception):
    """The named bundle could not be fetched, or is not the bytes that were named."""


def read_object(bucket: str, name: str, opener=urllib.request.urlopen) -> bytes:
    """The object's bytes, as the service's account (the metadata server's token)."""
    with opener(urllib.request.Request(TOKEN_URL, headers={"Metadata-Flavor": "Google"}), timeout=5) as r:
        token = json.load(r)["access_token"]
    url = f"https://storage.googleapis.com/storage/v1/b/{bucket}/o/{urllib.parse.quote(name, safe='')}?alt=media"
    with opener(urllib.request.Request(url, headers={"Authorization": f"Bearer {token}"}), timeout=20) as r:
        return r.read()


def fetch_bundle(url: str, sha256: str, read=read_object, sleep=time.sleep, tries: int = TRIES) -> bytes:
    """The bundle's bytes, once they hash to `sha256`; NoBundle after `tries` goes."""
    m = BUNDLE.fullmatch(url or "")
    if not m or not SHA.fullmatch(sha256 or ""):
        raise NoBundle(f"EXIT12N_BUNDLE_URL must be gs://bucket/object and EXIT12N_BUNDLE_SHA256 its sha256 (got {url!r}, {sha256!r})")
    why = ""
    for attempt in range(tries):
        if attempt:
            sleep(min(8, 2 ** (attempt - 1)))
        try:
            data = read(m.group(1), m.group(2))
        except Exception as e:  # noqa: BLE001 - whatever the fetch does, it is one more try
            why = f"{type(e).__name__}: {e}"
            continue
        got = hashlib.sha256(data).hexdigest()
        if got == sha256:
            return data
        why = f"its sha256 is {got}, not the {sha256} the revision names"
    raise NoBundle(f"{url} after {tries} tries: {why}")


def unpack(data: bytes, into: Path) -> Path:
    """The bundle's files under `into` (nothing outside it: tarfile's data filter refuses links and climbing paths)."""
    into.mkdir(parents=True, exist_ok=True)
    with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as tar:
        tar.extractall(into, filter="data")
    return into


def root_to_run(env: dict[str, str], read=read_object, sleep=time.sleep, tmp: Path = Path("/tmp")) -> tuple[Path, str]:
    """The folder whose files run, and the bundle's sha256 ("" for the image's own)."""
    url, sha = env.get("EXIT12N_BUNDLE_URL", ""), env.get("EXIT12N_BUNDLE_SHA256", "")
    if not url and not sha:
        return BAKED, ""
    data = fetch_bundle(url, sha, read, sleep)
    return unpack(data, tmp / f"exit12n-bundle-{sha[:16]}"), sha


def main() -> None:
    started = time.monotonic()
    try:
        root, sha = root_to_run(dict(os.environ))
    except NoBundle as e:
        sys.exit(f"exit12n: not starting: {e}")
    if sha:
        print(f"exit12n: running bundle {sha[:16]} (fetched and checked in {time.monotonic() - started:.2f} s)", flush=True)
    os.environ["EXIT12N_RUNNING_BUNDLE"] = sha
    os.environ["PYTHONPATH"] = f"{root}/40-vote-on-proposals:{root}/60-describe-hotspots"
    os.chdir(root)
    # Behind Cloud Run's front end: trust its X-Forwarded-For so the ip hash sees the participant, not the proxy. The live
    # socket (/api/live) runs on the websockets library, named so a missing one fails at start rather than refusing upgrades.
    os.execvp("uvicorn", ["uvicorn", "serve_the_votes:app", "--host", "0.0.0.0", "--port", os.environ.get("PORT", "8080"),
                          "--proxy-headers", "--forwarded-allow-ips=*", "--ws", "websockets"])


if __name__ == "__main__":
    main()
