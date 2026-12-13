"""Keep the votes: the storage behind the votes API, as one interface with two implementations.

SQLite (the default; `EXIT12N_DB_PATH`, `votes.sqlite` beside this file) runs the app locally; Postgres
(psycopg 3, when `EXIT12N_DATABASE_URL` names a database) runs it for the workshop. Both hold the same
tables, made and changed by the numbered SQL files in `schema-changes/`, each applied once and recorded
in `schema_changes`. A database from before that record (the old `CREATE TABLE IF NOT EXISTS` schema) is
recognised by its tables and columns, so its rows stay as they are.

Votes come back collapsed onto the counting identity (`device` or `ip`, see 50-serve-the-votes.py).

A drawing is saved with its author's + in the same write. Other people's votes lock its content until they
withdraw them; an unchanged retry still succeeds. A change to a locked drawing, or someone else's, becomes a
new drawing (a fork) that names the one it came from (`forkedFrom`). Deletion stays the author's.
Writes to a drawing hold its row (SQLite: BEGIN IMMEDIATE, the database's write lock; Postgres: SELECT ... FOR UPDATE, which `cast_vote` takes too), so a vote and
an edit never interleave; the same held row says who may change it (`NotYours` for anyone but its author), so an
edit or a delete that waited behind a delete-and-recreate is refused, not written over the new owner. A create is one
conflict-aware insert (`ON CONFLICT DO NOTHING`), so two creates of one id racing through a Postgres pool end as one
row and one `Exists`. A list or a get reads the drawings and their votes from one snapshot (SQLite: a deferred
transaction; Postgres: REPEATABLE READ), so a change committed between the two reads is wholly seen or wholly not.
Migrations run under the database's write lock (SQLite) or a transaction-scoped advisory lock (Postgres), so two
instances starting at once apply a change once.
"""
from __future__ import annotations

import json
import os
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator, Literal, Protocol

from count_the_turns import Turns, Conflict, DifferentType
from join_the_proposals import Joints, BadJoint
from remove_as_admin import Removals

HERE = Path(__file__).resolve().parent
CHANGES = HERE / "schema-changes"

CountBy = Literal["device", "ip"]
Row = dict[str, Any]
GLOBAL_SUBMISSIONS = 5000
AUTHOR_SUBMISSIONS = 250
GLOBAL_STORAGE_BYTES = 8 * 1024 * 1024
AUTHOR_STORAGE_BYTES = 512 * 1024
# JSON is stored as ASCII (json.dumps's default); include bounded metadata and row overhead too.
STORAGE_COST = "512 + LENGTH(coords) + COALESCE(LENGTH(waypoints),0) + COALESCE(LENGTH(existing),0) + COALESCE(LENGTH(moved_from),0) + COALESCE(LENGTH(note),0) + COALESCE(LENGTH(label),0)"


class StorageQuota(Exception):
    """A drawing would exceed its author's or the site's stored feed budget."""


class Exists(Exception):
    """A submission with that id is already stored."""


class Missing(Exception):
    """No submission with that id."""


class Voted(Exception):
    """Other people have voted: save content changes as a new proposal."""


class NotYours(Exception):
    """The submission is someone else's: only its author changes or deletes it."""


class Store(Protocol):
    kind: str

    def set_placement_active(self, sid: str, user: str, ip: str, active: bool, now: int) -> Row: ...
    def user_state(self, user: str, now: int = 0) -> Row: ...
    def list_joints(self) -> list[Row]: ...
    def save_joint(self, ids: list[str], now: int) -> Row: ...
    def link_proposal(self, mine: str, target: str, user: str, now: int) -> Row: ...
    def vote_joint(self, jid: str, ids: list[str], user: str, direction: int, now: int) -> Row: ...
    def take_instead(self, mine: str, target: str, user: str, ip: str, now: int) -> Row: ...
    def undo_instead(self, mine: str, target: str, user: str, ip: str, now: int) -> Row: ...
    def ping(self) -> None: ...
    def list_submissions(self) -> list[Row]: ...
    def get_submission(self, sid: str) -> Row | None: ...
    def author_of(self, sid: str) -> str | None: ...
    def others_voted(self, sid: str, author_device: str) -> bool: ...
    def add_submission(self, sub: Row, author: str, ip: str, now: int) -> Row: ...
    def update_submission(self, sid: str, sub: Row, now: int, actor: str) -> Row: ...
    def delete_submission(self, sid: str, actor: str) -> bool: ...
    def cast_vote(self, sid: str, device: str, ip: str, direction: int, now: int) -> Row: ...


