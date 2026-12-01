"""Resolve a create-your-own name to a proposal type: POST /api/resolve-type {label, note, kind}
→ {typeId, familyId, confidence, by, route}.

With CLOUDFLARE_API_TOKEN (and CLOUDFLARE_ACCOUNT_ID) set, it asks Clef, Cloudflare's decision model
on Workers AI (@cf/cloudflare/clef, as City Edit's server/decisions/client.py does; see BORROWED.md):
one choice question (which of the types of that kind, each with its description, or none of them) and
one yes/no (is this a route along a street rather than a spot). Clef's answers are cached in the store
(`resolved_types`, schema change 70) under a hash of the Unicode-normalised name, the note, the kind and
the taxonomy's version, so a name costs one request ever; a name with no letters or digits is not cached.
Clef is bounded so a slow provider never holds the API's request threads: the shared decision model of
51-decide-cheaply.py (whose budget started here) runs it with at most CLEF_CONCURRENCY calls in flight on their
own threads, a CLEF_DEADLINE_S budget per name, and a breaker that serves the fallback for CLEF_COOLDOWN_S after
CLEF_BREAKER_FAILURES failures in a row; when no slot is free, the fallback answers. Through that module's gate it
also keeps to the day's spend ceiling and the instance's model rate, and writes one decision log line per name.
Without a token, or when Clef fails or says none, a local fallback answers at once: the name's words
against each type's label, description and synonyms, then each family's keywords
(proposal-families.json). Nothing here blocks the app: the fallback always answers, and the token
never leaves the server.
"""
from __future__ import annotations

import hashlib
import json
import logging
import re
import time
import unicodedata
import urllib.error  # noqa: F401 - the tests raise its URLError through this module
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Depends, Request
from starlette.concurrency import run_in_threadpool
from pydantic import BaseModel, Field

from decide_cheaply import TYPES_DAILY_USD, Answer, Decider, Decision, DecisionModel, log_line

logger = logging.getLogger(__name__)
HERE = Path(__file__).resolve().parent
API = "https://api.cloudflare.com/client/v4"
MODEL = "@cf/cloudflare/clef"
CUSTOM = "create-your-own"
OTHER = "other"
# Below this, Clef's pick is not trusted and the fallback answers instead.
MIN_CLEF_CONFIDENCE = 0.2
# The provider's budget: calls in flight at once, seconds per name, failures in a row that open the
# breaker, and how long it stays open. Clef's threads are its own, never the API's request threads.
CLEF_CONCURRENCY = 4
CLEF_DEADLINE_S = 2.0
CLEF_BREAKER_FAILURES = 3
CLEF_COOLDOWN_S = 30.0
clock = time.monotonic  # the breaker's clock (tests move it)

from decide_cheaply import model_admission

router = APIRouter(prefix="/api")


# ── the taxonomy, read from the same files the client reads ──────────────
def slug(label: str) -> str:
    return re.sub(r"^-|-$", "", re.sub(r"[^a-z0-9]+", "-", label.lower()))


@dataclass
class TypeInfo:
    id: str
    label: str
    description: str
    kind: Literal["point", "line"]
    family: str
    synonyms: list[str] = field(default_factory=list)


@dataclass
class Taxonomy:
    types: dict[str, TypeInfo]
    families: dict[str, dict[str, Any]]


def load_taxonomy() -> Taxonomy:
    """City Edit's NYC types and Exit 12N's presets, each with its family and synonyms."""
    nyc = json.loads((HERE / "nyc-proposal-types.json").read_text())["root"]
    fam = json.loads((HERE / "proposal-families.json").read_text())
    raw = [*[v for g in nyc.get("children") or [] for v in g["vote_types"]], *(nyc.get("vote_types") or []), *fam["presets"]]
    family_of = {tid: (f["id"], syn) for f in fam["families"] for tid, syn in f["types"].items()}
    types = {}
    for v in raw:
        tid = slug(v["label"])
        if tid == CUSTOM:
            continue
        family, synonyms = family_of.get(tid, (OTHER, []))
        types[tid] = TypeInfo(tid, v["label"], v["description"], "line" if v["kind"] == "route" else "point", family, list(synonyms))
    return Taxonomy(types, {f["id"]: f for f in fam["families"]})


TAXONOMY = load_taxonomy()


# ── the local fallback ───────────────────────────────────────────────────
STOP = {"a", "an", "the", "and", "or", "of", "for", "to", "in", "on", "at", "with", "some", "more", "new", "add", "here", "this", "that", "is", "be", "it", "we", "i", "our", "my", "please", "want", "would", "like", "need", "make", "put", "place", "near"}


def normalise(text: str) -> str:
    return " ".join(re.findall(r"[a-z0-9]+", text.lower()))


def words(text: str) -> set[str]:
    """Lower-cased words without stop words, each also in its singular (a trailing s dropped)."""
    out = set()
    for w in re.findall(r"[a-z0-9]+", text.lower()):
        if w in STOP:
            continue
        out.add(w)
        if len(w) > 3 and w.endswith("s"):
            out.add(w[:-1])
    return out


