"""Pytest's root hooks (a tool-pinned name, so it stays at the root unnumbered).

1. The numbered-module import hook (00-set-up/05-find-numbered-modules.py), so a plain `pytest` imports
   `serve_the_votes` before 00-set-up/10-install-the-hook.sh has ever run.
2. A throwaway Postgres (the pgserver wheel, on a Unix socket in a temporary folder) when
   EXIT12N_TEST_DATABASE_URL is unset, so the default run covers the production store and its presence.
   It starts in pytest_configure, before collection, because the tests' skip markers read the variable at import.
"""
from __future__ import annotations

import os
import runpy
import shutil
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
runpy.run_path(str(ROOT / "00-set-up" / "05-find-numbered-modules.py"))

_postgres = None  # (server, folder) while this run owns one
_postgres_note = ""


def pytest_configure(config) -> None:
    global _postgres, _postgres_note
    from refuse_overpass import install as refuse_overpass   # no test may reach an Overpass server (10-fetch-the-ground/18-refuse-overpass.py)
    refuse_overpass()
    if os.environ.get("EXIT12N_TEST_DATABASE_URL"):
        _postgres_note = "Postgres tests: against EXIT12N_TEST_DATABASE_URL"
        return
    folder = Path(tempfile.mkdtemp(prefix="exit12n-pg-"))
    try:
        import pgserver  # noqa: PLC0415 (only when a Postgres is wanted)

        server = pgserver.get_server(folder / "pgdata", cleanup_mode="stop")
        os.environ["EXIT12N_TEST_DATABASE_URL"] = server.get_uri()
        _postgres = (server, folder)
        _postgres_note = f"Postgres tests: a throwaway pgserver in {folder}"
    except Exception as e:  # noqa: BLE001 (any failure means: skip the Postgres tests, say why)
        shutil.rmtree(folder, ignore_errors=True)
        _postgres_note = f"Postgres tests skipped: pgserver could not start ({type(e).__name__}: {e})"


def pytest_report_header(config) -> str:
    return _postgres_note


def pytest_unconfigure(config) -> None:
    global _postgres
    if _postgres is None:
        return
    server, folder = _postgres
    _postgres = None
    os.environ.pop("EXIT12N_TEST_DATABASE_URL", None)
    try:
        server.cleanup()
    finally:
        shutil.rmtree(folder, ignore_errors=True)


def signed_model_client(app):
    """A real account/session for model-route fixtures; anonymous-admission tests override Authorization explicitly."""
    import secrets
    import time
    import sign_in_with_city_edit as auth
    from fastapi.testclient import TestClient
    store, now, user = app.state.store, int(time.time() * 1000), "model-fixture-account"
    token = secrets.token_urlsafe(32)
    with store._tx(write=True) as cur:
        store._user(cur, user, now)
        cur.execute(store._q("UPDATE users SET kind='account',subject=? WHERE id=?"), ("google-oauth2|model-fixture", user))
        cur.execute(store._q("INSERT INTO sessions(token_hash,user_id,created_at,last_seen) VALUES (?,?,?,?)"), (auth.secret_hash(token), user, now, now))
    return TestClient(app, headers={"Authorization": "Bearer " + token})
