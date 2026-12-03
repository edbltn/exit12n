"""Hold back a flood before it reaches the votes: the origin lock and the rate limits, two ASGI middlewares 50 mounts.

The origin lock. When EXIT12N_ORIGIN_SECRET is set (one secret, or several separated by commas while one is rotated
out), every request and every live socket must carry it in the X-Exit12n-Origin header, which only the proxy in
front of the API adds (the Cloudflare Worker in 70-deploy-the-prototype/50-shield-the-api, or a zone's request-header
rule). Anything else is 403 before any route runs, so the public run.app address is no way round the proxy. The
health routes answer anyway: the deploy script and the smoke check ask them directly. Unset (the default), nothing
changes. EXIT12N_ORIGIN_LOCK=off keeps the secret but refuses nobody: the step between pointing the pages at the
proxy and locking, when the proxy's forwarded address must already count. Behind the proxy the client's own
address is the one the proxy forwards (X-Exit12n-Client-Ip, else Cloudflare's CF-Connecting-IP); without the
secret both headers are ignored, so nobody can claim an address.

The limits. Each rule counts requests in a sliding window (this window's count plus the last one's, weighted by
how much of it still overlaps) per client address, or across everyone; a request over any rule is 429 with
Retry-After (the seconds until the estimate lets the next one in; inside CORS, so a page can read it), a socket over
its rule is refused before it opens, and a refused request is not counted. Counts are per instance (Cloud Run runs
up to 3), held in memory, and forgotten on restart. The defaults let a workshop of 100 pages behind one venue
address through (the load check's shape, see the test), and hold one address to about 10 writes a second and a new
drawing every 2 s. Without the proxy the address counted is the last X-Forwarded-For entry, the one Cloud Run's front
end appends, never a caller-supplied first entry; uvicorn proxy-header rewriting is disabled. A socket
on this machine (127.0.0.1, ::1, nothing forwarded) is never limited, so local checks are not;
EXIT12N_RATE_LIMITS=off turns every rule off and =everyone limits this machine too (for measuring). When the table
of addresses fills, the per-address counts counted longest ago go; the counts across everyone are never pruned. Each
refusal is logged with the address counted and the X-Forwarded-For chain as it arrived.
"""
from __future__ import annotations

import hmac
import ipaddress
import json
import logging
import math
import os
import threading
import time
from dataclasses import dataclass
from typing import Any, Awaitable, Callable, Literal
from starlette.routing import Match

Scope = dict[str, Any]
Receive = Callable[[], Awaitable[dict[str, Any]]]
Send = Callable[[dict[str, Any]], Awaitable[None]]
ASGIApp = Callable[[Scope, Receive, Send], Awaitable[None]]

ORIGIN_HEADER = b"x-exit12n-origin"
CLIENT_IP_HEADER = b"x-exit12n-client-ip"
CF_IP_HEADER = b"cf-connecting-ip"
FORWARDED_FOR = b"x-forwarded-for"
OPEN_PATHS = ("/api/health", "/healthz")
PROXIED = "exit12n.proxied"  # the scope key the lock sets when the secret matched
LOOPBACK = ("127.0.0.1", "::1")
log = logging.getLogger("exit12n.holdback")


def origin_secrets() -> tuple[str, ...]:
    return tuple(s.strip() for s in os.environ.get("EXIT12N_ORIGIN_SECRET", "").split(",") if s.strip())


def header(scope: Scope, name: bytes) -> str | None:
    for k, v in scope.get("headers") or ():
        if k == name:
            return v.decode("latin-1")
    return None


def client_ip(scope: Scope) -> str:
    """The address that counts: the proxy's word for it when the request came through the proxy, else the socket's
    or the final forwarded hop appended by Cloud Run."""
    if scope.get(PROXIED):
        forwarded = header(scope, CLIENT_IP_HEADER) or header(scope, CF_IP_HEADER)
        if forwarded and len(forwarded) <= 64:
            return forwarded.strip()
    forwarded = [h.strip() for h in (header(scope, FORWARDED_FOR) or "").split(",") if h.strip()]
    if forwarded:
        return forwarded[-1][:64]
    client = scope.get("client")
    return client[0] if client else "0.0.0.0"


