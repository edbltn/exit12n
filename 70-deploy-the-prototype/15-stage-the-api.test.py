"""What the image and a fast-lane bundle are built from: everything the API reads must be staged with it."""
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent


def test_the_staged_api_has_every_schema_change_and_every_table_it_reads(tmp_path):
    subprocess.run(["bash", str(HERE / "15-stage-the-api.sh"), str(tmp_path)], check=True)
    staged = tmp_path / "40-vote-on-proposals"
    changes = sorted(p.name for p in (ROOT / "40-vote-on-proposals" / "schema-changes").glob("[0-9]*-*.sql"))
    assert sorted(p.name for p in (staged / "schema-changes").glob("*.sql")) == changes and any(n.startswith("100-") for n in changes)
    for data in ("nyc-proposal-types.json", "proposal-families.json", "proposal-sizes.json", "58-voice-kinds.json"):
        assert (staged / data).read_bytes() == (ROOT / "40-vote-on-proposals" / data).read_bytes(), data
    assert (staged / "44-remove-as-admin.py").exists()
    # the voice index of kinds (58) reads every area's own types too
    areas = sorted(p.name for p in (ROOT / "10-fetch-the-ground" / "areas").glob("*.json"))
    assert areas and sorted(p.name for p in (tmp_path / "10-fetch-the-ground" / "areas").glob("*.json")) == areas


def test_the_staged_decide_endpoint_finds_the_kind_said_on_its_own(tmp_path):
    """11/22: the voice index of kinds loads its data at import; staged without it, the container would not start."""
    subprocess.run(["bash", str(HERE / "15-stage-the-api.sh"), str(tmp_path / "app")], check=True)
    code = ("import runpy, sys; runpy.run_path('00-set-up/05-find-numbered-modules.py'); sys.path[:0] = ['40-vote-on-proposals']; "
            "import json, decide_cheaply as dc, find_the_kind_said as k; "
            "c = [dc.Choice(**{f: x.get(f, '') if f != 'keywords' else list(x.get(f) or []) for f in ('id', 'label', 'description', 'keywords')}) for x in json.load(open(sys.argv[1]))['exit12n']['choices']]; "
            "print(dc.kind_said('a bike path running', c).value, len(k.KINDS), k.catalogue_ids() <= set(k.KINDS))")
    out = subprocess.run([sys.executable, "-c", code, str(ROOT / "65-speak-to-the-map" / "choices-by-area.json")], cwd=tmp_path / "app", capture_output=True, text=True,
                         env={"PATH": "/usr/bin:/bin", "EXIT12N_DB_PATH": str(tmp_path / "t.sqlite")})
    assert out.returncode == 0, out.stderr[-2000:]
    kind, n, every = out.stdout.split()
    assert kind == "add:add-bike-lane" and int(n) >= 95 and every == "True"


def test_the_staged_api_imports_on_its_own(tmp_path):
    """As the container runs it: only the staged folders on the path, a scratch SQLite, no data folders of the repo."""
    subprocess.run(["bash", str(HERE / "15-stage-the-api.sh"), str(tmp_path / "app")], check=True)
    code = "import runpy, sys; runpy.run_path('00-set-up/05-find-numbered-modules.py'); sys.path[:0] = ['40-vote-on-proposals']; import serve_the_votes as api; print(len(api.SIZES['types']), sorted(n for n, _, _ in __import__('keep_the_votes').schema_changes())[-1])"
    out = subprocess.run([sys.executable, "-c", code], cwd=tmp_path / "app", capture_output=True, text=True,
                         env={"PATH": "/usr/bin:/bin", "EXIT12N_DB_PATH": str(tmp_path / "t.sqlite")})
    assert out.returncode == 0, out.stderr[-2000:]
    assert int(out.stdout.split()[0]) >= 80 and int(out.stdout.split()[1]) >= 100


def test_the_image_copies_every_folder_the_stage_makes(tmp_path):
    """The image is built from the stage; a staged folder the Dockerfile does not copy is missing in the container."""
    subprocess.run(["bash", str(HERE / "15-stage-the-api.sh"), str(tmp_path)], check=True)
    docker = (HERE / "Dockerfile").read_text()
    for d in sorted(p.name for p in tmp_path.iterdir() if p.is_dir() and p.name != "00-set-up"):
        assert f"COPY {d} {d}" in docker, d
