"""Admin mode: remove any proposal, and put it back whole.

Who is an admin is the server's to say (47-sign-in-with-city-edit.py: a signed-in account whose verified Google
address is in EXIT12N_ADMIN_EMAILS); these routes ask on every call, so a page that shows a trash button to someone
else gets a 403. A removal takes the proposal with its votes, placements and joint votes, as an owner's delete does,
and first keeps a copy of exactly those rows; restore puts the same rows back (each vote with its phase and time), so
an undo leaves nothing changed. Nobody's phase moves either way: the lifetime counter is not in these rows.
"""
from __future__ import annotations

import json
import re
from typing import Any

from fastapi import APIRouter, Header, HTTPException, Request

TAKEN = ("votes", "placements", "joint_votes")  # what goes with a proposal, in the order it comes back after it
COLUMN = re.compile(r"^[a-z_][a-z0-9_]*$")


class NoCopy(Exception):
    """Nothing was removed under this id (or it is back already)."""


class StillThere(Exception):
    """A proposal with this id exists."""


class Removals:
    def admin_remove(self, sid: str, actor: str, now: int) -> bool:
        """Remove a proposal whoever made it, keeping a copy; False when there is none."""
        with self._tx(write=True) as cur:
            row = self._one(cur, "SELECT * FROM submissions WHERE id = ?" + self.row_lock, (sid,))
            if row is None:
                return False
            copy: dict[str, Any] = {"submission": row}
            for table in TAKEN:
                copy[table] = self._all(cur, f"SELECT * FROM {table} WHERE submission_id = ?", (sid,))
            cur.execute(self._q("INSERT INTO admin_removals (submission_id,snapshot,removed_by,removed_at,restored_at) VALUES (?,?,?,?,NULL) "
                                "ON CONFLICT(submission_id) DO UPDATE SET snapshot=excluded.snapshot,removed_by=excluded.removed_by,removed_at=excluded.removed_at,restored_at=NULL"),
                        (sid, json.dumps(copy, separators=(",", ":")), actor, now))
            for table in TAKEN:
                cur.execute(self._q(f"DELETE FROM {table} WHERE submission_id = ?"), (sid,))
            cur.execute(self._q("DELETE FROM submissions WHERE id = ?"), (sid,))
            return True

    def _put_back(self, cur: Any, table: str, row: dict) -> None:
        columns = [c for c in row if COLUMN.match(c)]
        assert len(columns) == len(row), "a copy holds only this database's own columns"
        cur.execute(self._q(f"INSERT INTO {table} ({','.join(columns)}) VALUES ({','.join('?' * len(columns))})"), tuple(row[c] for c in columns))

    def admin_restore(self, sid: str, now: int) -> dict:
        """Put back what `admin_remove` took, as it was. StillThere when the id exists; NoCopy when nothing waits."""
        with self._tx(write=True) as cur:
            self._lock_schema(cur)
            kept = self._one(cur, "SELECT * FROM admin_removals WHERE submission_id = ?" + self.row_lock, (sid,))
            if self._one(cur, "SELECT 1 AS ok FROM submissions WHERE id = ?", (sid,)):
                raise StillThere(sid)
            if kept is None or kept["restored_at"] is not None:
                raise NoCopy(sid)
            copy = json.loads(kept["snapshot"])
            self._put_back(cur, "submissions", copy["submission"])
            self._check_storage_quota(cur, copy["submission"]["author_id"])
            for table in TAKEN:
                for row in copy[table]:
                    self._put_back(cur, table, row)
            cur.execute(self._q("UPDATE admin_removals SET restored_at = ? WHERE submission_id = ?"), (now, sid))
            got = self._get(cur, sid)
            assert got is not None
            return got

    def votes_cast(self, user: str) -> int:
        """The proposals this user has a live + or − on, direct or joint."""
        with self._tx() as cur:
            row = self._one(cur, "SELECT COUNT(*) AS n FROM (SELECT submission_id FROM votes WHERE device_id = ? UNION SELECT submission_id FROM joint_votes WHERE user_id = ?) AS mine", (user, user))
            return int(row["n"]) if row else 0


router = APIRouter(prefix="/api/admin")


def require_admin(request: Request, voter: str | None) -> str:
    """The admin's user id, or 403. The identity is the API's own (a session for an account); the list is the server's."""
    import serve_the_votes as api
    import sign_in_with_city_edit as auth
    if not voter and not request.headers.get("authorization"):
        raise HTTPException(403, "admins only")
    user_id, _ = api.identity(request, voter)
    if not auth.is_admin(request.app.state.store.user_state(user_id, api.now_ms())):
        raise HTTPException(403, "admins only")
    return user_id


@router.delete("/submissions/{sid}", status_code=204)
def remove(sid: str, request: Request, x_voter_id: str | None = Header(default=None)) -> None:
    import serve_the_votes as api
    admin = require_admin(request, x_voter_id)
    if not request.app.state.store.admin_remove(sid, admin, api.now_ms()):
        raise HTTPException(404, "unknown submission")
    api.changed_here(request)
    api.announce(request, {"t": "changed", "kind": "deleted", "id": sid})


@router.post("/submissions/{sid}/restore")
def restore(sid: str, request: Request, x_voter_id: str | None = Header(default=None)) -> dict:
    import serve_the_votes as api
    require_admin(request, x_voter_id)
    try:
        back = request.app.state.store.admin_restore(sid, api.now_ms())
    except StillThere:
        raise HTTPException(409, "a proposal with this id exists") from None
    except NoCopy:
        raise HTTPException(404, "nothing was removed under this id") from None
    api.changed_here(request)
    api.announce(request, {"t": "changed", "kind": "submission", "id": sid})
    return api.SubmissionOut(**back).model_dump(by_alias=True)