def network_address(address: str) -> str:
    """One IPv4 address or IPv6 /64, including canonical spellings and mapped IPv4."""
    try:
        ip = ipaddress.ip_address(address)
        if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
            ip = ip.ipv4_mapped
        return str(ipaddress.ip_network(f"{ip}/64", strict=False)) if ip.version == 6 else str(ip)
    except ValueError:
        return "unknown"


def limit_address(scope: Scope) -> tuple[str, bool]:
    """The address the limits count, and whether it is a socket on this machine (exempt). Through the proxy, its word;
    else the last X-Forwarded-For entry (the hop nearest the API, appended by Cloud Run's front end), which a caller
    cannot choose; else the socket's own address."""
    if scope.get(PROXIED):
        return client_ip(scope), False
    forwarded = [h.strip() for h in (header(scope, FORWARDED_FOR) or "").split(",") if h.strip()]
    if forwarded:
        return forwarded[-1][:64], False
    client = scope.get("client")
    host = client[0] if client else "0.0.0.0"
    return host, host in LOOPBACK


async def refuse(scope: Scope, send: Send, status: int, detail: str, extra: list[tuple[bytes, bytes]] | None = None) -> None:
    """Answer an HTTP request with a JSON error, or refuse a socket before it opens (the client sees a 403)."""
    if scope["type"] == "websocket":
        await send({"type": "websocket.close", "code": 1008, "reason": detail[:120]})
        return
    body = json.dumps({"detail": detail}).encode()
    headers = [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode()), *(extra or [])]
    await send({"type": "http.response.start", "status": status, "headers": headers})
    await send({"type": "http.response.body", "body": body})


class OriginLock:
    """Let in only what came through the proxy (see the module's note); a pass-through while no secret is set."""

    def __init__(self, app: ASGIApp, secrets: tuple[str, ...] | None = None, enforce: bool | None = None) -> None:
        self.app = app
        self.secrets = tuple(s.encode() for s in (origin_secrets() if secrets is None else secrets))
        self.enforce = os.environ.get("EXIT12N_ORIGIN_LOCK", "on").strip().lower() != "off" if enforce is None else enforce

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] not in ("http", "websocket") or not self.secrets:
            return await self.app(scope, receive, send)
        sent = (header(scope, ORIGIN_HEADER) or "").encode("latin-1")
        if any(hmac.compare_digest(sent, s) for s in self.secrets):
            scope[PROXIED] = True
            return await self.app(scope, receive, send)
        # The browser's OAuth transaction stays on its existing registered origin and host-only cookie.
        # These handlers still require their signed ticket / tx cookie, state and PKCE; redemption stays shielded.
        oauth_handshake = scope["type"] == "http" and scope.get("method") == "GET" and scope.get("path") in (
            "/api/auth/login", "/api/auth/callback")
        if not self.enforce or oauth_handshake or (scope["type"] == "http" and scope.get("path") in OPEN_PATHS):
            return await self.app(scope, receive, send)
        if scope["type"] == "websocket":  # the socket's handshake has to be read before it can be refused
            await receive()
        await refuse(scope, send, 403, "this address only answers through the site's proxy")


# ── the limits ────────────────────────────────────────────────────────────
Kind = Literal["http", "websocket"]
Applies = Callable[[str, str, Kind], bool]


def ANY(method: str, path: str, kind: Kind) -> bool:
    return kind == "http"


def WRITES(method: str, path: str, kind: Kind) -> bool:
    return kind == "http" and method in ("POST", "PUT", "DELETE", "PATCH")


def NEW_DRAWINGS(method: str, path: str, kind: Kind) -> bool:
    return kind == "http" and method == "POST" and path.rstrip("/") == "/api/submissions"