def schema_changes() -> list[tuple[int, str, str]]:
    """(number, name, sql) of every change file, in order."""
    out = []
    for f in CHANGES.glob("[0-9]*-*.sql"):
        number = f.name.split("-", 1)[0]
        if number.isdigit():  # 10 to 99, then 100 and on: by number, since "100-" sorts before "99-" as a name
            out.append((int(number), f.stem, f.read_text()))
    return sorted(out)


def statements(sql: str) -> list[str]:
    """A change file's statements (no semicolons inside these files' strings)."""
    body = "\n".join(line for line in sql.splitlines() if not line.lstrip().startswith("--"))
    return [s.strip() for s in body.split(";") if s.strip()]


class SqlStore(Turns, Joints, Removals):
    """The queries both databases share; the subclasses connect and say how parameters are written, and how
    a write transaction holds a submission still while it checks and changes it."""
    kind = "sql"
    placeholder = "?"
    row_lock = ""

    def __init__(self, count_by: CountBy) -> None:
        self.count_by = count_by

    @contextmanager
    def _tx(self, write: bool = False, snapshot: bool = False) -> Iterator[Any]:  # pragma: no cover - each subclass opens its own
        """A transaction: `write` takes the write lock before the first read; `snapshot` makes every read in it see one state."""
        raise NotImplementedError
        yield

    def _lock_schema(self, cur: Any) -> None:
        """Hold the schema still while the ledger is read and changed (SQLite's write lock already does)."""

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
        with self._tx(write=True) as cur:
            self._lock_schema(cur)
            had_record = "schema_changes" in self._tables(cur)
            cur.execute("CREATE TABLE IF NOT EXISTS schema_changes (number INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at BIGINT NOT NULL)")
            done = {r["number"] for r in self._all(cur, "SELECT number FROM schema_changes")}
            if not had_record:
                done |= self._recognise(cur)
            original_order = None
            if 101 not in done:
                from backfill_the_turns import capture_turn_order
                original_order = capture_turn_order(self, cur)
            for number, name, sql in schema_changes():
                if number in done:
                    continue
                for stmt in statements(sql):
                    cur.execute(stmt)
                if number == 101:
                    from backfill_the_turns import backfill_turns
                    backfill_turns(self, cur, original_order=original_order)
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

    def _votes(self, cur: Any, sid: str | None = None) -> tuple[dict[str, list[Row]], dict[str, set[str]]]:
        """One query for all votes, collapsed onto the counting identity (latest cast wins per person); and
        each submission's voting devices (who may still change it depends on them, whatever counts)."""
        key = "ip_hash" if self.count_by == "ip" else "device_id"
        rows = self._all(cur, f"SELECT v.submission_id, v.device_id, v.{key} AS voter, v.dir, v.cast_at, v.phase FROM votes v JOIN submissions s ON s.id=v.submission_id"
                         + (" WHERE s.id=?" if sid is not None else "") + " ORDER BY v.cast_at", (sid,) if sid is not None else ())
        out: dict[str, dict[str, Row]] = {}
        devices: dict[str, set[str]] = {}
        for v in rows:
            out.setdefault(v["submission_id"], {})[v["voter"]] = {"voterId": v["voter"], "dir": v["dir"], "phase": v["phase"]}
            devices.setdefault(v["submission_id"], set()).add(v["device_id"])
        # The city's own + on its proposals (schema change 102): kept apart from people's votes, so it is merged in
        # here, ahead of them, and never reaches `devices` (it is nobody who could have voted, so othersVoted ignores it).
        seeds = self._all(cur, "SELECT v.submission_id, v.voter_id, v.source FROM system_seeds v JOIN submissions s ON s.id=v.submission_id" + (" WHERE s.id=?" if sid is not None else ""), (sid,) if sid is not None else ())
        merged = {sid: list(per.values()) for sid, per in out.items()}
        for seed in seeds:
            merged[seed["submission_id"]] = [{"voterId": seed["voter_id"], "dir": 1, "phase": 0, "systemSeed": {"source": seed["source"]}}] + merged.get(seed["submission_id"], [])
        return merged, devices

    @staticmethod
    def _sub(r: Row, votes: list[Row], devices: set[str]) -> Row:
        return {
            "id": r["id"], "kind": r["kind"], "typeId": r["type_id"], "widthM": r["width_m"], "shape": r["shape"],
            "color": r["color"], "coords": json.loads(r["coords"]), "waypoints": json.loads(r["waypoints"]) if r["waypoints"] else None,
            "authorId": r["author_id"], "createdAt": r["created_at"], "phase": r.get("phase"), "votes": votes, "conditionalVotes": r.get("conditional_votes", 0), "note": r["note"],
            "rotationDeg": r["rotation_deg"], "label": r["label"], "lengthM": r.get("length_m"),
            "othersVoted": bool(devices - {r["author_id"]}), "forkedFrom": r.get("forked_from"),
            # a change to what's there (schema change 90): the thing it is about, and for a move where it stands today
            "existing": json.loads(r["existing"]) if r.get("existing") else None,
            "from": json.loads(r["moved_from"]) if r.get("moved_from") else None,
        }

    def _get(self, cur: Any, sid: str) -> Row | None:
        r = self._one(cur, "SELECT submissions.*, (SELECT COUNT(DISTINCT user_id) FROM joint_votes WHERE submission_id=submissions.id) AS conditional_votes FROM submissions WHERE id = ?", (sid,))
        if not r:
            return None
        votes, devices = self._votes(cur, sid)
        return self._sub(r, votes.get(sid, []), devices.get(sid, set()))

    def list_submissions(self) -> list[Row]:
        with self._tx(snapshot=True) as cur:
            rows = self._all(cur, "SELECT * FROM submissions ORDER BY created_at")
            # One grouped scan for the whole feed, within the same snapshot as drawings and direct votes.
            linked = {r["submission_id"]: r["n"] for r in self._all(cur, "SELECT submission_id,COUNT(DISTINCT user_id) AS n FROM joint_votes GROUP BY submission_id")}
            for row in rows:
                row["conditional_votes"] = linked.get(row["id"], 0)
            votes, devices = self._votes(cur)
            return [self._sub(r, votes.get(r["id"], []), devices.get(r["id"], set())) for r in rows]

    def get_submission(self, sid: str) -> Row | None:
        with self._tx(snapshot=True) as cur:
            return self._get(cur, sid)

    def author_of(self, sid: str) -> str | None:
        with self._tx() as cur:
            r = self._one(cur, "SELECT author_id FROM submissions WHERE id = ?", (sid,))
            return r["author_id"] if r else None

    def _voters(self, cur: Any, sid: str) -> set[str]:
        """The devices that have voted on a submission, either way."""
        return {r["device_id"] for r in self._all(cur, "SELECT device_id FROM votes WHERE submission_id = ?", (sid,))}

    def others_voted(self, sid: str, author_device: str) -> bool:
        """Whether anyone besides the author has voted on it (the content stays locked until those votes are withdrawn)."""
        with self._tx() as cur:
            return bool(self._voters(cur, sid) - {author_device})

    def _hold(self, cur: Any, sid: str) -> Row | None:
        """Inside a write transaction: lock the submission's row (a vote waits for the write). None when there is none."""
        return self._one(cur, f"SELECT author_id FROM submissions WHERE id = ?{self.row_lock}", (sid,))

    @staticmethod
    def _json_or_none(value: Any) -> str | None:
        return json.dumps(value) if value else None

    def _check_storage_quota(self, cur: Any, author: str) -> None:
        """Called after insertion/update, under the shared writer lock; failure rolls back every row and turn.
        SQL sums the stored text without materializing or parsing any geometry in the API process."""
        for where, args, row_cap, byte_cap in (("", (), GLOBAL_SUBMISSIONS, GLOBAL_STORAGE_BYTES),
                                               (" WHERE author_id=?", (author,), AUTHOR_SUBMISSIONS, AUTHOR_STORAGE_BYTES)):
            usage = self._one(cur, f"SELECT COUNT(*) AS n, COALESCE(SUM({STORAGE_COST}),0) AS bytes FROM submissions" + where, args)
            if usage["n"] > row_cap or usage["bytes"] > byte_cap:
                raise StorageQuota("drawing storage limit reached; remove a drawing before adding more")

    def add_submission(self, sub: Row, author: str, ip: str, now: int) -> Row:
        """Save a new drawing with its author's + (one write: it never stands without it). The insert itself says
        whether the id was free (`ON CONFLICT DO NOTHING`, then the row count): two creates of one id that both passed
        a check would otherwise end as one row and one uncaught violation."""
        with self._tx(write=True) as cur:
            self._lock_schema(cur)  # serialize quota-increasing writes across API instances
            phase = self._phase(cur, author, now)
            cur.execute(self._q(
                "INSERT INTO submissions (id, kind, type_id, width_m, shape, color, coords, waypoints, author_id, created_at, updated_at, note,"
                " rotation_deg, label, forked_from, existing, moved_from, length_m, phase) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT (id) DO NOTHING"),
                (sub["id"], sub["kind"], sub["typeId"], sub["widthM"], sub.get("shape"), sub["color"], json.dumps(sub["coords"]),
                 self._json_or_none(sub.get("waypoints")), author, now, now, sub.get("note"),
                 sub.get("rotationDeg"), sub.get("label"), sub.get("forkedFrom"), self._json_or_none(sub.get("existing")), self._json_or_none(sub.get("from")), sub.get("lengthM"), phase))
            if cur.rowcount != 1:
                raise Exists(sub["id"])
            self._check_storage_quota(cur, author)
            if sub["typeId"] not in {"remove-tree", "remove-court", "remove-playground", "remove-plaza", "remove-path", "remove-road", "remove-building"}:
                cur.execute(self._q("INSERT INTO placements (user_id,submission_id,phase,how,at) VALUES (?,?,?,'placed',?)"), (author, sub["id"], phase, now))
                cur.execute(self._q("UPDATE users SET placements=placements+1 WHERE id=?"), (author,))
            self._direct_vote(cur, sub["id"], author, ip, 1, phase, now)
            got = self._get(cur, sub["id"])
            assert got is not None
            return got

    def _hold_own(self, cur: Any, sid: str, actor: str) -> Row | None:
        """Inside a write transaction: the submission's row, held, when it is the actor's; None when there is none;
        NotYours when it is someone else's. The row held is the row compared, so a check never goes stale."""
        held = self._hold(cur, sid)
        if held is not None and held["author_id"] != actor:
            raise NotYours(sid)
        return held

    def update_submission(self, sid: str, sub: Row, now: int, actor: str) -> Row:
        with self._tx(write=True) as cur:
            self._lock_schema(cur)
            if self._hold_own(cur, sid, actor) is None:
                raise Missing(sid)
            saved = self._get(cur, sid)
            fields = ("kind", "typeId", "widthM", "shape", "color", "coords", "waypoints", "note",
                      "rotationDeg", "label", "existing", "from", "lengthM")
            plain = lambda v: json.loads(json.dumps(v))  # noqa: E731 - tuples and lists describe the same drawing
            if all(plain(saved.get(k)) == plain(sub.get(k)) for k in fields):
                return saved  # a retry changes nothing, including when someone voted after the first PUT
            if self._voters(cur, sid) - {actor}:
                raise Voted(sid)
            cur.execute(self._q("UPDATE submissions SET kind=?, type_id=?, width_m=?, shape=?, color=?, coords=?, waypoints=?, updated_at=?, note=?,"
                                " rotation_deg=?, label=?, existing=?, moved_from=?, length_m=? WHERE id=?"),
                        (sub["kind"], sub["typeId"], sub["widthM"], sub.get("shape"), sub["color"], json.dumps(sub["coords"]),
                         self._json_or_none(sub.get("waypoints")), now, sub.get("note"), sub.get("rotationDeg"), sub.get("label"),
                         self._json_or_none(sub.get("existing")), self._json_or_none(sub.get("from")), sub.get("lengthM"), sid))
            self._check_storage_quota(cur, actor)
            got = self._get(cur, sid)
            if got is None:
                raise Missing(sid)
            return got

    def delete_submission(self, sid: str, actor: str) -> bool:
        """Delete the actor's drawing with its votes; False when there is no such drawing."""
        with self._tx(write=True) as cur:
            if self._hold_own(cur, sid, actor) is None:
                return False
            cur.execute(self._q("DELETE FROM votes WHERE submission_id = ?"), (sid,))
            cur.execute(self._q("DELETE FROM placements WHERE submission_id = ?"), (sid,))
            cur.execute(self._q("DELETE FROM joint_votes WHERE submission_id = ?"), (sid,))
            cur.execute(self._q("DELETE FROM submissions WHERE id = ?"), (sid,))
            return True

    def cast_vote(self, sid: str, device: str, ip: str, direction: int, now: int) -> Row:
        with self._tx(write=True) as cur:
            phase = self._phase(cur, device, now)
            # the same row lock an edit holds: a vote waits for an edit under way, and an edit after it sees it
            if not self._one(cur, f"SELECT 1 AS ok FROM submissions WHERE id = ?{self.row_lock}", (sid,)):
                raise Missing(sid)
            self._direct_vote(cur, sid, device, ip, direction, phase, now)
            got = self._get(cur, sid)
            assert got is not None
            return got


