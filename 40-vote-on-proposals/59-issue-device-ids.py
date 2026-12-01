"""Server-issued anonymous credentials. Endorse a browser once, retaining its existing ownership hash.

Only issuance consumes the per-address budget. A credential cannot be changed to another browser's id;
reissuing the same credential creates no extra voter. The salt is the existing durable identity secret,
with a separate HMAC purpose. Never rotate it during a deployment.
"""
from __future__ import annotations

import hashlib
import hmac
import ipaddress
import os
import re
import secrets
import time

from fastapi import APIRouter, Header, HTTPException, Request

from hold_back_a_flood import limit_address

router = APIRouter()
ISSUES_PER_HOUR = 120  # includes a workshop's browsers on a shared address
TOKEN = re.compile(r"d1\.([0-9a-f]{32})\.([0-9a-f]{32})\.([0-9a-f]{64})")


def required() -> bool:
    # Local tools can retain unsigned fixtures. Deployed services and any Postgres always require proofs.
    return bool(os.environ.get("K_SERVICE") or os.environ.get("EXIT12N_DATABASE_URL")
                or os.environ.get("EXIT12N_ENV") == "prod" or os.environ.get("EXIT12N_DEVICE_PROOFS") == "on")


def address_key(address: str) -> str:
    try:
        ip = ipaddress.ip_address(address)
        if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
            ip = ip.ipv4_mapped
        return str(ipaddress.ip_network(f"{ip}/64", strict=False)) if ip.version == 6 else str(ip)
    except ValueError:
        return "unknown"  # malformed addresses never open a fresh budget


def credential(device: str, nonce: str) -> str:
    from serve_the_votes import IDENTITY_SALT
    body = f"d1.{device}.{nonce}"
    sig = hmac.new(IDENTITY_SALT.encode(), ("exit12n-device:" + body).encode(), hashlib.sha256).hexdigest()
    return f"{body}.{sig}"


def valid(token: str | None, device: str) -> bool:
    m = TOKEN.fullmatch(token or "")
    return bool(m and hmac.compare_digest(m[1], device) and hmac.compare_digest(token, credential(m[1], m[2])))


@router.post("/api/device")
def issue(request: Request, x_voter_id: str | None = Header(default=None)) -> dict:
    from serve_the_votes import hash_id
    if not x_voter_id or not 8 <= len(x_voter_id) <= 128:
        raise HTTPException(400, "X-Voter-Id header required")
    device = hash_id(x_voter_id)
    store = request.app.state.store
    address = hash_id("issue:" + address_key(limit_address(request.scope)[0]))
    now = int(time.time())
    window = now // 3600
    with store._tx(write=True) as cur:
        # Also serializes simultaneous enrolments of the same device across API instances.
        # SQLite's BEGIN IMMEDIATE already does this; Postgres uses a transaction advisory lock.
        store._lock_schema(cur)
        row = store._one(cur, "SELECT nonce FROM device_ids WHERE device_id=?", (device,))
        if row is None:
            cur.execute(store._q("INSERT INTO device_issue_budgets(address,window_id,issues) VALUES (?,?,0) ON CONFLICT(address,window_id) DO NOTHING"), (address, window))
            cur.execute(store._q("UPDATE device_issue_budgets SET issues=issues+1 WHERE address=? AND window_id=? AND issues<?"), (address, window, ISSUES_PER_HOUR))
            if cur.rowcount != 1:
                raise HTTPException(429, "new device limit reached; try later", headers={"Retry-After": str(3600 - now % 3600)})
            nonce = secrets.token_hex(16)
            cur.execute(store._q("INSERT INTO device_ids(device_id,nonce,issued_at) VALUES (?,?,?)"), (device, nonce, now))
            cur.execute(store._q("DELETE FROM device_issue_budgets WHERE window_id<?"), (window - 1,))
        else:
            nonce = row["nonce"]
    return {"token": credential(device, nonce)}
