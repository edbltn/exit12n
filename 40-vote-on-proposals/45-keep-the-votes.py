"""Keep the votes: the storage behind the votes API, as one interface with two implementations.

SQLite (the default; `EXIT12N_DB_PATH`, `votes.sqlite` beside this file) runs the app locally; Postgres
(psycopg 3, when `EXIT12N_DATABASE_URL` names a database) runs it for the workshop. Both hold the same
tables, made and changed by the numbered SQL files in `schema-changes/`, each applied once and recorded
in `schema_changes`. A database from before that record (the old `CREATE TABLE IF NOT EXISTS` schema) is
recognised by its tables and columns, so its rows stay as they are.

Votes come back collapsed onto the counting identity (`device` or `ip`, see 50-serve-the-votes.py).
"""
from __future__ import annotations

import json
import os
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator, Literal, Protocol

HERE = Path(__file__).resolve().parent
CHANGES = HERE / "schema-changes"

CountBy = Literal["device", "ip"]
Row = dict[str, Any]


class Exists(Exception):
    """A submission with that id is already stored."""


class Missing(Exception):
    """No submission (or hotspot) with that id."""


class Store(Protocol):
    kind: str

    def ping(self) -> None: ...
    def list_submissions(self) -> list[Row]: ...
    def get_submission(self, sid: str) -> Row | None: ...
    def author_of(self, sid: str) -> str | None: ...
    def add_submission(self, sub: Row, author: str, now: int) -> Row: ...
    def update_submission(self, sid: str, sub: Row, now: int) -> Row: ...
    def delete_submission(self, sid: str) -> None: ...
    def cast_vote(self, sid: str, device: str, ip: str, direction: int, now: int) -> Row: ...
    def description(self, hotspot_id: str) -> Row | None: ...
    def save_description(self, row: Row) -> Row: ...
    def close_description(self, hotspot_id: str, turn: int, text: str, now: int) -> None: ...


def schema_changes() -> list[tuple[int, str, str]]:
    """(number, name, sql) of every change file, in order."""
    out = []
    for f in sorted(CHANGES.glob("[0-9][0-9]-*.sql")):
        out.append((int(f.name[:2]), f.stem, f.read_text()))
    return out


def statements(sql: str) -> list[str]:
    """A change file's statements (no semicolons inside these files' strings)."""
    body = "\n".join(line for line in sql.splitlines() if not line.lstrip().startswith("--"))
    return [s.strip() for s in body.split(";") if s.strip()]


