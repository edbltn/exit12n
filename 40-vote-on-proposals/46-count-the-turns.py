"""User phases and reversible takes, inside the storage engine's transaction.

Every phase-bearing write locks its user before locking submission ids in sorted order.
Only explicit placement undo decreases the active lifetime counter.
"""
from __future__ import annotations
from typing import Any


class Conflict(Exception):
    """A take conflicts with ownership, age or another placement."""


class DifferentType(Exception):
    """A take must name the same type of proposal."""


class Turns:
    def _user(self, cur: Any, user: str, now: int, lock: bool = False) -> dict:
        cur.execute(self._q("INSERT INTO users (id,kind,placements,created_at) VALUES (?,'anon',0,?) ON CONFLICT(id) DO NOTHING"), (user, now))
        row = self._one(cur, "SELECT * FROM users WHERE id=?" + (self.row_lock if lock else ""), (user,))
        assert row is not None
        return row

    def user_state(self, user: str, now: int = 0) -> dict:
        """Read an identity without creating its anonymous row; phase-bearing writes call `_user` themselves."""
        with self._tx() as cur:
            row = self._one(cur, "SELECT * FROM users WHERE id=?", (user,))
            if row is None:
                return {"id": user, "kind": "anon", "subject": None, "email": None, "placements": 0, "created_at": now, "placementIds": []}
            row["placementIds"] = [r["submission_id"] for r in self._all(cur, "SELECT submission_id FROM placements WHERE user_id=? AND active=1 ORDER BY submission_id", (user,))]
            return row

    def _phase(self, cur: Any, user: str, now: int) -> int:
        return self._user(cur, user, now, lock=True)["placements"]

    def set_placement_active(self, sid: str, user: str, ip: str, active: bool, now: int) -> dict:
        """Idempotent placement undo/redo; serialize tabs on the person's counter."""
        from keep_the_votes import Missing
        with self._tx(write=True) as cur:
            phase = self._phase(cur, user, now)
            row = self._one(cur, "SELECT * FROM submissions WHERE id=?" + self.row_lock, (sid,))
            if row is None:
                raise Missing(sid)
            placement = self._placement(cur, user, sid)
            if not placement:
                raise Conflict("not your placement")
            if bool(placement["active"]) != active:
                if active:
                    cur.execute(self._q("UPDATE placements SET active=1,phase=? WHERE user_id=? AND submission_id=?"), (phase, user, sid))
                    cur.execute(self._q("UPDATE users SET placements=placements+1 WHERE id=?"), (user,))
                    if row["author_id"] == user:
                        cur.execute(self._q("UPDATE submissions SET phase=? WHERE id=?"), (phase, sid))
                    self._direct_vote(cur, sid, user, ip, placement["undo_dir"] or 0, phase, now)
                    phase += 1
                else:
                    old = self._one(cur, "SELECT dir FROM votes WHERE submission_id=? AND device_id=?", (sid, user))
                    cur.execute(self._q("UPDATE placements SET active=0,undo_dir=? WHERE user_id=? AND submission_id=?"), (old["dir"] if old else None, user, sid))
                    cur.execute(self._q("UPDATE users SET placements=placements-1 WHERE id=? AND placements>0"), (user,))
                    self._direct_vote(cur, sid, user, ip, 0, phase, now)
                    phase = max(0, phase - 1)
            return {"submission": self._get(cur, sid), "phase": phase}

    def _direct_vote(self, cur: Any, sid: str, user: str, ip: str, direction: int, phase: int, now: int) -> None:
        cur.execute(self._q("DELETE FROM votes WHERE submission_id=? AND device_id=?"), (sid, user))
        if direction:
            cur.execute(self._q("INSERT INTO votes (submission_id,device_id,ip_hash,dir,cast_at,phase) VALUES (?,?,?,?,?,?)"), (sid, user, ip, direction, now, phase))

    def _pair(self, cur: Any, mine: str, target: str) -> dict:
        return {"mine": self._get(cur, mine), "target": self._get(cur, target)}

    def _take_rows(self, cur: Any, mine: str, target: str, user: str) -> tuple[dict, dict]:
        from keep_the_votes import Missing
        rows = {}
        for sid in sorted(set([mine, target])):
            row = self._one(cur, "SELECT * FROM submissions WHERE id=?" + self.row_lock, (sid,))
            if row is None:
                raise Missing(sid)
            rows[sid] = row
        if rows[mine]["author_id"] != user:
            raise Conflict("not your placement")
        return rows[mine], rows[target]

    def _placement(self, cur: Any, user: str, sid: str) -> dict | None:
        return self._one(cur, "SELECT * FROM placements WHERE user_id=? AND submission_id=?", (user, sid))

    def _rephase(self, cur: Any, sid: str) -> None:
        cur.execute(self._q("UPDATE submissions SET phase=COALESCE((SELECT MIN(phase) FROM placements WHERE submission_id=?),phase) WHERE id=?"), (sid, sid))

    def take_instead(self, mine: str, target: str, user: str, ip: str, now: int) -> dict:
        with self._tx(write=True) as cur:
            current = self._phase(cur, user, now)
            own, other = self._take_rows(cur, mine, target, user)
            placement = self._placement(cur, user, mine)
            taken = self._placement(cur, user, target)
            if placement is None and taken and taken["how"] == "instead" and taken["instead_from"] == mine:
                return self._pair(cur, mine, target)
            if other["author_id"] == user or now - own["created_at"] > 600_000 or self._voters(cur, mine) - {user} or taken or not placement or not placement["active"]:
                raise Conflict("cannot take this proposal instead")
            if own["type_id"] != other["type_id"]:
                raise DifferentType("types differ")
            previous = self._one(cur, "SELECT dir FROM votes WHERE submission_id=? AND device_id=?", (target, user))
            cur.execute(self._q("UPDATE placements SET submission_id=?,how='instead',prev_dir=?,instead_from=? WHERE user_id=? AND submission_id=?"), (target, previous["dir"] if previous else None, mine, user, mine))
            phase = placement["phase"]
            self._direct_vote(cur, mine, user, ip, 0, phase, now)
            self._direct_vote(cur, target, user, ip, 1, current, now)
            return self._pair(cur, mine, target)

    def undo_instead(self, mine: str, target: str, user: str, ip: str, now: int) -> dict:
        with self._tx(write=True) as cur:
            current = self._phase(cur, user, now)
            own, other = self._take_rows(cur, mine, target, user)
            if self._placement(cur, user, mine):
                return self._pair(cur, mine, target)
            taken = self._placement(cur, user, target)
            if not taken or taken["how"] != "instead" or taken["instead_from"] != mine or other["author_id"] == user:
                raise Conflict("no such take")
            phase = taken["phase"]
            cur.execute(self._q("UPDATE placements SET submission_id=?,how='placed',prev_dir=NULL,instead_from=NULL WHERE user_id=? AND submission_id=?"), (mine, user, target))
            self._direct_vote(cur, mine, user, ip, 1, current, now)
            self._direct_vote(cur, target, user, ip, taken["prev_dir"] or 0, current, now)
            return self._pair(cur, mine, target)
