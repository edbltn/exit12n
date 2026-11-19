"""User phases and reversible takes, inside the storage engine's transaction.

Every phase-bearing write locks its user before locking submission ids in sorted order.
The lifetime counter never decreases, even when a drawing is hidden or deleted.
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
        with self._tx(write=True) as cur:
            return self._user(cur, user, now)

    def _phase(self, cur: Any, user: str, now: int) -> int:
        return self._user(cur, user, now, lock=True)["placements"] + 1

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
            self._phase(cur, user, now)
            own, other = self._take_rows(cur, mine, target, user)
            placement = self._placement(cur, user, mine)
            taken = self._placement(cur, user, target)
            if placement is None and taken and taken["how"] == "instead" and taken["instead_from"] == mine:
                return self._pair(cur, mine, target)
            if other["author_id"] == user or now - own["created_at"] > 600_000 or self._voters(cur, mine) - {user} or taken or not placement:
                raise Conflict("cannot take this proposal instead")
            if own["type_id"] != other["type_id"]:
                raise DifferentType("types differ")
            previous = self._one(cur, "SELECT dir FROM votes WHERE submission_id=? AND device_id=?", (target, user))
            cur.execute(self._q("UPDATE placements SET submission_id=?,how='instead',prev_dir=?,instead_from=? WHERE user_id=? AND submission_id=?"), (target, previous["dir"] if previous else None, mine, user, mine))
            phase = placement["phase"]
            self._direct_vote(cur, mine, user, ip, 0, phase, now)
            self._direct_vote(cur, target, user, ip, 1, phase, now)
            self._rephase(cur, target)
            return self._pair(cur, mine, target)

    def undo_instead(self, mine: str, target: str, user: str, ip: str, now: int) -> dict:
        with self._tx(write=True) as cur:
            self._phase(cur, user, now)
            own, other = self._take_rows(cur, mine, target, user)
            if self._placement(cur, user, mine):
                return self._pair(cur, mine, target)
            taken = self._placement(cur, user, target)
            if not taken or taken["how"] != "instead" or taken["instead_from"] != mine or other["author_id"] == user:
                raise Conflict("no such take")
            phase = taken["phase"]
            cur.execute(self._q("UPDATE placements SET submission_id=?,how='placed',prev_dir=NULL,instead_from=NULL WHERE user_id=? AND submission_id=?"), (mine, user, target))
            self._direct_vote(cur, mine, user, ip, 1, phase, now)
            self._direct_vote(cur, target, user, ip, taken["prev_dir"] or 0, phase, now)
            self._rephase(cur, target)
            return self._pair(cur, mine, target)