def NAMES(method: str, path: str, kind: Kind) -> bool:
    """A create-your-own name sent to Clef (Workers AI, billed per token) when it is not cached."""
    return kind == "http" and method == "POST" and path.rstrip("/") == "/api/resolve-type"


def PHOTO_UPLOADS(method: str, path: str, kind: Kind) -> bool:
    """A park area's photo for a drawing (42-keep-the-photos.py): decoded and written again, so dearer than any other write."""
    return kind == "http" and method == "PUT" and path.startswith("/api/submissions/") and path.rstrip("/").endswith("/photo")


def PHOTO_READS(method: str, path: str, kind: Kind) -> bool:
    return kind == "http" and method == "GET" and path.startswith("/api/submissions/") and path.rstrip("/").endswith("/photo")


def SOCKETS(method: str, path: str, kind: Kind) -> bool:
    return kind == "websocket"


@dataclass(frozen=True)
class Rule:
    name: str
    limit: int
    window_s: float
    per: Literal["ip", "all"]
    applies: Applies


# Per instance. A workshop behind one address is about 20 reads, 3 writes and 0.5 new drawings a second (see the test).
# Names, photos and voice have no limit by address (Eric, 11/22: a workshop on one wifi is one address, and the room
# shared one person's budget): what every address sends together keeps its ceiling below, a name's and a decision's
# cost keeps the day's ceiling in dollars (51-decide-cheaply.py), and one address's requests and writes keep theirs.
DEFAULT_RULES: tuple[Rule, ...] = (
    Rule("requests from one address", 3000, 60.0, "ip", ANY),
    Rule("writes from one address", 600, 60.0, "ip", WRITES),
    Rule("new drawings from one address", 300, 600.0, "ip", NEW_DRAWINGS),
    Rule("live sockets from one address", 300, 60.0, "ip", SOCKETS),
    Rule("writes from everyone", 30_000, 60.0, "all", WRITES),
    Rule("new drawings from everyone", 30_000, 600.0, "all", NEW_DRAWINGS),
    Rule("names from everyone", 600, 3600.0, "all", NAMES),
    Rule("photo uploads from everyone", 300, 3600.0, "all", PHOTO_UPLOADS),
    Rule("photo reads from everyone", 6000, 60.0, "all", PHOTO_READS),
)


@dataclass(frozen=True)
class Over:
    rule: str
    retry_after_s: int