@dataclass
class Resolution:
    typeId: str
    familyId: str
    confidence: float
    by: Literal["clef", "fallback"]
    route: bool


def fallback(label: str, note: str, kind: str, tax: Taxonomy = TAXONOMY) -> Resolution:
    """Token overlap: a synonym or label phrase inside the name counts most, then shared words with the label,
    synonyms and description; failing any type, a family keyword picks the family and its first type of the kind."""
    text = normalise(f"{label} {note}")
    have = words(text)
    name_words = words(label)
    best: tuple[float, str] | None = None
    for t in tax.types.values():
        score = 0.0
        for phrase in [t.label.lower(), *t.synonyms]:
            p = normalise(phrase)
            if p and re.search(rf"\b{re.escape(p)}s?\b", text):
                score = max(score, 3.0 + len(p.split()))  # a whole phrase: the longer, the surer
        score += 1.0 * len(have & (words(t.label) | {w for s in t.synonyms for w in words(s)}))
        score += 0.3 * len(have & words(t.description))
        score += 0.5 * len(name_words & (words(t.label) | {w for s in t.synonyms for w in words(s)}))  # the name over the note
        if t.kind == kind:
            score += 0.25
        if score > 0 and (best is None or score > best[0] or (score == best[0] and t.id < best[1])):
            best = (score, t.id)
    route = bool(re.search(r"\b(lane|lanes|route|path|street|corridor|along|greenway|trail|boulevard|avenue)\b", text))
    if best and best[0] >= 1.0:
        t = tax.types[best[1]]
        typ = t if t.kind == kind else first_of(t.family, kind, tax) or t
        return Resolution(typ.id, typ.family, round(min(0.9, best[0] / (best[0] + 2)), 3), "fallback", route)
    for f in tax.families.values():
        if have & {w for k in f["keywords"] for w in words(k)}:
            typ = first_of(f["id"], kind, tax)
            if typ:
                return Resolution(typ.id, f["id"], 0.3, "fallback", route)
    return Resolution(CUSTOM, OTHER, 0.0, "fallback", route)


def first_of(family: str, kind: str, tax: Taxonomy) -> TypeInfo | None:
    """A family's first type of a kind (its first type of any kind when it has none of that kind)."""
    members = [t for t in tax.types.values() if t.family == family]
    order = list(tax.families[family]["types"]) if family in tax.families else []
    members.sort(key=lambda t: order.index(t.id) if t.id in order else len(order))
    return next((t for t in members if t.kind == kind), members[0] if members else None)


# ── Clef (Cloudflare Workers AI), on the shared decision model of 51-decide-cheaply.py ──
class Clef(DecisionModel):
    """The shared model class (its threads, deadline and breaker, carried over from this file) on Clef itself, with
    this resolver's budget; the breaker reads this module's `clock`, so tests can move it."""

    concurrency = CLEF_CONCURRENCY
    deadline_s = CLEF_DEADLINE_S
    breaker_failures = CLEF_BREAKER_FAILURES
    cooldown_s = CLEF_COOLDOWN_S
    label = "RESOLVE"

    def __init__(self, token: str | None = None, account: str | None = None, timeout_s: float = CLEF_DEADLINE_S) -> None:
        super().__init__(token=token, account=account, model=MODEL)
        self.deadline_s = timeout_s

    def now(self) -> float:
        return clock()


def clef_questions(kind: str, tax: Taxonomy = TAXONOMY) -> dict:
    """Which type (of the drawing's kind, each by its label and description, or none) and whether it is a route.
    Every choice carries an explicit none: Clef always returns a distribution and has no abstain."""
    options = {t.id: f"{t.label}: {t.description}" for t in tax.types.values() if t.kind == kind}
    options["none"] = "None of these: something else that is not one of the kinds above."
    return {
        "type": {"type": "choice", "instructions": "Which kind of street proposal is this?", "criteria": options},
        "route": {"type": "noul", "instructions": "Is this a change along a stretch of street or path (a route), rather than something at one spot?",
                  "criteria": {"true": "It runs along a street or path between two places, like a lane, a path or a corridor.",
                               "false": "It is a thing or a change at one spot: an object, a corner, a crossing, a small area."}},
    }


def clef_state(label: str, note: str) -> str:
    parts = [f"NAME:\n{label}"]
    if note.strip():
        parts.append(f"NOTE:\n{note.strip()}")
    parts.insert(0, "PLACE:\nThe Henry Hudson Parkway exit 12N easement by Riverside Park, Manhattan: people propose what to put on the street.")
    return "\n\n".join(parts)


def read_decision(d: Decision, tax: Taxonomy = TAXONOMY) -> Resolution | None:
    if not d.ok:
        return None
    try:
        choice = d.choice("type")
        p = d.prob("type", choice) if choice else None
        route = float(d.yes("route") or 0.0) >= 0.5
        if not choice or choice == "none" or p is None or float(p) < MIN_CLEF_CONFIDENCE:
            return None
        t = tax.types[choice]
        return Resolution(t.id, t.family, round(float(p), 3), "clef", route)
    except (TypeError, ValueError, KeyError, AttributeError):
        return None


