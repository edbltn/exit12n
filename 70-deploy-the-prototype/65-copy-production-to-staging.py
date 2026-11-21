"""Copy production's proposals, votes and names into staging, so staging's map shows the real data.

Production is only read: its connection is opened read-only (`default_transaction_read_only=on`), the script checks
that before its first query, and everything is read in one snapshot. Staging is the only thing written. Running it again
copies nothing twice: rows keep production's ids and are upserted. `copy(..., dry_run=True)` does every write inside
staging's transaction and rolls it back, so a dry run's counts are what the real run will write.

Production (schema before change 99) keeps no users, placements or phases, so staging gets what change 99 itself derives
for such rows when production is migrated: a user per identity, a placement per proposal that is not a removal (its
author's first is phase 1), each user's lifetime count, each proposal's phase, and each vote's phase from its time.
Production's identities are hashes under production's salt, which no staging browser can produce, so on staging they are
people who only ever did what production says.

What is left alone on staging: every row that is not production's (a tester's own proposals; a tester's votes, takes and
joint votes, also on copied proposals), and a proposal production has since deleted (reported, not removed).

Run by 65-copy-production-to-staging.sh as a Cloud Run job (the database has a private address only), with
PRODUCTION_DATABASE_URL, EXIT12N_DATABASE_URL (staging's) and COPY_MODE=dry|write in its environment.
"""
from __future__ import annotations

import json
import os
import sys
from typing import Any

# Proposals that are a vote to remove what is there: change 99 counts them as no placement.
REMOVALS = ("remove-tree", "remove-court", "remove-playground", "remove-plaza", "remove-path", "remove-road", "remove-building")
DERIVED = {"phase"}  # staging's own columns, worked out here rather than copied
TABLES = ("submissions", "votes", "people", "users", "placements", "joints", "joint_votes")


def rows(cur: Any, sql: str, args: tuple = ()) -> list[dict]:
    cur.execute(sql, args)
    names = [d[0] for d in cur.description]
    return [dict(zip(names, r)) if not isinstance(r, dict) else dict(r) for r in cur.fetchall()]


def tables(cur: Any) -> set[str]:
    return {r["table_name"] for r in rows(cur, "SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()")}


def columns(cur: Any, table: str) -> list[str]:
    return [r["column_name"] for r in rows(cur, "SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = %s ORDER BY ordinal_position", (table,))]


def counts(cur: Any) -> dict[str, int]:
    have = tables(cur)
    return {t: rows(cur, f"SELECT COUNT(*) AS n FROM {t}")[0]["n"] for t in TABLES if t in have}


def read_production(con: Any) -> dict:
    """Everything the copy needs, in one read-only snapshot. Refuses a connection that could write."""
    with con.cursor() as cur:
        cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
        if rows(cur, "SHOW default_transaction_read_only")[0]["default_transaction_read_only"] != "on":
            raise RuntimeError("production's connection is not read-only: nothing read, nothing written")
        have = tables(cur)
        out = {
            "counts": counts(cur),
            "submissions": rows(cur, "SELECT * FROM submissions ORDER BY created_at, id"),
            "votes": rows(cur, "SELECT * FROM votes ORDER BY submission_id, device_id"),
            "people": rows(cur, "SELECT * FROM people ORDER BY device_id") if "people" in have else [],
            "joint_votes": rows(cur, "SELECT COUNT(*) AS n FROM joint_votes")[0]["n"] if "joint_votes" in have else 0,
        }
    con.rollback()
    return out


def derive(data: dict) -> dict:
    """What change 99 works out for rows from before it: placements, lifetime counts, and each proposal's and vote's phase."""
    placements: list[dict] = []
    by_author: dict[str, list[dict]] = {}
    for s in sorted(data["submissions"], key=lambda r: (r["created_at"], r["id"])):
        if s["type_id"] in REMOVALS:
            continue
        mine = by_author.setdefault(s["author_id"], [])
        mine.append({"user_id": s["author_id"], "submission_id": s["id"], "phase": len(mine) + 1, "how": "placed", "at": s["created_at"]})
    for mine in by_author.values():
        placements.extend(mine)
    placed = {p["submission_id"]: p["phase"] for p in placements}
    before = lambda user, at, but=None: sum(1 for p in by_author.get(user, []) if p["at"] < at and p["submission_id"] != but)  # noqa: E731
    sub_phase = {s["id"]: placed.get(s["id"], 1 + before(s["author_id"], s["created_at"])) for s in data["submissions"]}
    # the + that came with a placement is of that placement's phase: a proposal's created_at is the browser's clock and
    # its author's + the server's, a moment later (the row's updated_at until an edit), so that placement is not counted
    # as made before it; a + given again later is. The same rule as change 99's backfill.
    updated = {s["id"]: s["updated_at"] for s in data["submissions"]}
    came_with = lambda v: v["submission_id"] if v["cast_at"] <= updated[v["submission_id"]] else None  # noqa: E731
    vote_phase = {(v["submission_id"], v["device_id"]): (None if v["cast_at"] is None or v["cast_at"] <= 0 else 1 + before(v["device_id"], v["cast_at"], came_with(v))) for v in data["votes"]}
    first: dict[str, int] = {}
    for user, at in [(s["author_id"], s["created_at"]) for s in data["submissions"]] + [(v["device_id"], v["cast_at"]) for v in data["votes"]] + [(p["device_id"], p["updated_at"]) for p in data["people"]]:
        first[user] = min(first.get(user, at), at)
    return {"placements": placements, "submission_phase": sub_phase, "vote_phase": vote_phase,
            "users": {u: {"created_at": at, "placements": len(by_author.get(u, []))} for u, at in first.items()}}


