"""The reader prints a record as a few plain lines that say what the phone heard and what the app did."""
import sys
from pathlib import Path

sys.path[:0] = [str(Path(__file__).resolve().parent)]

import read_the_voice_log as rl  # noqa: E402

RECORD = {
    "id": "0b1e6a52-7a0f-4a3e-9c55-1f5f6f0c0a11", "at": 1_794_840_000_500, "apiBuild": "20261116T140000Z-1111111", "clientAt": 1_794_840_000_000,
    "session": "s-3f2a9c1e77aa", "device": "d-5b0c9d2e41f3", "label": "eric-iphone", "area": "riverside-85-120", "clientBuild": "20261116T143210Z-abc1234", "input": "speech",
    "recognizer": {"lang": "en-US", "final": "the bench by the 96th street steps", "interim": ["the bench", "the bench by the"], "confidence": 0.91, "error": None},
    "heard": "the bench by the 96th street steps",
    "decide": {"action": None, "confidence": 0.2, "by": "fallback", "cached": False, "ms": 142, "serverMs": 3.1, "error": None},
    "place": {"status": "place", "id": "stairs-at-w-96th-st", "label": "Stairs at W 96th St", "how": "named", "by": "local", "confidence": 0.95, "score": 7.0,
              "runnersUp": [{"id": "w-96th-st", "label": "W 96th St", "score": 4.0}], "ms": 150, "serverMs": 9.0, "walked": False, "walkMs": None},
    "outcome": {"did": "done", "kind": "go-place", "target": "stairs-at-w-96th-st", "name": "Stairs at W 96th St", "at": [-110, -470], "line": "Going to Stairs at W 96th St", "confirm": None},
    "error": None, "ms": {"listen": 2100, "decide": 142, "place": 150, "walk": None, "act": 2, "total": 2400},
    "ua": "Mozilla/5.0 (iPhone)", "viewport": {"w": 393, "h": 852, "dpr": 3}, "standalone": False, "locationOn": True, "failed": False, "beyondIndex": True,
}


def test_a_record_reads_as_plain_lines():
    text = rl.as_text(RECORD)
    lines = text.split("\n")
    assert "eric-iphone (device d-5b0c9d, session s-3f2a9c)  riverside-85-120  [beyond the index]" in lines[0]
    assert lines[1] == "  builds   page 20261116T143210Z-abc1234, API 20261116T140000Z-1111111"
    assert "browser, 393×852 @3, location on; Mozilla/5.0 (iPhone)" in lines[2]
    assert "“the bench by the 96th street steps” (speech, en-US, confidence 0.91); on the way: “the bench” → “the bench by the”" in lines[3]
    assert lines[4] == "  action   none by fallback, confidence 0.20, 142 ms round trip, 3 ms in the API"
    assert lines[5] == "  index    stairs-at-w-96th-st “Stairs at W 96th St” (place, named, by local, confidence 0.95, score 7), 150 ms; next: w-96th-st 4"
    assert lines[6] == "  did      done: go-place stairs-at-w-96th-st (Stairs at W 96th St) at -110, -470 m; shown: “Going to Stairs at W 96th St”"
    assert lines[7] == "  took     listen 2100 ms, decide 142 ms, place 150 ms, act 2 ms, total 2400 ms"


def test_a_failure_says_so():
    quiet = {**RECORD, "label": None, "failed": True, "beyondIndex": False, "heard": "", "decide": None, "place": None, "error": "no-speech", "standalone": True, "locationOn": None,
             "recognizer": {"lang": "en-US", "final": "", "interim": [], "confidence": None, "error": "no-speech"},
             "outcome": {"did": "error", "kind": None, "target": None, "name": None, "at": None, "line": "Didn't catch that", "confirm": None}, "ms": {"total": 5000}}
    text = rl.as_text(quiet)
    assert "unnamed (device d-5b0c9d" in text and "[FAILED]" in text and "home screen" in text and "location unknown" in text
    assert "recognizer error: no-speech" in text and "did      error; shown: “Didn't catch that”; error: no-speech" in text


def test_times_are_read_as_ago_or_as_a_date():
    now = 1_794_840_000_000
    assert rl.when("2h", now) == now - 7_200_000 and rl.when("90m", now) == now - 5_400_000 and rl.when("3d", now) == now - 259_200_000
    assert rl.when("2026-11-16T14:00", now) > 0


def test_what_a_visitor_typed_cannot_dress_up_the_terminal_or_fake_a_record():
    nasty = {**RECORD, "recognizer": None, "input": "typed", "heard": "x\x1b[2J\x1b[31m\n2026-11-16 00:00:00  eric-iphone  did done\r\x07"}
    text = rl.as_text(nasty)
    assert "\x1b" not in text and "\r" not in text and "\x07" not in text
    assert len(text.split("\n")) == len(rl.as_text({**RECORD, "recognizer": None, "input": "typed"}).split("\n"))  # no line of its own


def test_production_reads_from_willow_and_asks_gcloud_only_for_the_key(monkeypatch, capsys):
    """Production's API runs on willow since 2026-12-17, so its address is fixed; Cloud Run's exit12n-api may be gone."""
    asked, opened = [], []
    monkeypatch.setattr(rl, "gcloud", lambda *args: asked.append(args) or "the-key")

    class Answer:
        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def read(self):
            return b'{"records": [], "apiBuild": "b", "keepDays": 90}'

    def urlopen(req, timeout):
        opened.append(req)
        return Answer()

    monkeypatch.setattr(rl.urllib.request, "urlopen", urlopen)
    assert rl.main(["--env", "production", "-n", "1"]) == 0
    assert [a[0] for a in asked] == ["secrets"] and "exit12n-voice-log-key" in asked[0]
    assert opened[0].full_url.startswith("https://exit12n-api-shield.eric-72c.workers.dev/api/voice/log?")
    assert opened[0].get_header("X-voice-log-key") == "the-key"
    # Cloudflare in front of willow refuses Python's default user agent (error 1010)
    assert opened[0].get_header("User-agent", "").startswith("exit12n-voice-log-reader")
    assert "from production" in capsys.readouterr().out


def test_riverside_still_finds_its_cloud_run_address(monkeypatch):
    asked = []
    monkeypatch.setattr(rl, "gcloud", lambda *args: asked.append(args) or "https://exit12n-api-riverside-x.a.run.app")
    monkeypatch.setattr(rl.urllib.request, "urlopen", lambda req, timeout: (_ for _ in ()).throw(rl.urllib.error.HTTPError(req.full_url, 404, "", {}, None)))
    assert rl.main(["--env", "riverside"]) == 1
    assert [a[0] for a in asked] == ["run", "secrets"]
