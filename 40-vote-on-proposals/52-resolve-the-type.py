"""Resolve a create-your-own name to a proposal type: POST /api/resolve-type {label, note, kind}
→ {typeId, familyId, confidence, by, route}.

With CLOUDFLARE_API_TOKEN (and CLOUDFLARE_ACCOUNT_ID) set, it asks Clef, Cloudflare's decision model
on Workers AI (@cf/cloudflare/clef, as City Edit's server/decisions/client.py does; see BORROWED.md):
one choice question (which of the types of that kind, each with its description, or none of them) and
one yes/no (is this a route along a street rather than a spot). Clef's answers are cached in the store
(`resolved_types`, schema change 70) under a hash of the Unicode-normalised name, the note, the kind and
the taxonomy's version, so a name costs one request ever; a name with no letters or digits is not cached.
Clef is bounded so a slow provider never holds the API's request threads: at most CLEF_CONCURRENCY calls
in flight on their own threads, a CLEF_DEADLINE_S budget per name, and a breaker that serves the fallback
for CLEF_COOLDOWN_S after CLEF_BREAKER_FAILURES failures in a row; when no slot is free, the fallback answers.
Without a token, or when Clef fails or says none, a local fallback answers at once: the name's words
against each type's label, description and synonyms, then each family's keywords
(proposal-families.json). Nothing here blocks the app: the fallback always answers, and the token
never leaves the server.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import re
import threading
import time
import unicodedata
import urllib.error
import urllib.request
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Request
from starlette.concurrency import run_in_threadpool
from pydantic import BaseModel, Field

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


# ── Clef (Cloudflare Workers AI), borrowed from City Edit's decision client ──
@dataclass
class Decision:
    answers: dict = field(default_factory=dict)
    ok: bool = True
    error: str = ""
    input_tokens: int = 0

    def choice(self, qid: str) -> str | None:
        a = self.answers.get(qid)
        return a.get("choice") if a else None

    def prob(self, qid: str, option: str) -> float | None:
        a = self.answers.get(qid)
        return (a.get("probabilities") or {}).get(option) if a else None

    def yes(self, qid: str) -> float | None:
        a = self.answers.get(qid)
        return a.get("noul") if a else None


class Clef:
    """One forward pass scores every option of every question. Never raises: a failure is a Decision with ok=False."""

    def __init__(self, token: str | None = None, account: str | None = None, timeout_s: float = CLEF_DEADLINE_S) -> None:
        self.token = token if token is not None else os.environ.get("CLOUDFLARE_API_TOKEN") or None
        self.account = account if account is not None else os.environ.get("CLOUDFLARE_ACCOUNT_ID") or None
        self.timeout_s = timeout_s
        self._slots = threading.BoundedSemaphore(CLEF_CONCURRENCY)
        self._pool: ThreadPoolExecutor | None = None
        self._lock = threading.Lock()
        self._failures = 0
        self._open_until = 0.0

    @property
    def configured(self) -> bool:
        return bool(self.token)

    def _call(self, method: str, url: str, body: dict | None = None) -> dict:
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(url, data=data, method=method, headers={"Authorization": f"Bearer {self.token}", "Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=self.timeout_s) as r:
            return json.loads(r.read())

    def decide(self, state: str, questions: dict) -> Decision:
        if not self.configured:
            return Decision(ok=False, error="decision model not configured")
        try:
            if not self.account:
                rows = self._call("GET", f"{API}/accounts").get("result") or []
                self.account = rows[0]["id"] if rows else None
            res = self._call("POST", f"{API}/accounts/{self.account}/ai/run/{MODEL}", {"state": state, "questions": questions}).get("result") or {}
        except (urllib.error.URLError, OSError, ValueError, KeyError, IndexError, TypeError, AttributeError) as e:
            logger.warning(f"[RESOLVE] clef failed: {e}")
            return Decision(ok=False, error=str(e))
        try:
            answers = res.get("answers") or {}
            for qid, q in questions.items():
                a = answers.get(qid)
                if not isinstance(a, dict) or (q["type"] == "choice" and a.get("choice") not in q["criteria"]):
                    return Decision(ok=False, error=f"{qid}: no valid answer")
            return Decision(answers=answers, input_tokens=(res.get("usage") or {}).get("input_tokens", 0))
        except (AttributeError, TypeError) as e:
            logger.warning(f"[RESOLVE] clef answered in a shape it should not: {e}")
            return Decision(ok=False, error=str(e))

    # ── the budget: bounded threads, a deadline and a breaker ──
    def _record(self, ok: bool) -> None:
        with self._lock:
            if ok:
                self._failures = 0
                return
            self._failures += 1
            if self._failures >= CLEF_BREAKER_FAILURES:
                self._open_until = clock() + CLEF_COOLDOWN_S
                logger.warning(f"[RESOLVE] clef breaker open for {CLEF_COOLDOWN_S:.0f}s after {self._failures} failures")

    def _start(self, state: str, questions: dict) -> Future | None:
        """Start a decision on Clef's own threads, or None when the breaker is open or every slot is busy."""
        with self._lock:
            if clock() < self._open_until:
                return None
            if self._pool is None:
                self._pool = ThreadPoolExecutor(CLEF_CONCURRENCY, thread_name_prefix="clef")
        if not self._slots.acquire(blocking=False):
            return None
        try:
            fut = self._pool.submit(self.decide, state, questions)
        except RuntimeError:
            self._slots.release()
            return None
        fut.timed_out = False  # type: ignore[attr-defined]

        def done(f: Future) -> None:
            self._slots.release()  # the slot is held until the call really ends, so stalls stay bounded
            if not getattr(f, "timed_out", False):
                self._record(not f.exception() and f.result().ok)

        fut.add_done_callback(done)
        return fut

    async def decide_within_budget(self, state: str, questions: dict) -> Decision:
        """decide(), but never longer than the deadline and never more than CLEF_CONCURRENCY at once."""
        fut = self._start(state, questions)
        if fut is None:
            return Decision(ok=False, error="clef busy or cooling")
        try:
            return await asyncio.wait_for(asyncio.wrap_future(fut), CLEF_DEADLINE_S)
        except asyncio.TimeoutError:
            fut.timed_out = True  # type: ignore[attr-defined]
            self._record(False)
            logger.warning(f"[RESOLVE] clef over its {CLEF_DEADLINE_S}s budget")
            return Decision(ok=False, error="deadline")
        except Exception as e:  # decide() never raises; this keeps the promise if it ever does
            logger.warning(f"[RESOLVE] clef raised: {e!r}")
            return Decision(ok=False, error=str(e))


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