def copy(production: Any, staging: Any, dry_run: bool) -> dict:
    """Read production (read-only), write staging in one transaction (rolled back on a dry run). Answers the counts."""
    data = read_production(production)
    made = derive(data)
    ids = [s["id"] for s in data["submissions"]]
    people_ids = list(made["users"])
    with staging.cursor() as cur:
        before = counts(cur)
        was = {r["id"] for r in rows(cur, "SELECT id FROM submissions WHERE id = ANY(%s)", (ids,))}
        accounts = {r["id"] for r in rows(cur, "SELECT id FROM users WHERE id = ANY(%s) AND kind <> 'anon'", (people_ids,))}
        if accounts:
            raise RuntimeError(f"{len(accounts)} of production's identities are accounts on staging: not touching them")
        # the people, each with the lifetime count production's proposals give them
        for user, u in made["users"].items():
            cur.execute("INSERT INTO users (id, kind, placements, created_at) VALUES (%s, 'anon', %s, %s) ON CONFLICT (id) DO UPDATE SET placements = EXCLUDED.placements", (user, u["placements"], u["created_at"]))
        # the proposals, as production holds them (every column both databases have), then their phase
        shared = [c for c in columns(cur, "submissions") if c in data["submissions"][0] and c not in DERIVED] if data["submissions"] else []
        for s in data["submissions"]:
            cur.execute(f"INSERT INTO submissions ({','.join(shared)}, phase) VALUES ({','.join(['%s'] * len(shared))}, %s) "
                        f"ON CONFLICT (id) DO UPDATE SET {','.join(f'{c} = EXCLUDED.{c}' for c in shared if c != 'id')}",
                        tuple(s[c] for c in shared) + (made["submission_phase"][s["id"]],))
        # production's people's votes on them: replaced by what production says now; anyone else's on staging stay
        cur.execute("DELETE FROM votes WHERE submission_id = ANY(%s) AND device_id = ANY(%s)", (ids, people_ids))
        for v in data["votes"]:
            cur.execute("INSERT INTO votes (submission_id, device_id, ip_hash, dir, cast_at, phase) VALUES (%s, %s, %s, %s, %s, %s)",
                        (v["submission_id"], v["device_id"], v["ip_hash"], v["dir"], v["cast_at"], made["vote_phase"][(v["submission_id"], v["device_id"])]))
        cur.execute("DELETE FROM placements WHERE user_id = ANY(%s)", (people_ids,))
        for p in made["placements"]:
            cur.execute("INSERT INTO placements (user_id, submission_id, phase, how, at) VALUES (%s, %s, %s, %s, %s)", (p["user_id"], p["submission_id"], p["phase"], p["how"], p["at"]))
        # a proposal's phase is the lowest of its placements (a staging tester's take may have lowered it), else as derived
        cur.execute("UPDATE submissions SET phase = COALESCE((SELECT MIN(phase) FROM placements WHERE placements.submission_id = submissions.id), phase) WHERE id = ANY(%s)", (ids,))
        for p in data["people"]:
            cur.execute("INSERT INTO people (device_id, counting_id, name, subject, updated_at) VALUES (%s, %s, %s, NULL, %s) "
                        "ON CONFLICT (device_id) DO UPDATE SET name = EXCLUDED.name, counting_id = EXCLUDED.counting_id, updated_at = EXCLUDED.updated_at",
                        (p["device_id"], p["counting_id"], p["name"], p["updated_at"]))
        after = counts(cur)
        there = rows(cur, "SELECT (SELECT COUNT(*) FROM submissions WHERE id = ANY(%s)) AS submissions, (SELECT COUNT(*) FROM votes WHERE submission_id = ANY(%s) AND device_id = ANY(%s)) AS votes", (ids, ids, people_ids))[0]
        gone = [r["id"] for r in rows(cur, "SELECT id FROM submissions WHERE author_id = ANY(%s) AND NOT (id = ANY(%s))", (people_ids, ids))]
    if dry_run:
        staging.rollback()
    else:
        staging.commit()
    return {
        "mode": "dry run, rolled back" if dry_run else "written",
        "production": {"submissions": len(data["submissions"]), "votes": len(data["votes"]), "people": len(data["people"]), "joint_votes": data["joint_votes"], "tables": data["counts"]},
        "copied": {"submissions": there["submissions"], "new": len(set(ids) - was), "updated": len(was), "votes": there["votes"],
                   "placements": len(made["placements"]), "users": len(made["users"]), "people": len(data["people"])},
        "staging_before": before, "staging_after": after,
        "on_staging_but_deleted_on_production": gone,
    }


def main() -> int:
    import psycopg
    from psycopg.rows import dict_row
    mode = os.environ.get("COPY_MODE", "dry")
    if mode not in ("dry", "write"):
        print("COPY_MODE is dry or write", file=sys.stderr)
        return 2
    with psycopg.connect(os.environ["PRODUCTION_DATABASE_URL"], options="-c default_transaction_read_only=on", row_factory=dict_row) as production:
        production.read_only = True
        with psycopg.connect(os.environ["EXIT12N_DATABASE_URL"], row_factory=dict_row) as staging:
            where = rows(staging.cursor(), "SELECT current_database() AS db")[0]["db"]
            if "staging" not in where:
                print(f"the database to write is {where}, not staging's: stopping", file=sys.stderr)
                return 2
            print("COPY " + json.dumps(copy(production, staging, dry_run=mode != "write"), separators=(",", ":")))
    return 0


if __name__ == "__main__":
    sys.exit(main())