class SqliteStore(SqlStore):
    kind = "sqlite"

    def __init__(self, path: Path, count_by: CountBy = "device") -> None:
        super().__init__(count_by)
        self.path = path
        path.parent.mkdir(parents=True, exist_ok=True)
        self.migrate()

    @contextmanager
    def _tx(self, write: bool = False, snapshot: bool = False) -> Iterator[sqlite3.Cursor]:
        con = sqlite3.connect(self.path, timeout=15)
        con.row_factory = sqlite3.Row
        con.execute("PRAGMA foreign_keys = ON")
        try:
            # a write takes the write lock before its first read, so a check and its write are one step; any other
            # transaction holds its read lock from its first SELECT to its end, so two reads see one state
            con.execute("BEGIN IMMEDIATE" if write else "BEGIN")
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
    row_lock = " FOR UPDATE"

    def __init__(self, dsn: str, count_by: CountBy = "device", max_connections: int = 8) -> None:
        super().__init__(count_by)
        from psycopg.rows import dict_row
        from psycopg_pool import ConnectionPool
        # `check`: a connection is asked whether it still answers as it is handed out, and one that does not is thrown
        # away for a new one. The database's side of an idle connection goes away during a quiet spell (the instance
        # is kept, its processor is not), and the first call after it was a 500 ("server closed the connection
        # unexpectedly"): every 500 the production API answered from 11/8 to 11/20.
        self.pool = ConnectionPool(dsn, min_size=1, max_size=max_connections, kwargs={"row_factory": dict_row}, open=True,
                                   check=ConnectionPool.check_connection)
        try:
            self.migrate()
        except BaseException:
            self.pool.close()  # a store that could not start leaves no connections behind
            raise

    @contextmanager
    def _tx(self, write: bool = False, snapshot: bool = False) -> Iterator[Any]:
        with self.pool.connection() as con, con.transaction(), con.cursor() as cur:
            if snapshot and not write:
                cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")  # every read in it sees one state
            yield cur

    SCHEMA_LOCK = 0x4531_2E00  # one advisory-lock key for the schema ledger, the same in every instance

    def _lock_schema(self, cur: Any) -> None:
        cur.execute("SELECT pg_advisory_xact_lock(%s)", (self.SCHEMA_LOCK,))  # released with the transaction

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