class SqlStore:
    """The queries both databases share; the subclasses connect and say how parameters are written."""
    kind = "sql"
    placeholder = "?"

    def __init__(self, count_by: CountBy) -> None:
        self.count_by = count_by

    @contextmanager
    def _tx(self) -> Iterator[Any]:  # pragma: no cover - each subclass opens its own
        raise NotImplementedError
        yield

    def _q(self, sql: str) -> str:
        return sql if self.placeholder == "?" else sql.replace("?", self.placeholder)

    def _all(self, cur: Any, sql: str, args: tuple = ()) -> list[Row]:
        cur.execute(self._q(sql), args)
        return [dict(r) for r in cur.fetchall()]

    def _one(self, cur: Any, sql: str, args: tuple = ()) -> Row | None:
        cur.execute(self._q(sql), args)
        r = cur.fetchone()
        return dict(r) if r is not None else None

    # ── schema ─────────────────────────────────────────────────────────
    def _tables(self, cur: Any) -> set[str]:
        raise NotImplementedError

    def _columns(self, cur: Any, table: str) -> set[str]:
        raise NotImplementedError

    def migrate(self) -> list[str]:
        """Apply the changes this database lacks; returns their names."""
        applied: list[str] = []
        with self._tx() as cur:
            had_record = "schema_changes" in self._tables(cur)
            cur.execute("CREATE TABLE IF NOT EXISTS schema_changes (number INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at BIGINT NOT NULL)")
            done = {r["number"] for r in self._all(cur, "SELECT number FROM schema_changes")}
            if not had_record:
                done |= self._recognise(cur)
            for number, name, sql in schema_changes():
                if number in done:
                    continue
                for stmt in statements(sql):
                    cur.execute(stmt)
                cur.execute(self._q("INSERT INTO schema_changes VALUES (?, ?, ?)"), (number, name, int(time.time() * 1000)))
                applied.append(name)
        return applied

    def _recognise(self, cur: Any) -> set[int]:
        """The changes an unrecorded database already has, read from its tables; recorded, not rerun."""
        tables = self._tables(cur)
        have = set()
        if "submissions" in tables and "votes" in tables:
            have.add(10)
            if "note" in self._columns(cur, "submissions"):
                have.add(20)
        if "hotspot_descriptions" in tables:
            have.add(30)
        now = int(time.time() * 1000)
        names = {n: name for n, name, _ in schema_changes()}
        for n in sorted(have):
            cur.execute(self._q("INSERT INTO schema_changes VALUES (?, ?, ?)"), (n, f"{names.get(n, n)} (found in place)", now))
        return have

    # ── submissions and votes ──────────────────────────────────────────
    def ping(self) -> None:
        with self._tx() as cur:
            self._one(cur, "SELECT 1 AS ok")

    def _votes(self, cur: Any, ids: list[str]) -> dict[str, list[Row]]:
        """One query for all votes, collapsed onto the counting identity (latest cast wins per person)."""
        if not ids:
            return {}
        key = "ip_hash" if self.count_by == "ip" else "device_id"
        rows = self._all(cur, f"SELECT submission_id, {key} AS voter, dir, cast_at FROM votes WHERE submission_id IN ({','.join('?' * len(ids))}) ORDER BY cast_at", tuple(ids))
        out: dict[str, dict[str, int]] = {}
        for v in rows:
            out.setdefault(v["submission_id"], {})[v["voter"]] = v["dir"]
        return {sid: [{"voterId": voter, "dir": d} for voter, d in per.items()] for sid, per in out.items()}

    @staticmethod
    def _sub(r: Row, votes: list[Row]) -> Row:
        return {
            "id": r["id"], "kind": r["kind"], "typeId": r["type_id"], "widthM": r["width_m"], "shape": r["shape"],
            "color": r["color"], "coords": json.loads(r["coords"]), "waypoints": json.loads(r["waypoints"]) if r["waypoints"] else None,
            "authorId": r["author_id"], "createdAt": r["created_at"], "votes": votes, "note": r["note"],
            "rotationDeg": r["rotation_deg"], "label": r["label"],
        }

    def _get(self, cur: Any, sid: str) -> Row | None:
        r = self._one(cur, "SELECT * FROM submissions WHERE id = ?", (sid,))
        return self._sub(r, self._votes(cur, [sid]).get(sid, [])) if r else None

    def list_submissions(self) -> list[Row]:
        with self._tx() as cur:
            rows = self._all(cur, "SELECT * FROM submissions ORDER BY created_at")
            votes = self._votes(cur, [r["id"] for r in rows])
            return [self._sub(r, votes.get(r["id"], [])) for r in rows]

    def get_submission(self, sid: str) -> Row | None:
        with self._tx() as cur:
            return self._get(cur, sid)

    def author_of(self, sid: str) -> str | None:
        with self._tx() as cur:
            r = self._one(cur, "SELECT author_id FROM submissions WHERE id = ?", (sid,))
            return r["author_id"] if r else None

    def add_submission(self, sub: Row, author: str, now: int) -> Row:
        with self._tx() as cur:
            if self._one(cur, "SELECT 1 AS ok FROM submissions WHERE id = ?", (sub["id"],)):
                raise Exists(sub["id"])
            cur.execute(self._q(
                "INSERT INTO submissions (id, kind, type_id, width_m, shape, color, coords, waypoints, author_id, created_at, updated_at, note,"
                " rotation_deg, label) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)"),
                (sub["id"], sub["kind"], sub["typeId"], sub["widthM"], sub.get("shape"), sub["color"], json.dumps(sub["coords"]),
                 json.dumps(sub["waypoints"]) if sub.get("waypoints") else None, author, sub.get("createdAt") or now, now, sub.get("note"),
                 sub.get("rotationDeg"), sub.get("label")))
            got = self._get(cur, sub["id"])
            assert got is not None
            return got

    def update_submission(self, sid: str, sub: Row, now: int) -> Row:
        with self._tx() as cur:
            cur.execute(self._q("UPDATE submissions SET kind=?, type_id=?, width_m=?, shape=?, color=?, coords=?, waypoints=?, updated_at=?, note=?,"
                                " rotation_deg=?, label=? WHERE id=?"),
                        (sub["kind"], sub["typeId"], sub["widthM"], sub.get("shape"), sub["color"], json.dumps(sub["coords"]),
                         json.dumps(sub["waypoints"]) if sub.get("waypoints") else None, now, sub.get("note"), sub.get("rotationDeg"), sub.get("label"), sid))
            got = self._get(cur, sid)
            if got is None:
                raise Missing(sid)
            return got

    def delete_submission(self, sid: str) -> None:
        with self._tx() as cur:
            cur.execute(self._q("DELETE FROM votes WHERE submission_id = ?"), (sid,))
            cur.execute(self._q("DELETE FROM submissions WHERE id = ?"), (sid,))

    def cast_vote(self, sid: str, device: str, ip: str, direction: int, now: int) -> Row:
        with self._tx() as cur:
            if not self._one(cur, "SELECT 1 AS ok FROM submissions WHERE id = ?", (sid,)):
                raise Missing(sid)
            cur.execute(self._q("DELETE FROM votes WHERE submission_id = ? AND device_id = ?"), (sid, device))
            if direction != 0:
                cur.execute(self._q("INSERT INTO votes VALUES (?,?,?,?,?)"), (sid, device, ip, direction, now))
            got = self._get(cur, sid)
            assert got is not None
            return got

    # ── hotspot descriptions (step 60) ─────────────────────────────────
    def description(self, hotspot_id: str) -> Row | None:
        with self._tx() as cur:
            return self._one(cur, "SELECT * FROM hotspot_descriptions WHERE hotspot_id = ?", (hotspot_id,))

    def save_description(self, row: Row) -> Row:
        """Open (or re-open) a turn: the row's link, prompt and name replace the old ones; the description stays."""
        with self._tx() as cur:
            cur.execute(self._q(
                "INSERT INTO hotspot_descriptions (hotspot_id, turn, room_url, prompt, name, description, opened_at, closed_at)"
                " VALUES (?,?,?,?,?,?,?,NULL) ON CONFLICT(hotspot_id) DO UPDATE SET"
                " turn=excluded.turn, room_url=excluded.room_url, prompt=excluded.prompt, name=excluded.name, opened_at=excluded.opened_at, closed_at=NULL"),
                (row["hotspot_id"], row["turn"], row["room_url"], row["prompt"], row["name"], row.get("description"), row["opened_at"]))
            got = self._one(cur, "SELECT * FROM hotspot_descriptions WHERE hotspot_id = ?", (row["hotspot_id"],))
            assert got is not None
            return got

    def close_description(self, hotspot_id: str, turn: int, text: str, now: int) -> None:
        with self._tx() as cur:
            cur.execute(self._q("UPDATE hotspot_descriptions SET description = ?, closed_at = ? WHERE hotspot_id = ? AND turn = ?"), (text, now, hotspot_id, turn))