class Limits:
    """Sliding-window counts per (rule, key). `check` answers None and counts the request, or what it is over."""

    def __init__(self, rules: tuple[Rule, ...], clock: Callable[[], float] = time.monotonic, max_keys: int = 50_000,
                 exempt: tuple[str, ...] = LOOPBACK) -> None:
        self.rules, self.clock, self.max_keys, self.exempt = rules, clock, max_keys, exempt
        self._lock = threading.Lock()
        # (rule, key) -> (window index, this window's count, the last window's, when it was last counted)
        self._counts: dict[tuple[str, str], tuple[int, int, int, float]] = {}

    @classmethod
    def from_env(cls, clock: Callable[[], float] = time.monotonic) -> "Limits":
        mode = os.environ.get("EXIT12N_RATE_LIMITS", "on").strip().lower()
        if mode == "off":
            return cls((), clock)
        return cls(DEFAULT_RULES, clock, exempt=() if mode == "everyone" else LOOPBACK)

    def size(self) -> int:
        return len(self._counts)

    def _estimate(self, key: tuple[str, str], rule: Rule, now: float) -> tuple[float, int, int, int]:
        index = math.floor(now / rule.window_s)
        held = self._counts.get(key)
        if held is None or held[0] < index - 1:
            cur, last = 0, 0
        elif held[0] == index - 1:
            cur, last = 0, held[1]
        else:
            cur, last = held[1], held[2]
        overlap = 1.0 - (now / rule.window_s - index)
        return last * overlap + cur, index, cur, last

    def _prune(self, now: float) -> None:
        """Forget counts two windows old; if that is not enough, the half of the per-address counts counted longest
        ago. The counts across everyone are a handful and are never pruned. Sorting the table is amortised: once
        halved, it takes max_keys / 2 new addresses to fill again."""
        by_name = {r.name: r for r in self.rules}
        for key, (index, _, _, _) in list(self._counts.items()):
            rule = by_name.get(key[0])
            if rule is None or index < math.floor(now / rule.window_s) - 1:
                del self._counts[key]
        if len(self._counts) >= self.max_keys:
            per_address = [k for k in self._counts if k[1] != "*"]
            for key in sorted(per_address, key=lambda k: self._counts[k][3])[: len(per_address) // 2]:
                del self._counts[key]

    @staticmethod
    def _wait_s(rule: Rule, now: float, index: int, cur: int, last: int) -> int:
        """Seconds until one more request fits under `rule`, as the sliding estimate will see it then."""
        f = now / rule.window_s - index  # how far into this window
        room = rule.limit - 1
        if cur <= room:  # fits in this window once the last one's share has faded enough
            need = 1.0 - (room - cur) / last if last else f
            wait = (need - f) * rule.window_s
        else:  # only in the next window, once this one's count has faded enough
            need = 1.0 - room / cur if cur else 0.0
            wait = (1.0 - f + max(0.0, need)) * rule.window_s
        return max(1, math.ceil(wait))

    def check(self, method: str, path: str, kind: Kind, ip: str, local: bool | None = None, valid_route: bool = True) -> Over | None:
        """`local`: whether `ip` is a socket on this machine (limit_address says); by default, whether it is a loopback address."""
        if (ip in self.exempt) if local is None else (local and ip in self.exempt):
            return None
        ip = network_address(ip)
        rules = [r for r in self.rules if r.applies(method, path, kind) and (r.per == "ip" or valid_route)]
        if not rules:
            return None
        with self._lock:
            now = self.clock()
            seen = []
            for r in rules:
                key = (r.name, ip if r.per == "ip" else "*")
                estimate, index, cur, last = self._estimate(key, r, now)
                if estimate + 1 > r.limit:
                    return Over(r.name, self._wait_s(r, now, index, cur, last))
                seen.append((key, index, cur, last))
            if len(self._counts) + len(seen) > self.max_keys:
                self._prune(now)
            for key, index, cur, last in seen:  # counted only once every rule has let it through
                self._counts[key] = (index, cur + 1, last, now)
        return None


class HoldBack:
    """Apply the app's limits (`app.state.limits`, so a test can swap them) to every request and socket but the health routes."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        kind = scope["type"]
        if kind not in ("http", "websocket") or scope.get("path") in OPEN_PATHS:
            return await self.app(scope, receive, send)
        limits: Limits | None = getattr(scope["app"].state, "limits", None) if "app" in scope else None
        address, local = limit_address(scope)
        # Use the actual router's method + path matching, including nested Auth0/people routers.
        # Unknown paths and wrong methods still pay the address's request/write budget, never everyone's.
        routes = getattr(scope.get("app"), "routes", ())
        valid_route = any(route.matches(scope)[0] is Match.FULL for route in routes)
        over = limits.check(scope.get("method", "GET"), scope.get("path", ""), kind, address, local, valid_route) if limits else None
        if over is None:
            return await self.app(scope, receive, send)
        # one line per refusal, at WARNING (the level that reaches Cloud Run's logs): who was counted and the chain as it came
        log.warning("429 %s: counted %s; forwarded %s", over.rule, address, (header(scope, FORWARDED_FOR) or "none")[:200])
        if kind == "websocket":
            await receive()
        await refuse(scope, send, 429, f"too many requests ({over.rule}); try again in {over.retry_after_s} s",
                     [(b"retry-after", str(over.retry_after_s).encode())])