async def ask_clef(gate: Decider, label: str, note: str, kind: str, tax: Taxonomy = TAXONOMY) -> tuple[Resolution | None, Decision]:
    """Clef through the shared gate: its budget, the day's ceiling and the instance's rate, its spend counted."""
    d = await gate.ask_model(clef_state(label, note), clef_questions(kind, tax))
    return read_decision(d, tax), d


# ── the cache (schema change 70) ─────────────────────────────────────────
def key_text(text: str) -> str:
    """NFKC, case-folded, every run of Unicode letters and digits kept, the rest a single space."""
    return " ".join(re.findall(r"[^\W_]+", unicodedata.normalize("NFKC", text).casefold()))


def taxonomy_version(tax: Taxonomy = TAXONOMY) -> str:
    """Everything Clef is shown or that shapes a cached answer: change any of it and old answers stop matching."""
    seen = [MODEL, MIN_CLEF_CONFIDENCE, clef_questions("point", tax), clef_questions("line", tax),
            sorted((t.id, t.family) for t in tax.types.values())]
    return hashlib.sha256(json.dumps(seen, sort_keys=True).encode()).hexdigest()[:16]


TAXONOMY_VERSION = taxonomy_version()


def cache_key(label: str, note: str, kind: str) -> str | None:
    """A hash of the normalised name and note, the kind and the taxonomy's version; None (do not cache)
    when the name has no letters or digits at all, so no empty key can stand for every such name."""
    name = key_text(label)
    if not name:
        return None
    digest = hashlib.sha256(json.dumps([TAXONOMY_VERSION, kind, name, key_text(note)], ensure_ascii=False).encode()).hexdigest()
    return f"v2:{kind}:{digest}"


def cached(store: Any, key: str) -> Resolution | None:
    with store._tx() as cur:
        cur.execute(store._q("SELECT type_id, family_id, confidence, route FROM resolved_types WHERE label_key = ?"), (key,))
        r = cur.fetchone()
    if r is None:
        return None
    r = dict(r)
    return Resolution(r["type_id"], r["family_id"], float(r["confidence"]), "clef", bool(r["route"]))


def remember(store: Any, key: str, r: Resolution) -> None:
    with store._tx() as cur:
        cur.execute(store._q(
            "INSERT INTO resolved_types (label_key, type_id, family_id, confidence, route, resolved_at) VALUES (?,?,?,?,?,?)"
            " ON CONFLICT(label_key) DO UPDATE SET type_id=excluded.type_id, family_id=excluded.family_id,"
            " confidence=excluded.confidence, route=excluded.route, resolved_at=excluded.resolved_at"),
            (key, r.typeId, r.familyId, r.confidence, int(r.route), int(time.time() * 1000)))


# ── the route ────────────────────────────────────────────────────────────
class ResolveIn(BaseModel):
    label: str = Field(min_length=1, max_length=60)
    note: str = Field(default="", max_length=500)
    kind: Literal["point", "line"] = "point"


class ResolveOut(BaseModel):
    """What 12-group-the-types.ts's resolveType parses."""
    typeId: str
    familyId: str
    confidence: float
    by: Literal["clef", "fallback"]
    route: bool


async def resolve(store: Any, clef: Clef, label: str, note: str, kind: str, gate: Decider | None = None) -> tuple[Resolution, Answer]:
    """Cache, then Clef within its budget (cached when it answers), else the fallback (not cached: it is
    instant and a token may come later). Without a token this is the fallback alone, as before. The second value
    is what the decision log line reports."""
    if clef.configured:
        key = cache_key(label, note, kind)
        if key:
            hit = await run_in_threadpool(cached, store, key)
            if hit:
                return hit, Answer(hit.typeId, hit.confidence, "model", cached=True)
        r, d = await ask_clef(gate or Decider(store, clef, daily_usd=TYPES_DAILY_USD, bucket="types"), label, note, kind)
        if r:
            if key:
                await run_in_threadpool(remember, store, key, r)
            return r, Answer(r.typeId, r.confidence, "model", tokens=d.input_tokens, usd=d.usd)
    r = fallback(label, note, kind)
    return r, Answer(r.typeId, r.confidence, "fallback")


@router.post("/resolve-type", response_model=ResolveOut, dependencies=[Depends(model_admission)])
async def resolve_type(body: ResolveIn, request: Request) -> dict:
    """Async, so a resolution waiting on Clef holds no request thread: /api/health and the votes never queue behind it."""
    state = request.app.state
    clef = getattr(state, "clef", None)
    if clef is None:
        clef = state.clef = Clef()
    gate = getattr(state, "type_gate", None)
    if gate is None or gate.model is not clef:
        gate = state.type_gate = Decider(state.store, clef, daily_usd=TYPES_DAILY_USD, bucket="types")
    started = time.perf_counter()
    r, a = await resolve(state.store, clef, body.label, body.note, body.kind, gate)
    log_line("exit12n-types", body.kind, a, (time.perf_counter() - started) * 1000, 2)
    return r.__dict__