class SqliteStore(SqlStore):
    kind = "sqlite"

    def __init__(self, path: Path, count_by: CountBy = "device") -> None:
        super().__init__(count_by)
        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True)
        self.migrate()

    @contextmanager
    def _tx(self) -> Iterator[sqlite3.Cursor]:
        con = sqlite3.connect(self.path)
        con.row_factory = sqlite3.Row
        con.execute("PRAGMA foreign_keys = ON")
        try:
            yield con.cursor()
            con.commit()
        finally:
            con.close()

    def _tables(self, cur: Any) -> set[str]:
        return {r["name"] for r in self._all(cur, "SELECT name FROM sqlite_master WHERE type = 'table'")}

    def _columns(self, cur: Any, table: str) -> set[str]:
        return {r["name"] for r in self._all(cur, f"PRAGMA table_info({table})")}


class PostgresStore(SqlStore):
    kind = "postgres"
    placeholder = "%s"

    def __init__(self, dsn: str, count_by: CountBy = "device", max_connections: int = 8) -> None:
        super().__init__(count_by)
        from psycopg.rows import dict_row
        from psycopg_pool import ConnectionPool
        self.pool = ConnectionPool(dsn, min_size=1, max_size=max_connections, kwargs={"row_factory": dict_row}, open=True)
        self.migrate()

    @contextmanager
    def _tx(self) -> Iterator[Any]:
        with self.pool.connection() as con, con.transaction(), con.cursor() as cur:
            yield cur

    def _tables(self, cur: Any) -> set[str]:
        return {r["table_name"] for r in self._all(cur, "SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()")}

    def _columns(self, cur: Any, table: str) -> set[str]:
        return {r["column_name"] for r in self._all(cur, "SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ?", (table,))}

    def close(self) -> None:
        self.pool.close()


def open_store(count_by: CountBy = "device") -> Store:
    """Postgres when EXIT12N_DATABASE_URL is set, else SQLite at EXIT12N_DB_PATH (default: votes.sqlite here)."""
    dsn = os.environ.get("EXIT12N_DATABASE_URL")
    if dsn:
        return PostgresStore(dsn, count_by)
    return SqliteStore(Path(os.environ.get("EXIT12N_DB_PATH", HERE / "votes.sqlite")), count_by)
