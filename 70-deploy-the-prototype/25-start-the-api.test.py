"""The API's start in its container: a named bundle runs only when its bytes are the ones named; otherwise the start
fails, and the image's own files never run under a release that names a bundle."""
import hashlib
import sys
from pathlib import Path

import pytest

sys.path[:0] = [str(Path(__file__).resolve().parent)]

import pack_the_api as pk  # noqa: E402
import start_the_api as st  # noqa: E402


@pytest.fixture
def bundle(tmp_path):
    staged = tmp_path / "staged"
    (staged / "40-vote-on-proposals" / "schema-changes").mkdir(parents=True)
    (staged / "40-vote-on-proposals" / "50-serve-the-votes.py").write_text("app = 'new'\n")
    (staged / "40-vote-on-proposals" / "schema-changes" / "10-x.sql").write_text("CREATE TABLE x (id TEXT);\n")
    data = pk.pack(staged)
    return staged, data, hashlib.sha256(data).hexdigest()


def test_the_same_files_always_pack_to_the_same_bytes(bundle, tmp_path):
    staged, data, _ = bundle
    (staged / "40-vote-on-proposals" / "50-serve-the-votes.py").touch()  # a new time changes nothing
    assert pk.pack(staged) == data
    (staged / "40-vote-on-proposals" / "50-serve-the-votes.py").write_text("app = 'newer'\n")
    assert pk.pack(staged) != data


def test_with_no_bundle_named_the_images_own_files_run():
    assert st.root_to_run({}) == (st.BAKED, "")


def test_a_named_bundle_is_fetched_checked_and_unpacked(bundle, tmp_path):
    _, data, sha = bundle
    asked = []
    root, running = st.root_to_run({"EXIT12N_BUNDLE_URL": f"gs://bundles/api/{sha}.tgz", "EXIT12N_BUNDLE_SHA256": sha},
                                   read=lambda b, n: asked.append((b, n)) or data, tmp=tmp_path)
    assert asked == [("bundles", f"api/{sha}.tgz")] and running == sha and root != st.BAKED
    assert (root / "40-vote-on-proposals" / "50-serve-the-votes.py").read_text() == "app = 'new'\n"
    assert (root / "40-vote-on-proposals" / "schema-changes" / "10-x.sql").is_file()


def test_bytes_that_are_not_the_ones_named_are_never_run(bundle, tmp_path):
    _, data, sha = bundle
    waits = []
    with pytest.raises(st.NoBundle, match="after 4 tries: its sha256 is"):
        st.root_to_run({"EXIT12N_BUNDLE_URL": f"gs://bundles/api/{sha}.tgz", "EXIT12N_BUNDLE_SHA256": sha}, read=lambda b, n: data + b"x", sleep=waits.append, tmp=tmp_path)
    assert waits == [1, 2, 4] and not list(tmp_path.glob("exit12n-bundle-*"))  # tried four times, nothing unpacked


def test_a_fetch_that_fails_is_tried_again_and_then_the_start_fails(bundle, tmp_path):
    _, data, sha = bundle
    env = {"EXIT12N_BUNDLE_URL": f"gs://bundles/api/{sha}.tgz", "EXIT12N_BUNDLE_SHA256": sha}
    answers = [OSError("no route"), TimeoutError("slow"), data]
    def flaky(b, n):
        a = answers.pop(0)
        if isinstance(a, Exception):
            raise a
        return a
    assert st.root_to_run(env, read=flaky, sleep=lambda s: None, tmp=tmp_path)[1] == sha  # the third go
    def down(b, n):
        raise OSError("the bucket is away")
    with pytest.raises(st.NoBundle, match="OSError: the bucket is away"):
        st.root_to_run(env, read=down, sleep=lambda s: None, tmp=tmp_path)


@pytest.mark.parametrize("env", [
    {"EXIT12N_BUNDLE_URL": "gs://bundles/api/x.tgz"},  # a bundle with no hash
    {"EXIT12N_BUNDLE_SHA256": "a" * 64},  # a hash with no bundle
    {"EXIT12N_BUNDLE_URL": "https://evil.example/x.tgz", "EXIT12N_BUNDLE_SHA256": "a" * 64},
    {"EXIT12N_BUNDLE_URL": "gs://bundles/../x", "EXIT12N_BUNDLE_SHA256": "a" * 64},
    {"EXIT12N_BUNDLE_URL": "gs://bundles/api/x.tgz", "EXIT12N_BUNDLE_SHA256": "not-a-hash"},
])
def test_half_a_name_or_a_bad_one_fails_the_start_rather_than_running_the_images_files(env):
    with pytest.raises(st.NoBundle):
        st.root_to_run(env, read=lambda b, n: b"", sleep=lambda s: None)


def test_a_bundle_cannot_write_outside_its_folder(tmp_path):
    import io, tarfile
    raw = io.BytesIO()
    with tarfile.open(fileobj=raw, mode="w:gz") as tar:
        info = tarfile.TarInfo("../escaped.py")
        info.size = 1
        tar.addfile(info, io.BytesIO(b"x"))
    with pytest.raises(Exception):
        st.unpack(raw.getvalue(), tmp_path / "in")
    assert not (tmp_path / "escaped.py").exists()


def test_the_image_key_changes_with_any_file_the_image_is_built_from(tmp_path):
    a, b = tmp_path / "Dockerfile", tmp_path / "requirements.txt"
    a.write_text("FROM x\n"); b.write_text("fastapi==1\n")
    key = pk.image_key([a, b])
    assert pk.image_key([a, b]) == key
    b.write_text("fastapi==2\n")
    assert pk.image_key([a, b]) != key


def test_start_never_trusts_arbitrary_forwarded_headers(tmp_path, monkeypatch):
    args = []
    monkeypatch.setattr(st, "root_to_run", lambda env: (tmp_path, ""))
    monkeypatch.setattr(st.os, "execvp", lambda name, argv: args.extend(argv))
    monkeypatch.chdir(tmp_path)
    st.main()
    assert "--no-proxy-headers" in args
    assert not any("forwarded-allow-ips" in arg for arg in args)


def test_start_bounds_websocket_frames_before_application_reads(tmp_path, monkeypatch):
    args = []
    monkeypatch.setattr(st, 'root_to_run', lambda env: (tmp_path, ''))
    monkeypatch.setattr(st.os, 'execvp', lambda name, argv: args.extend(argv))
    monkeypatch.chdir(tmp_path)
    st.main()
    assert args[args.index('--ws-max-size') + 1] == '1024'
    assert args[args.index('--ws-max-queue') + 1] == '4'
