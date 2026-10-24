"""Resolve a create-your-own name to a proposal type: POST /api/resolve-type {label, note, kind}
→ {typeId, familyId, confidence, by, route}.

With CLOUDFLARE_API_TOKEN (and CLOUDFLARE_ACCOUNT_ID) set, it asks Clef, Cloudflare's decision model
on Workers AI (@cf/cloudflare/clef, as City Edit's server/decisions/client.py does; see BORROWED.md):
one choice question (which of the types of that kind, each with its description, or none of them) and
one yes/no (is this a route along a street rather than a spot). Clef's answers are cached by the
normalised name in the store (`resolved_types`, schema change 70), so a name costs one request ever.
Without a token, or when Clef fails or says none, a local fallback answers at once: the name's words
against each type's label, description and synonyms, then each family's keywords
(proposal-families.json). Nothing here blocks the app: the fallback always answers, and the token
never leaves the server.
"""
from __future__ import annotations

import json
import logging
import os
import re
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

logger = logging.getLogger(__name__)
HERE = Path(__file__).resolve().parent
API = "https://api.cloudflare.com/client/v4"
MODEL = "@cf/cloudflare/clef"
CUSTOM = "create-your-own"
OTHER = "other"
# Below this, Clef's pick is not trusted and the fallback answers instead.
MIN_CLEF_CONFIDENCE = 0.2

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

    def __init__(self, token: str | None = None, account: str | None = None, timeout_s: float = 8.0) -> None:
        self.token = token if token is not None else os.environ.get("CLOUDFLARE_API_TOKEN") or None
        self.account = account if account is not None else os.environ.get("CLOUDFLARE_ACCOUNT_ID") or None
        self.timeout_s = timeout_s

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
        except (urllib.error.URLError, TimeoutError, ValueError, KeyError, IndexError) as e:
            logger.warning(f"[RESOLVE] clef failed: {e}")
            return Decision(ok=False, error=str(e))
        answers = res.get("answers") or {}
        for qid, q in questions.items():
            a = answers.get(qid)
            if a is None or (q["type"] == "choice" and a.get("choice") not in q["criteria"]):
                return Decision(ok=False, error=f"{qid}: no valid answer")
        return Decision(answers=answers, input_tokens=(res.get("usage") or {}).get("input_tokens", 0))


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


def ask_clef(clef: Clef, label: str, note: str, kind: str, tax: Taxonomy = TAXONOMY) -> Resolution | None:
    d = clef.decide(clef_state(label, note), clef_questions(kind, tax))
    if not d.ok:
        return None
    choice = d.choice("type")
    p = d.prob("type", choice) if choice else None
    route = (d.yes("route") or 0.0) >= 0.5
    if not choice or choice == "none" or p is None or p < MIN_CLEF_CONFIDENCE:
        return None
    t = tax.types[choice]
    return Resolution(t.id, t.family, round(float(p), 3), "clef", route)


# ── the cache (schema change 70) ─────────────────────────────────────────
def cache_key(label: str, kind: str) -> str:
    return f"{kind}:{normalise(label)}"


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


def resolve(store: Any, clef: Clef, label: str, note: str, kind: str) -> Resolution:
    """Cache, then Clef (cached when it answers), else the fallback (not cached: it is instant and a token may come later)."""
    key = cache_key(label, kind)
    if clef.configured:
        hit = cached(store, key)
        if hit:
            return hit
        r = ask_clef(clef, label, note, kind)
        if r:
            remember(store, key, r)
            return r
    return fallback(label, note, kind)


@router.post("/resolve-type", response_model=ResolveOut)
def resolve_type(body: ResolveIn, request: Request) -> dict:
    clef = getattr(request.app.state, "clef", None)
    if clef is None:
        clef = request.app.state.clef = Clef()
    return resolve(request.app.state.store, clef, body.label, body.note, body.kind).__dict__
