"""Signed "open room by link" URLs — `cityedit.tales.link.v1`.

Contract: ~/.local/state/herdr-orchestrators/city-edit/2026-09-17/tales-link-contract.md
(to be folded into docs/prds/0002 §4.4/§4.5). Rooms are no longer created by
City Edit at click time: the server builds a signed Tales URL when the
proposal modal loads, the action is a plain anchor, and Tales' `open-link`
route creates (or returns) the room idempotently for `ext` + `turn`.

The link:

    https://<origin>/tales/city-edit/?open=1&v=link.v1&ext=<ext>&turn=<n>&prompt=<...>
        &name=<...>&voters=<V>&threads=<T>&scored=0&round=30&after=<prevRoomId|>
        &ts=<unix seconds>&kid=<keyId>&sig=<hex>

Both gates are sized here, from the proposal's N votes, before signing:
`voters` = `ceil(N / 2)` (voters_required) and `threads` =
`round(10 * log10(N))` (threads_for_voters). Tales computes neither.

`sig` = lowercase hex HMAC-SHA256 over the UTF-8 message of six LF-joined
lines: `cityedit.tales.link.v1`, kid, ts, ext, turn, and the canonical query
(every parameter except `sig`, sorted by name, RFC 3986 percent-encoded,
joined by `&`). No trailing LF. Fixtures pinning the exact bytes live in
docs/prds/contracts/tales-link-v1-fixtures.json; the Tales side verifies
against the same file.
"""

from __future__ import annotations

import hashlib
import hmac
import math
import time
from typing import Optional
from urllib.parse import quote, urlsplit, urlunsplit

LINK_VERSION = "cityedit.tales.link.v1"
LINK_V_PARAM = "link.v1"
LINK_PATH = "/tales/city-edit/"
LINK_MAX_AGE_SECONDS = 24 * 3600
ROUND_SECONDS = 30
# Tales' own beamWidth bounds (backend/spaces.py BEAM_WIDTH_MIN/MAX).
THREADS_MIN = 1
THREADS_MAX = 96
# The thread count a link asks for (2026-10-07). Tales runs every round on
# beam.threads_for_round: round 0 = clamp(threads, 3, 10), then one fewer a
# round, never below 3. Asking for anything outside 3..10 would sign a number
# the room never runs, so the link clamps to the same bounds.
LINK_THREADS_MIN = 3
LINK_THREADS_MAX = 10
# Tales' own voteQuorum bounds (backend/spaces.py VOTE_QUORUM_MIN/MAX).
VOTERS_MIN = 1
VOTERS_MAX = 10000
NAME_MAX = 60
PROMPT_MAX = 4000
# `footprint_revision` of a City Edit turn row adopted from a link-made room.
LINK_FOOTPRINT_REVISION = "open-link"

# RFC 3986 unreserved characters stay bare; everything else (including
# space, '+', '/', ':' and all non-ASCII, as UTF-8 bytes) is %XX uppercase.
_UNRESERVED = "-._~"


# The Tales entries a City Edit room link may point at: the original v2 entry
# (links saved before September 26) and the City Edit entry.
ENTRY_PATHS = ("/tales/2/", "/tales/2", "/tales/city-edit/", "/tales/city-edit")


def branded_url(url: Optional[str], public_origin: str, aliases=()) -> Optional[str]:
    """Present saved Tales room links through City Edit without changing identity.

    A link on the configured origin, or on one of its `aliases` (an origin
    Tales was served from before; Eric moved it to sphericalharmonics.org on
    2026-09-28), that points at a Tales entry is moved to the configured
    origin's City Edit entry. Query bytes (including signatures) and fragments
    remain intact; other hosts and paths keep their own URLs. Persisted room
    records need no migration.
    """
    if not url or not public_origin:
        return url
    parsed = urlsplit(url)
    origin = urlsplit(public_origin)
    hosts = {(origin.scheme, origin.netloc)}
    hosts.update((a.scheme, a.netloc) for a in map(urlsplit, aliases or ()) if a.netloc)
    if (parsed.scheme, parsed.netloc) not in hosts or parsed.path not in ENTRY_PATHS:
        return url
    return urlunsplit(parsed._replace(scheme=origin.scheme, netloc=origin.netloc, path=LINK_PATH))