async def ask_clef(clef: Clef, label: str, note: str, kind: str, tax: Taxonomy = TAXONOMY) -> Resolution | None:
    return read_decision(await clef.decide_within_budget(clef_state(label, note), clef_questions(kind, tax)), tax)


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


async def resolve(store: Any, clef: Clef, label: str, note: str, kind: str) -> Resolution:
    """Cache, then Clef within its budget (cached when it answers), else the fallback (not cached: it is
    instant and a token may come later). Without a token this is the fallback alone, as before."""
    if clef.configured:
        key = cache_key(label, note, kind)
        if key:
            hit = await run_in_threadpool(cached, store, key)
            if hit:
                return hit
        r = await ask_clef(clef, label, note, kind)
        if r:
            if key:
                await run_in_threadpool(remember, store, key, r)
            return r
    return fallback(label, note, kind)


@router.post("/resolve-type", response_model=ResolveOut)
async def resolve_type(body: ResolveIn, request: Request) -> dict:
    """Async, so a resolution waiting on Clef holds no request thread: /api/health and the votes never queue behind it."""
    clef = getattr(request.app.state, "clef", None)
    if clef is None:
        clef = request.app.state.clef = Clef()
    return (await resolve(request.app.state.store, clef, body.label, body.note, body.kind)).__dict__
