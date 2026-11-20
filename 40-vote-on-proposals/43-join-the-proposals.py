"""Canonical member sets and conditional votes, distinct from direct votes."""
from __future__ import annotations
import hashlib
import json
from typing import Any


class BadJoint(Exception):
    """A joint needs 2..50 distinct existing ids, and votes must name its members."""


class Joints:
    def _joint(self, cur: Any, jid: str) -> dict | None:
        row = self._one(cur, "SELECT * FROM joints WHERE id=?", (jid,))
        if row is None:
            return None
        votes = self._all(cur, "SELECT user_id,submission_id,phase FROM joint_votes WHERE joint_id=? ORDER BY user_id,submission_id", (jid,))
        return {"id": jid, "members": json.loads(row["members"]), "votes": [{"voterId": v["user_id"], "submissionId": v["submission_id"], "phase": v["phase"]} for v in votes]}

    def list_joints(self) -> list[dict]:
        with self._tx(snapshot=True) as cur:
            ids = self._all(cur, "SELECT id FROM joints ORDER BY id")
            return [self._joint(cur, row["id"]) for row in ids]

    def save_joint(self, ids: list[str], now: int) -> dict:
        members = sorted(set(ids))
        if not 2 <= len(members) <= 50:
            raise BadJoint("a joint needs 2 to 50 distinct members")
        jid = "j" + hashlib.sha256("\n".join(members).encode()).hexdigest()[:16]
        with self._tx(write=True) as cur:
            # A deleting member waits until the set has been checked and written.
            for sid in members:
                if not self._one(cur, "SELECT id FROM submissions WHERE id=?" + self.row_lock, (sid,)):
                    raise BadJoint("unknown member")
            cur.execute(self._q("INSERT INTO joints (id,members,created_at) VALUES (?,?,?) ON CONFLICT(id) DO NOTHING"), (jid, json.dumps(members), now))
            return self._joint(cur, jid)

    def vote_joint(self, jid: str, ids: list[str], user: str, direction: int, now: int) -> dict:
        from keep_the_votes import Missing
        with self._tx(write=True) as cur:
            phase = self._phase(cur, user, now)
            row = self._one(cur, "SELECT members FROM joints WHERE id=?", (jid,))
            if not row:
                raise Missing(jid)
            members = json.loads(row["members"])
            if any(sid not in members for sid in ids):
                raise BadJoint("not a member of this joint")
            for sid in sorted(set(ids)):
                if not self._one(cur, "SELECT id FROM submissions WHERE id=?" + self.row_lock, (sid,)):
                    raise BadJoint("unknown member")
            for sid in set(ids):
                if direction:
                    cur.execute(self._q("INSERT INTO joint_votes (joint_id,user_id,submission_id,phase,cast_at) VALUES (?,?,?,?,?) ON CONFLICT(joint_id,user_id,submission_id) DO NOTHING"), (jid, user, sid, phase, now))
                else:
                    cur.execute(self._q("DELETE FROM joint_votes WHERE joint_id=? AND user_id=? AND submission_id=?"), (jid, user, sid))
            return self._joint(cur, jid)

# The public API is mounted by 50. Imports of 50 are late because 45 also uses this module.
from fastapi import APIRouter, Header, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field
from typing import Literal

router = APIRouter(prefix="/api")


class JointVoteOut(BaseModel):
    voterId: str
    submissionId: str
    phase: int | None = None


class JointOut(BaseModel):
    id: str
    members: list[str]
    votes: list[JointVoteOut]


class JointIn(BaseModel):
    members: list[str]


class JointVotesIn(BaseModel):
    submissionIds: list[str]
    dir: Literal[1, 0]


@router.get("/joints", response_model=list[JointOut])
def get_joints(request: Request, x_voter_id: str | None = Header(default=None)) -> Response:
    import serve_the_votes as api
    if x_voter_id or request.headers.get("authorization"):
        api.identity(request, x_voter_id)
    def build():
        return json.dumps(request.app.state.store.list_joints(), separators=(",", ":")).encode()
    return Response(request.app.state.joint_feed.get(build), media_type="application/json")


@router.post("/joints", response_model=JointOut)
def add_joint(body: JointIn, request: Request, x_voter_id: str | None = Header(default=None)) -> dict:
    import serve_the_votes as api
    api.identity(request, x_voter_id)
    try:
        joint = request.app.state.store.save_joint(body.members, api.now_ms())
    except BadJoint as e:
        raise HTTPException(400, str(e)) from None
    api.changed_here(request)
    api.announce(request, {"t": "changed", "kind": "joint", "id": joint["id"]})
    return joint


@router.put("/joints/{jid}/votes", response_model=JointOut)
def cast_joint_votes(jid: str, body: JointVotesIn, request: Request, x_voter_id: str | None = Header(default=None)) -> dict:
    import serve_the_votes as api
    from keep_the_votes import Missing
    user, _ = api.identity(request, x_voter_id)
    try:
        joint = request.app.state.store.vote_joint(jid, body.submissionIds, user, body.dir, api.now_ms())
    except Missing:
        raise HTTPException(404, "unknown joint") from None
    except BadJoint as e:
        raise HTTPException(400, str(e)) from None
    api.changed_here(request)
    api.announce(request, {"t": "changed", "kind": "joint-vote", "id": jid})
    return joint