def _as_count(value) -> int:
    """Junk (None, "", a float string, a negative) reads as no votes at all."""
    try:
        return int(value)
    except (TypeError, ValueError):
        return 0


def threads_for_voters(votes) -> int:
    """How many threads a turn asks for, given a proposal's N votes.

    `round(10 * log10(N))`, clamped to 3..10 (LINK_THREADS_MIN/MAX): 1–2 votes
    ask for 3, 3 votes for 5, 7 for 8, 10 or more for 10. This is the room's
    FIRST-round thread count — Tales runs round 0 on it and each later round
    on one fewer, never below 3 (`beam.threads_for_round`). N below 1 (a
    proposal whose voters have all been counted away) still produces a legal
    link at the minimum of 3.
    """
    n = _as_count(votes)
    if n < 1:
        return LINK_THREADS_MIN
    # floor(x + 0.5), not Python's banker's round: half always goes up.
    threads = int(math.floor(10.0 * math.log10(n) + 0.5))
    return max(LINK_THREADS_MIN, min(LINK_THREADS_MAX, threads))


def voters_required(votes) -> int:
    """How many voters a turn asks for, given a proposal's N votes.

    `ceil(N / 2)`, clamped to Tales' voteQuorum bounds — half the crowd
    carries a description, so a proposal does not need everyone who voted on
    it in order to move (Eric, September 18). The floor is 1, never 0: a
    proposal with a single vote still has to produce a legal link.
    """
    n = _as_count(votes)
    if n < 1:
        return VOTERS_MIN
    return max(VOTERS_MIN, min(VOTERS_MAX, -(-n // 2)))


# The ask a room's prompt opens with. The room's NAME is the proposal title
# (link_params `name`), so the prompt says what the turn is for: a fixed
# instruction, never the title or the description being replaced
# (Eric, 2026-09-28; it replaced "Add description for: <title>" /
# "Rewrite description: <description>" from September 18). Since 2026-10-19
# the instruction is the FIRST line and the turn's place summary follows it
# (PRD 0013, place_summary.py).
FIRST_TURN_PROMPT = "Suggest a detailed description for this proposal."
REWRITE_TURN_PROMPT = "Suggest a rewrite of the description for this proposal."


def turn_prompt(*, first_turn: bool, subject: str = "", limit: int = PROMPT_MAX,
                summary=None) -> str:
    """The prompt a turn's room opens with: the first-turn ask on turn 1, the
    rewrite ask on every later turn, then `summary` (a place_summary.
    PlaceSummary snapshot) beneath it, its lists shortened explicitly to fit
    `limit`. `subject` is accepted for the existing callers and ignored.
    Raises ValueError("prompt too long") when even the shortest summary does
    not fit."""
    import place_summary

    ask = FIRST_TURN_PROMPT if first_turn else REWRITE_TURN_PROMPT
    return place_summary.compose(ask, summary, limit)


def encode(value) -> str:
    return quote(str(value), safe=_UNRESERVED)


def external_id(env: str, proposal_id: str, generation: int = 1) -> str:
    """Generation 1 is the bare proposal id; a re-anchored proposal's later
    generations append `.g<n>` (Tales allows `._-` in the last segment)."""
    suffix = "" if int(generation or 1) <= 1 else f".g{int(generation)}"
    return f"city-edit:{env}:{proposal_id}{suffix}"


def link_params(*, ext: str, turn: int, prompt: str, name: str, votes: int, after: str,
                ts: int, key_id: str) -> dict:
    """Every parameter except `sig`, unencoded.

    `votes` is the proposal's fresh vote count; BOTH gates are derived from
    it here, in City Edit, before the link is signed. Tales only reads the
    signed values (`voters` → voteQuorum, `threads` → beamWidth).
    """
    return {
        "open": "1",
        "v": LINK_V_PARAM,
        "ext": ext,
        "turn": str(int(turn)),
        "prompt": prompt,
        "name": name,
        "voters": str(voters_required(votes)),
        "threads": str(threads_for_voters(votes)),
        "scored": "0",
        "round": str(ROUND_SECONDS),
        "after": after or "",
        "ts": str(int(ts)),
        "kid": key_id,
    }


def canonical_query(params: dict) -> str:
    """Sorted by name, RFC 3986 encoded, `&`-joined; `sig` excluded."""
    return "&".join(f"{encode(k)}={encode(v)}" for k, v in sorted(params.items()) if k != "sig")


def signing_message(params: dict) -> bytes:
    return "\n".join([
        LINK_VERSION,
        str(params["kid"]),
        str(params["ts"]),
        str(params["ext"]),
        str(params["turn"]),
        canonical_query(params),
    ]).encode("utf-8")


def sign(key: bytes, params: dict) -> str:
    return hmac.new(key, signing_message(params), hashlib.sha256).hexdigest()


def build_link(*, origin: str, key: bytes, key_id: str, ext: str, turn: int, prompt: str,
               name: str, votes: int, after: Optional[str] = None,
               ts: Optional[int] = None) -> tuple[str, dict]:
    """Returns (url, params-including-sig). The URL's query IS the canonical
    query plus `sig`, so a verifier can recompute it from the URL alone.

    `votes` is the vote count, not a gate: the link carries `voters` =
    `voters_required(votes)` and `threads` = `threads_for_voters(votes)`."""
    if not isinstance(prompt, str) or not prompt.strip():
        raise ValueError("prompt required")
    if len(prompt) > PROMPT_MAX:
        raise ValueError("prompt too long")
    if int(votes) < 1:
        raise ValueError("votes must be >= 1")
    name = " ".join((name or "").split())[:NAME_MAX].strip() or prompt[:NAME_MAX]
    params = link_params(ext=ext, turn=turn, prompt=prompt, name=name, votes=votes,
                         after=after or "", ts=int(time.time()) if ts is None else int(ts),
                         key_id=key_id)
    params["sig"] = sign(key, params)
    query = canonical_query(params) + "&sig=" + params["sig"]
    return f"{origin.rstrip('/')}{LINK_PATH}?{query}", params


def verify(keys: dict[str, bytes], params: dict, now: Optional[float] = None,
           max_age: int = LINK_MAX_AGE_SECONDS) -> tuple[bool, str]:
    """Receiver-side check (what Tales does; here for tests and the fake)."""
    kid = params.get("kid")
    if not isinstance(kid, str) or kid not in keys:
        return False, "unknown_key"
    ts = params.get("ts")
    if not isinstance(ts, str) or not ts.isdigit():
        return False, "bad_timestamp"
    current = time.time() if now is None else now
    if current - int(ts) > max_age or int(ts) - current > 300:
        return False, "stale_timestamp"
    sig = params.get("sig")
    if not isinstance(sig, str) or len(sig) != 64:
        return False, "bad_signature"
    if not hmac.compare_digest(sign(keys[kid], params), sig.lower()):
        return False, "bad_signature"
    if params.get("v") != LINK_V_PARAM or params.get("open") != "1":
        return False, "bad_version"
    return True, "ok"


def parse_link(url: str) -> dict:
    """Query → params dict (RFC 3986 decoding; `+` is a literal plus)."""
    from urllib.parse import unquote, urlsplit
    out = {}
    for part in urlsplit(url).query.split("&"):
        if not part:
            continue
        k, _, v = part.partition("=")
        out[unquote(k)] = unquote(v)
    return out
