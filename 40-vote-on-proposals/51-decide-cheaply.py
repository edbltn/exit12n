"""One cheap decision endpoint for every Spherical Harmonics app: POST /api/decide
{app, question, kind: "choice" | "yesno" | "action", choices: [{id, label, description?, keywords?}], context?}
→ {choice | answer | action, confidence, by, cached}.

The cheap path comes first and the model last (a cascade, after FrugalGPT and the cache-then-student papers in
38's voice-research.md): the question is normalised (NFKC, case-folded, apostrophes dropped), looked up in an exact
cache keyed on the app, the kind, the normalised question and context and a version of the choices, then matched
locally against each choice's label, keywords and description (whole phrases, the same phrase with its spaces gone
for a misheard "basket ball", shared words, near-spellings; a phrase after "not" or "don't" counts for little). Only
when the local match is unsure is the model asked: Clef on Cloudflare Workers AI (DECIDE_MODEL, clef-flash by
default), one choice or yes/no question with an explicit "none". A model answer is kept in the store (`decisions`,
schema change 97), so a question costs one request ever; a local or fallback answer is not kept (it is free to
recompute, and the model may answer later). `by` says which path answered: cache answers keep the model's `by` and
say `cached: true`.

The model is bounded the way 52-resolve-the-type.py bounded Clef (that resolver now runs on this class): a few calls
in flight on their own threads, a deadline per call, a breaker that rests the model after failures in a row; and,
new here, a hard daily ceiling in dollars (DECIDE_DAILY_USD, $0.08; the type resolver has its own,
DECIDE_TYPES_DAILY_USD, $0.03; kept per UTC day in `decision_spend` so every instance shares it, reserved before each call) past which only the fallback answers, a per-server request limit (429, for the servers that send whole requests;
a page is not limited by its network address) and a per-instance limit on model
calls a minute (past it, the fallback answers). Without CLOUDFLARE_API_TOKEN the fallback always answers: the local
match's best guess when it has one, else null.

Callers: a browser page whose Origin the API allows (EXIT12N_ALLOWED_ORIGINS, any localhost port by default), or a
server sending DECIDE_SHARED_SECRET in X-Decide-Key. The token never leaves the server. Each decision writes one
JSON line to the `exit12n.decide` logger: app, kind, by, cached, ms, tokens, usd, choices; never what was said.
"""
from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import logging
import os
import re
import threading
import time
import unicodedata
import urllib.error
import urllib.request
from collections import OrderedDict, deque
from concurrent.futures import Future, ThreadPoolExecutor
from contextvars import ContextVar
from dataclasses import dataclass, field
from datetime import datetime, timezone
from difflib import SequenceMatcher
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field, model_validator
from starlette.concurrency import run_in_threadpool

from find_the_kind_said import resolve as resolve_kind, shortlist as kinds_shortlist

logger = logging.getLogger(__name__)
decisions_log = logging.getLogger("exit12n.decide")
if not decisions_log.handlers:  # one line per decision on stdout, whatever the root logger's level (Cloud Run reads stdout)
    _h = logging.StreamHandler()
    _h.setFormatter(logging.Formatter("%(message)s"))
    decisions_log.addHandler(_h)
    decisions_log.setLevel(logging.INFO)
    decisions_log.propagate = False

API = "https://api.cloudflare.com/client/v4"
# Dollars per million input tokens on Workers AI (output tokens are not charged), from the pricing page on 2026-11-10.
USD_PER_M_INPUT = {"@cf/cloudflare/clef": 0.24, "@cf/cloudflare/clef-flash": 0.038, "@cf/cloudflare/clef-omni": 0.15}
DEFAULT_MODEL = os.environ.get("DECIDE_MODEL", "@cf/cloudflare/clef-flash")
# 10,000 Neurons a day are free on Workers AI ($0.11 at $0.011 per 1,000); stay under it by default.
# The voice endpoint's and the type resolver's ceilings together stay under it ($0.08 + $0.03).
DAILY_USD = float(os.environ.get("DECIDE_DAILY_USD", "0.08"))
TYPES_DAILY_USD = float(os.environ.get("DECIDE_TYPES_DAILY_USD", "0.03"))
PER_CLIENT_PER_MIN = int(os.environ.get("DECIDE_PER_CLIENT_PER_MIN", "30"))
MODEL_PER_MIN = int(os.environ.get("DECIDE_MODEL_PER_MIN", "60"))
SHARED_SECRET = os.environ.get("DECIDE_SHARED_SECRET", "")
CACHE_TTL_S = 3600
HTTP_PROMPT_BYTES = 128 * 1024
MODEL_PROMPT_BYTES = 64 * 1024
CALLER_DAILY_USD = 0.008
CALLER_CALLS_PER_DAY = 100
NETWORK_CALLS_PER_DAY = 30
NETWORK_DAILY_USD = 0.01
# Trusted Python callers may use the gate directly. Every HTTP model route sets this dependency explicitly.
MODEL_CALLER: ContextVar[str | None] = ContextVar("exit12n.model_caller", default="internal")
ALLOWED_ORIGINS = [o.strip() for o in os.environ.get("EXIT12N_ALLOWED_ORIGINS", "").split(",") if o.strip()]
LOCALHOST = r"https?://(localhost|127\.0\.0\.1)(:\d+)?"
# Below this the model's pick is not trusted: the answer is null.
MIN_MODEL_CONFIDENCE = 0.35
# A local match answers alone when its best choice has a whole phrase (score >= LOCAL_SURE) and leads the next by LOCAL_LEAD.
LOCAL_SURE = 3.0
LOCAL_LEAD = 1.0
# The fallback offers the local guess only with at least one shared word.
FALLBACK_MIN = 1.0

router = APIRouter(prefix="/api")


# ── normalising ──────────────────────────────────────────────────────────
STOP = {"a", "an", "the", "and", "or", "of", "for", "to", "in", "on", "at", "with", "some", "is", "be", "it", "its", "we",
        "i", "im", "our", "my", "me", "please", "would", "could", "can", "you", "let", "lets", "um", "uh", "just", "that",
        "this", "these", "those", "there", "here", "now", "so", "oh", "okay", "hey", "go", "get", "one", "want", "like"}
NEGATORS = {"not", "dont", "no", "never", "isnt", "doesnt", "wont", "cant", "nothing"}
FILLER = " (?:(?:a|an|the|some|another|more|new|of|for|me|us) )*"


def key_text(text: str) -> str:
    """NFKC, case-folded, apostrophes dropped (don't → dont), every run of letters and digits kept, the rest one space."""
    t = unicodedata.normalize("NFKC", text).casefold().replace("'", "").replace("’", "")
    return " ".join(re.findall(r"[^\W_]+", t))


def stem(w: str) -> str:
    return w[:-1] if len(w) > 3 and w.endswith("s") and not w.endswith("ss") else w


def content_words(text: str) -> list[str]:
    return [stem(w) for w in key_text(text).split() if w not in STOP]


# ── the local match ──────────────────────────────────────────────────────
@dataclass
class Choice:
    id: str
    label: str
    description: str = ""
    keywords: list[str] = field(default_factory=list)


@dataclass
class Prepared:
    """A choice's phrases and words, worked out once per choices version (the matcher runs per utterance)."""
    choice: Choice
    phrases: list[tuple[re.Pattern, float, str, frozenset]]  # pattern, weight, squeezed phrase, the phrase's own negators
    named: frozenset
    described: frozenset


def prepare(c: Choice) -> Prepared:
    phrases = []
    for phrase in [c.label, *c.keywords]:
        p = key_text(phrase)
        if not p:
            continue
        # "add basketball court" stands in "add a new basketball court": small words may come between the phrase's words
        pattern = re.compile(rf"(?:^| )({FILLER.join(re.escape(w) for w in p.split())})s?(?: |$)")
        phrases.append((pattern, 3.0 + len(p.split()), p.replace(" ", ""), frozenset(NEGATORS & set(p.split()))))
    named = frozenset(w for p in [c.label, *c.keywords] for w in content_words(p))
    return Prepared(c, phrases, named, frozenset(content_words(c.description)) - named)


def phrase_hit(pc: Prepared, text: str, squeezed_text: str) -> float:
    """3 + the phrase's words when one of the choice's phrases stands whole in the text (a plural allowed), the same
    for its spaces gone (8 letters or more: "basket ball" is "basketball"), a quarter of that after a negator; else 0."""
    best = 0.0
    for pattern, weight, squeezed, own_negators in pc.phrases:
        if weight <= best:
            continue
        m = pattern.search(text)
        if m:
            before = set(text[: m.start(1)].split()[-2:])
            negated = bool(NEGATORS & before) and not own_negators
            best = max(best, weight * (0.25 if negated else 1.0))
        elif len(squeezed) >= 8 and squeezed in squeezed_text:
            best = max(best, weight)
    return best


def near(a: str, b: str) -> bool:
    return len(a) >= 5 and len(b) >= 5 and a[0] == b[0] and abs(len(a) - len(b)) <= 2 and SequenceMatcher(None, a, b).ratio() >= 0.8


def score_choice(pc: Prepared, text: str, squeezed_text: str, have: set[str]) -> float:
    s = phrase_hit(pc, text, squeezed_text)
    exact = have & pc.named
    s += 1.0 * len(exact)
    if have - exact:
        s += 0.7 * sum(1 for w in have - exact if any(near(w, n) for n in pc.named - exact))
    s += 0.3 * len(have & pc.described)
    return s


@dataclass
class Local:
    best: Choice | None
    score: float
    lead: float

    @property
    def sure(self) -> bool:
        return self.best is not None and self.score >= LOCAL_SURE and self.lead >= LOCAL_LEAD

    @property
    def confidence(self) -> float:
        if not self.best or self.score <= 0:
            return 0.0
        if self.sure:
            return round(min(0.95, max(0.6, 0.95 * self.lead / self.score)), 3)
        return round(min(0.5, self.score / (self.score + 3)), 3)


_prepared: OrderedDict[str, list[Prepared]] = OrderedDict()


def prepared(choices: list[Choice]) -> list[Prepared]:
    v = choices_version(choices)
    hit = _prepared.get(v)
    if hit is None:
        hit = _prepared[v] = [prepare(c) for c in choices]
        while len(_prepared) > 64:
            _prepared.popitem(last=False)
    return hit


def match_locally(question: str, choices: list[Choice]) -> Local:
    text = key_text(question)
    squeezed = text.replace(" ", "")
    have = set(content_words(question))
    scored = sorted(((score_choice(pc, text, squeezed, have), i) for i, pc in enumerate(prepared(choices))), key=lambda t: (-t[0], t[1]))
    if not scored or scored[0][0] <= 0:
        return Local(None, 0.0, 0.0)
    top, i = scored[0]
    second = scored[1][0] if len(scored) > 1 else 0.0
    return Local(choices[i], top, top - second)


YES = {"yes", "yeah", "yep", "yup", "sure", "ok", "okay", "confirm", "correct", "do it", "go ahead", "please do", "absolutely", "definitely"}
NO = {"no", "nope", "nah", "cancel", "stop", "dont", "never mind", "nevermind", "not now", "wrong"}


# ── the kind said outright (the voice index of kinds, 58) ────────────────
# A kind the index names whole (its score at least this, unambiguous, no "remove" or "move"), among the kinds the page
# offers as "add:<kind>" choices, and asked for (a word for adding, or the line opening with the kind's name: "a bike path
# running the whole length") is answered locally: the model is not asked to guess it among a hundred choices (Eric, 11/22).
KIND_SURE = 0.5
ADDING_WORDS = re.compile(r"\b(?:add|put|new|build|place|plant|install|want|need|more|another|could use|should have|wish|id like|would like|create|make|draw|get|give us)\b")
NOT_A_REQUEST = re.compile(r"^(?:please )?(?:show|find|where|go|take|hide|what|which|how|is|are|remove|delete|move|vote|turn|fly|zoom|open)\b")


def kind_said(question: str, choices: list[Choice]) -> Answer | None:
    adds = {c.id[4:] for c in choices if c.id.startswith("add:")}
    text = key_text(question)
    if not adds or not text or NOT_A_REQUEST.match(text):
        return None
    found = resolve_kind(question, limit=2, only=adds)
    if not found:
        return None
    m = found[0]
    if m.score < KIND_SURE or m.ambiguous or m.change or m.id not in adds:
        return None
    said = key_text(m.said)
    opens = bool(said) and re.match(r"^(?:(?:a|an|the|another|some|more|new|one)\s+)*" + re.escape(said) + r"\b", text)
    if not (ADDING_WORDS.search(text) or opens):
        return None
    return Answer(f"add:{m.id}", round(min(0.95, max(0.6, m.score)), 3), "local")


def yes_or_no_locally(question: str) -> bool | None:
    t = f" {key_text(question)} "
    y = any(f" {w} " in t for w in YES)
    n = any(f" {w} " in t for w in NO)
    return y if y != n else None


# ── the model (Clef on Workers AI), with its budget ─────────────────────
@dataclass
class Decision:
    answers: dict = field(default_factory=dict)
    ok: bool = True
    error: str = ""
    input_tokens: int = 0
    usd: float = 0.0

    def choice(self, qid: str) -> str | None:
        a = self.answers.get(qid)
        return a.get("choice") if a else None

    def prob(self, qid: str, option: str) -> float | None:
        a = self.answers.get(qid)
        return (a.get("probabilities") or {}).get(option) if a else None

    def yes(self, qid: str) -> float | None:
        a = self.answers.get(qid)
        return a.get("noul") if a else None


class DecisionModel:
    """One forward pass scores every option of every question. Never raises: a failure is a Decision with ok=False.
    At most `concurrency` calls in flight on its own threads, `deadline_s` per call, and a breaker that serves nothing
    for `cooldown_s` after `breaker_failures` failures in a row. Tests replace `_call` and `now`."""

    concurrency = 4
    deadline_s = 2.0
    breaker_failures = 3
    cooldown_s = 30.0
    label = "DECIDE"

    def __init__(self, token: str | None = None, account: str | None = None, model: str | None = None) -> None:
        self.token = token if token is not None else os.environ.get("CLOUDFLARE_API_TOKEN") or None
        self.account = account if account is not None else os.environ.get("CLOUDFLARE_ACCOUNT_ID") or None
        self.model = model or DEFAULT_MODEL
        self._slots = threading.BoundedSemaphore(self.concurrency)
        self._pool: ThreadPoolExecutor | None = None
        self._lock = threading.Lock()
        self._failures = 0
        self._open_until = 0.0

    def now(self) -> float:
        return time.monotonic()

    @property
    def configured(self) -> bool:
        return bool(self.token)

    def usd_for(self, tokens: int) -> float:
        return tokens * USD_PER_M_INPUT.get(self.model, 0.24) / 1e6

    def _call(self, method: str, url: str, body: dict | None = None) -> dict:
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(url, data=data, method=method, headers={"Authorization": f"Bearer {self.token}", "Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=self.deadline_s) as r:
            return json.loads(r.read())

    def decide(self, state: str, questions: dict) -> Decision:
        if not self.configured:
            return Decision(ok=False, error="decision model not configured")
        try:
            if not self.account:
                rows = self._call("GET", f"{API}/accounts").get("result") or []
                self.account = rows[0]["id"] if rows else None
            res = self._call("POST", f"{API}/accounts/{self.account}/ai/run/{self.model}", {"state": state, "questions": questions}).get("result") or {}
        except (urllib.error.URLError, OSError, ValueError, KeyError, IndexError, TypeError, AttributeError) as e:
            logger.warning(f"[{self.label}] model failed: {e}")
            return Decision(ok=False, error=str(e))
        try:
            answers = res.get("answers") or {}
            for qid, q in questions.items():
                a = answers.get(qid)
                if not isinstance(a, dict) or (q["type"] == "choice" and a.get("choice") not in q["criteria"]):
                    return Decision(ok=False, error=f"{qid}: no valid answer")
            tokens = int((res.get("usage") or {}).get("input_tokens", 0) or 0)
            return Decision(answers=answers, input_tokens=tokens, usd=self.usd_for(tokens))
        except (AttributeError, TypeError, ValueError) as e:
            logger.warning(f"[{self.label}] model answered in a shape it should not: {e}")
            return Decision(ok=False, error=str(e))

    def _record(self, ok: bool) -> None:
        with self._lock:
            if ok:
                self._failures = 0
                return
            self._failures += 1
            if self._failures >= self.breaker_failures:
                self._open_until = self.now() + self.cooldown_s
                logger.warning(f"[{self.label}] breaker open for {self.cooldown_s:.0f}s after {self._failures} failures")

    def _start(self, state: str, questions: dict) -> Future | None:
        """Start a decision on the model's own threads, or None when the breaker is open or every slot is busy."""
        with self._lock:
            if self.now() < self._open_until:
                return None
            if self._pool is None:
                self._pool = ThreadPoolExecutor(self.concurrency, thread_name_prefix=self.label.lower())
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
        """decide(), but never longer than the deadline and never more than `concurrency` at once."""
        fut = self._start(state, questions)
        if fut is None:
            return Decision(ok=False, error="model busy or cooling")
        try:
            return await asyncio.wait_for(asyncio.wrap_future(fut), self.deadline_s)
        except asyncio.TimeoutError:
            fut.timed_out = True  # type: ignore[attr-defined]
            self._record(False)
            logger.warning(f"[{self.label}] model over its {self.deadline_s}s budget")
            return Decision(ok=False, error="deadline")
        except Exception as e:  # decide() never raises; this keeps the promise if it ever does
            logger.warning(f"[{self.label}] model raised: {e!r}")
            return Decision(ok=False, error=str(e))


# ── the store: the cache and the day's spend ────────────────────────────
def today() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def day_key(bucket: str = "") -> str:
    """Today's row in decision_spend: the endpoint's, or another gate's (the type resolver's is "types")."""
    return f"{today()}:{bucket}" if bucket else today()


def spent_today(store: Any, bucket: str = "") -> float:
    with store._tx() as cur:
        cur.execute(store._q("SELECT usd FROM decision_spend WHERE day = ?"), (day_key(bucket),))
        r = cur.fetchone()
    return float(dict(r)["usd"]) if r else 0.0


def charge(store: Any, usd: float, calls: int = 1, bucket: str = "") -> float:
    """Add to today's spend and return the new total (one statement, so instances sharing a database add up)."""
    with store._tx(write=True) as cur:
        cur.execute(store._q("INSERT INTO decision_spend (day, usd, calls) VALUES (?, ?, ?) ON CONFLICT(day) DO UPDATE"
                             " SET usd = decision_spend.usd + excluded.usd, calls = decision_spend.calls + excluded.calls RETURNING usd"),
                    (day_key(bucket), usd, calls))
        r = cur.fetchone()
    return float(dict(r)["usd"])


def reserve_caller(store: Any, bucket: str, usd: float, network: bool = False) -> bool:
    """One account's model budget across endpoints, days, instances and restarts; atomically reserve before billing."""
    with store._tx(write=True) as cur:
        cur.execute(store._q("INSERT INTO decision_spend(day,usd,calls) VALUES (?,0,0) ON CONFLICT(day) DO NOTHING"), (day_key(bucket),))
        cur.execute(store._q("UPDATE decision_spend SET usd=usd+?,calls=calls+1 WHERE day=? AND usd+?<=? AND calls<?"),
                    (usd, day_key(bucket), usd, NETWORK_DAILY_USD if network else CALLER_DAILY_USD,
                     NETWORK_CALLS_PER_DAY if network else CALLER_CALLS_PER_DAY))
        return cur.rowcount == 1


def cached(store: Any, key: str) -> tuple[Any, float] | None:
    with store._tx() as cur:
        cur.execute(store._q("SELECT answer, confidence FROM decisions WHERE decision_key = ? AND decided_at > ?"),
                    (key, int((time.time() - CACHE_TTL_S) * 1000)))
        r = cur.fetchone()
    if r is None:
        return None
    r = dict(r)
    return json.loads(r["answer"]), float(r["confidence"])


def remember(store: Any, key: str, app: str, answer: Any, confidence: float) -> None:
    with store._tx(write=True) as cur:
        cur.execute(store._q("DELETE FROM decisions WHERE decided_at <= ?"), (int((time.time() - CACHE_TTL_S) * 1000),))
        cur.execute(store._q(
            "INSERT INTO decisions (decision_key, app, answer, confidence, decided_at) VALUES (?,?,?,?,?)"
            " ON CONFLICT(decision_key) DO UPDATE SET answer=excluded.answer, confidence=excluded.confidence, decided_at=excluded.decided_at"),
            (key, app, json.dumps(answer), confidence, int(time.time() * 1000)))


# ── the pipeline ─────────────────────────────────────────────────────────
Kind = Literal["choice", "yesno", "action"]
By = Literal["cache", "local", "model", "fallback"]


@dataclass
class Answer:
    value: Any  # a choice id, True/False, or None
    confidence: float
    by: By
    cached: bool = False
    tokens: int = 0
    usd: float = 0.0


def choices_version(choices: list[Choice]) -> str:
    return hashlib.sha256(json.dumps([[c.id, c.label, c.description, c.keywords] for c in choices], ensure_ascii=False).encode()).hexdigest()[:16]


def decision_key(app: str, kind: str, question: str, context: str, choices: list[Choice], model: str, hint: str = "") -> str | None:
    q = key_text(question)
    if not q:
        return None
    digest = hashlib.sha256(json.dumps([app, kind, q, key_text(context), choices_version(choices), model, MIN_MODEL_CONFIDENCE, hint], ensure_ascii=False).encode()).hexdigest()
    return f"d2:{app}:{digest}"  # old keys may contain answers influenced by unkeyed instructions


INSTRUCTIONS = {
    "action": "Which one of these does the person ask the app to do? Their words came through speech recognition and may be misheard.",
    "choice": "Which one of these does the text mean?",
}


def model_state(app: str, question: str, context: str) -> str:
    parts = [f"APP:\n{app}"]
    if context.strip():
        parts.append(f"CONTEXT:\n{context.strip()}")
    parts.append(f"SAID:\n{question.strip()}")
    return "\n\n".join(parts)


def model_questions(kind: str, question_hint: str, choices: list[Choice]) -> dict:
    if kind == "yesno":
        return {"answer": {"type": "noul", "instructions": "Does the person say yes (agree, confirm, want it)?",
                           "criteria": {"true": "Yes: they agree or confirm.", "false": "No: they refuse, cancel, or say something else."}}}
    options = {c.id: f"{c.label}: {c.description}" if c.description else c.label for c in choices}
    options["none"] = "None of these: something else, or not a request to the app."
    return {"choice": {"type": "choice", "instructions": question_hint or INSTRUCTIONS.get(kind, INSTRUCTIONS["choice"]), "criteria": options}}


def read_model(kind: str, d: Decision) -> tuple[Any, float] | None:
    """The model's answer and confidence, (None, p) for none or a weak pick, None when it did not answer."""
    if not d.ok:
        return None
    try:
        if kind == "yesno":
            p = float(d.yes("answer"))
            return (p >= 0.5, round(max(p, 1 - p), 3))
        choice = d.choice("choice")
        p = float(d.prob("choice", choice) or 0.0) if choice else 0.0
        if not choice or choice == "none" or p < MIN_MODEL_CONFIDENCE:
            return (None, round(p, 3))
        return (choice, round(p, 3))
    except (TypeError, ValueError, KeyError, AttributeError):
        return None


class Window:
    """At most `limit` events a minute per key (a sliding window)."""

    def __init__(self, limit: int, clock=time.monotonic) -> None:
        self.limit, self.clock = limit, clock
        self.seen: dict[str, deque] = {}
        self.lock = threading.Lock()

    def allow(self, key: str) -> bool:
        now = self.clock()
        with self.lock:
            q = self.seen.setdefault(key, deque())
            while q and now - q[0] > 60.0:
                q.popleft()
            if len(q) >= self.limit:
                return False
            q.append(now)
            if len(self.seen) > 10_000 and now - getattr(self, "_swept", 0.0) > 10.0:  # forget the quiet keys, at most every 10 s
                self._swept = now
                for k in [k for k, v in self.seen.items() if not v or now - v[-1] > 60.0]:
                    del self.seen[k]
            return True


class Decider:
    """The pipeline with its store, its model and its limits; one per API process (app.state.decider)."""

    def __init__(self, store: Any, model: DecisionModel | None = None, daily_usd: float | None = None,
                 per_client_per_min: int | None = None, model_per_min: int | None = None, bucket: str = "") -> None:
        self.store = store
        self.bucket = bucket
        self.model = model if model is not None else DecisionModel()
        self.daily_usd = DAILY_USD if daily_usd is None else daily_usd
        self.clients = Window(PER_CLIENT_PER_MIN if per_client_per_min is None else per_client_per_min)
        self.model_calls = Window(MODEL_PER_MIN if model_per_min is None else model_per_min)
        self.memo: OrderedDict[str, tuple[Any, float]] = OrderedDict()  # the store's cache, nearest first
        self._memo_at: dict[str, float] = {}
        self.models: dict[str, DecisionModel] = {self.model.model: self.model}

    def model_for(self, model_id: str) -> DecisionModel:
        """The model by its Workers AI id, each with its own budget and breaker, sharing the credential."""
        m = self.models.get(model_id)
        if m is None:
            m = self.models[model_id] = DecisionModel(token=self.model.token or "", account=self.model.account, model=model_id)
        return m

    def allow_client(self, client: str) -> bool:
        return self.clients.allow(client)

    def _memo_get(self, key: str) -> tuple[Any, float] | None:
        if key in self.memo and time.time() - self._memo_at[key] >= CACHE_TTL_S:
            del self.memo[key]
            del self._memo_at[key]
        hit = self.memo.get(key)
        if hit is not None:
            self.memo.move_to_end(key)
        return hit

    def _memo_put(self, key: str, hit: tuple[Any, float]) -> None:
        self.memo[key] = hit
        self._memo_at[key] = time.time()
        self.memo.move_to_end(key)
        while len(self.memo) > 2048:
            old, _ = self.memo.popitem(last=False)
            self._memo_at.pop(old, None)

    async def ask_model(self, state: Any, questions: dict, model: DecisionModel | None = None) -> Decision:
        """The model within its budget, the day's ceiling and the instance's rate; a refused call is ok=False."""
        model = model or self.model
        caller = MODEL_CALLER.get()
        if caller is None:
            return Decision(ok=False, error="sign in for model assistance")
        prompt_bytes = len((json.dumps(state, ensure_ascii=False) + json.dumps(questions, ensure_ascii=False)).encode())
        if prompt_bytes > MODEL_PROMPT_BYTES:
            return Decision(ok=False, error="model prompt too large")
        if not model.configured:
            return Decision(ok=False, error="decision model not configured")
        if not self.model_calls.allow("all"):
            return Decision(ok=False, error="rate")
        # The estimate is reserved before the call in one statement, so instances calling at once cannot all slip
        # under the ceiling; a call that may have been billed (a deadline, a malformed answer) keeps it, one that was
        # never sent gives it back, and an answer replaces it with what the model counted.
        # UTF-8 bytes conservatively bound input tokens; a caller cannot under-reserve with unusual text.
        estimate = model.usd_for(prompt_bytes)
        caller_bucket = None if caller == "internal" else "caller:" + hashlib.sha256(caller.encode()).hexdigest()[:32]
        if caller_bucket and not await run_in_threadpool(reserve_caller, self.store, caller_bucket, estimate, caller.startswith("network:")):
            return Decision(ok=False, error="caller ceiling")
        if await run_in_threadpool(charge, self.store, estimate, 1, self.bucket) > self.daily_usd:
            await run_in_threadpool(charge, self.store, -estimate, -1, self.bucket)
            if caller_bucket:
                await run_in_threadpool(charge, self.store, -estimate, -1, caller_bucket)
            logger.warning(f"[DECIDE] the day's ceiling ({self.bucket or 'decide'}) is reached: the fallback answers until 00:00 UTC")
            return Decision(ok=False, error="ceiling")
        d = await model.decide_within_budget(state, questions)
        if d.ok:
            await run_in_threadpool(charge, self.store, d.usd - estimate, 0, self.bucket)
            if caller_bucket:
                await run_in_threadpool(charge, self.store, d.usd - estimate, 0, caller_bucket)
        elif d.error in ("model busy or cooling", "decision model not configured"):
            await run_in_threadpool(charge, self.store, -estimate, -1, self.bucket)
            if caller_bucket:
                await run_in_threadpool(charge, self.store, -estimate, -1, caller_bucket)
        return d

    async def decide(self, app: str, kind: Kind, question: str, choices: list[Choice], context: str = "", hint: str = "") -> Answer:
        if kind == "action":  # a kind said outright stands over the cache's and the model's guesses (58)
            said = await run_in_threadpool(kind_said, question, choices)
            if said is not None:
                return said
        key = decision_key(app, kind, question, context, choices, self.model.model, hint)
        if key:
            hit = self._memo_get(key) or await run_in_threadpool(cached, self.store, key)
            if hit is not None:
                # A persisted hit retains its original TTL; do not start a fresh memory TTL on reads.
                return Answer(hit[0], hit[1], "model", cached=True)
        if kind == "yesno":
            yn = yes_or_no_locally(question)
            if yn is not None:
                return Answer(yn, 0.95, "local")
            local = None
        else:
            local = await run_in_threadpool(match_locally, question, choices)  # off the event loop
            if local.sure:
                return Answer(local.best.id, local.confidence, "local")  # type: ignore[union-attr]
        state = model_state(app, question, context)
        if kind == "action" and any(c.id.startswith("add:") for c in choices):  # the kinds' hierarchy for the words, to traverse
            state += "\n\nKINDS THE WORDS MAY NAME (family, then kind: everyday phrasings; a new proposal's choice is add:<kind>):\n" + kinds_shortlist(question)
        d = await self.ask_model(state, model_questions(kind, hint, choices))
        got = read_model(kind, d)
        if got is not None:
            if key:
                await run_in_threadpool(remember, self.store, key, app, got[0], got[1])
                self._memo_put(key, got)
            return Answer(got[0], got[1], "model", tokens=d.input_tokens, usd=d.usd)
        if local is not None and local.best is not None and local.score >= FALLBACK_MIN:
            return Answer(local.best.id, local.confidence, "fallback")
        return Answer(None, 0.0, "fallback")


# ── the route ────────────────────────────────────────────────────────────
class ChoiceIn(BaseModel):
    id: str = Field(min_length=1, max_length=100)
    label: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=300)
    keywords: list[str] = Field(default_factory=list, max_length=24)

    @model_validator(mode="after")
    def short_keywords(self) -> "ChoiceIn":
        if any(len(k) > 60 for k in self.keywords):
            raise ValueError("a keyword is at most 60 characters")
        return self


class DecideIn(BaseModel):
    app: str = Field(pattern=r"^[a-z0-9][a-z0-9-]{0,39}$")
    question: str = Field(min_length=1, max_length=500)
    kind: Kind = "choice"
    choices: list[ChoiceIn] = Field(default_factory=list, max_length=254)  # Clef takes 255 options, "none" among them
    context: str = Field(default="", max_length=2000)
    instructions: str = Field(default="", max_length=300)

    @model_validator(mode="after")
    def choices_fit_the_kind(self) -> "DecideIn":
        if self.kind != "yesno" and not self.choices:
            raise ValueError("a choice or an action needs choices")
        ids = [c.id for c in self.choices]
        if len(set(ids)) != len(ids) or "none" in ids:
            raise ValueError("choice ids are unique and none is reserved")
        return self


def holds_the_secret(key: str | None) -> bool:
    return bool(SHARED_SECRET and key and hmac.compare_digest(key.encode(), SHARED_SECRET.encode()))


def caller_allowed(origin: str | None, key: str | None) -> bool:
    """A server with the secret, or a page whose Origin the API allows (the same EXIT12N_ALLOWED_ORIGINS and localhost
    rule as 50-serve-the-votes.py's CORS and origin_ok; that module imports this one, so it cannot be imported here)."""
    if holds_the_secret(key):
        return True
    if origin is None:
        return False
    return origin in ALLOWED_ORIGINS if ALLOWED_ORIGINS else re.fullmatch(LOCALHOST, origin) is not None


def model_network(address: str) -> str:
    """A durable, purpose-separated budget key; never persist the raw network address."""
    from hold_back_a_flood import network_address
    network = network_address(address)
    salt = os.environ.get("VOTE_IDENTITY_SALT", "exit12n-local")
    return hmac.new(salt.encode(), ("exit12n-model-network:" + network).encode(), hashlib.sha256).hexdigest()


async def model_admission(request: Request):
    """Keep model help available without sign-in, under a shared IPv4 or IPv6 /64 daily budget."""
    if len(await request.body()) > HTTP_PROMPT_BYTES:
        raise HTTPException(413, "decision request too large")
    from hold_back_a_flood import limit_address
    caller = "network:" + model_network(limit_address(request.scope)[0])
    if holds_the_secret(request.headers.get("x-decide-key")):
        caller = "service"
    else:
        header = request.headers.get("authorization", "")
        if header.startswith("Bearer "):
            import sign_in_with_city_edit as auth
            user = await run_in_threadpool(auth.session_user, request.app.state.store, header[7:], int(time.time() * 1000))
            if user:
                caller = "account:" + user["id"]
    token = MODEL_CALLER.set(caller)
    try:
        yield caller
    finally:
        MODEL_CALLER.reset(token)


def decider_of(request: Request) -> Decider:
    d = getattr(request.app.state, "decider", None)
    if d is None:
        d = request.app.state.decider = Decider(request.app.state.store)
    return d


def log_line(app: str, kind: str, a: Answer, ms: float, n_choices: int) -> None:
    decisions_log.info(json.dumps({"event": "decide", "app": app, "kind": kind, "by": a.by, "cached": a.cached, "ms": round(ms, 1),
                                   "tokens": a.tokens, "usd": round(a.usd, 8), "choices": n_choices, "confidence": a.confidence}))


@router.post("/decide", dependencies=[Depends(model_admission)])
async def decide_route(body: DecideIn, request: Request) -> dict:
    if not caller_allowed(request.headers.get("origin"), request.headers.get("x-decide-key")):
        raise HTTPException(403, "this caller is not allowed to ask for decisions")
    d = decider_of(request)
    # no limit by network address (Eric, 11/22: a workshop on one wifi is one address, and the room shared one person's
    # 30 a minute). What bounds a page's calls: the model's calls a minute and the day's ceiling in dollars (past either
    # the fallback answers, which costs nothing), and the API's own limits on one address's requests and writes (49).
    started = time.perf_counter()
    choices = [Choice(c.id, c.label, c.description, list(c.keywords)) for c in body.choices]
    a = await d.decide(body.app, body.kind, body.question, choices, body.context, body.instructions)
    ms = (time.perf_counter() - started) * 1000
    log_line(body.app, body.kind, a, ms, len(choices))
    field_name = {"choice": "choice", "yesno": "answer", "action": "action"}[body.kind]
    out = {field_name: a.value, "confidence": a.confidence, "by": a.by, "cached": a.cached}
    # ms (this endpoint's own time, the model's call in it) is for this app's page and its voice log; another app's server,
    # which comes with the secret, gets the answer in the shape it always had
    if not holds_the_secret(request.headers.get("x-decide-key")):
        out["ms"] = round(ms, 1)
    return out


# ── whole Clef requests, for servers (City Edit's multi-question steps) ──
MODEL_IDS = {"clef": "@cf/cloudflare/clef", "clef-flash": "@cf/cloudflare/clef-flash"}


class QuestionsIn(BaseModel):
    """One Clef request as City Edit's DecisionClient builds it: a state and up to 64 typed questions."""
    app: str = Field(pattern=r"^[a-z0-9][a-z0-9-]{0,39}$")
    state: str | dict | list
    questions: dict[str, dict] = Field(min_length=1, max_length=64)
    model: Literal["clef", "clef-flash"] = "clef"

    @model_validator(mode="after")
    def clef_limits(self) -> "QuestionsIn":
        for qid, q in self.questions.items():
            kind, criteria = q.get("type"), q.get("criteria")
            if len(qid) > 100 or kind not in ("choice", "noul", "score"):
                raise ValueError(f"{qid[:100]}: a question id of at most 100 characters, of type choice, noul or score")
            if kind == "choice" and not (isinstance(criteria, dict) and 2 <= len(criteria) <= 255):
                raise ValueError(f"{qid}: a choice has 2 to 255 options")
            if kind == "score" and not (isinstance(criteria, list) and 2 <= len(criteria) <= 10):
                raise ValueError(f"{qid}: a score has 2 to 10 levels")
        return self


@router.post("/decide/questions", dependencies=[Depends(model_admission)])
async def decide_questions_route(body: QuestionsIn, request: Request) -> dict:
    """The model's answers to a whole request, through the same cache, ceiling, limits, breaker and log line; a
    refused or failed call is ok=False with empty answers, which the caller treats as no decision. Servers only."""
    if not holds_the_secret(request.headers.get("x-decide-key")):
        raise HTTPException(403, "whole requests are for servers holding the shared secret")
    d = decider_of(request)
    if not d.allow_client(f"server:{body.app}"):
        raise HTTPException(429, "too many decisions; try again in a minute", headers={"Retry-After": "60"})
    started = time.perf_counter()
    model = d.model_for(MODEL_IDS[body.model])
    key = "q1:" + hashlib.sha256(json.dumps([body.app, model.model, body.state, body.questions], sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    hit = d._memo_get(key) or await run_in_threadpool(cached, d.store, key)
    if hit is not None:
        # Persisted hits are not re-memoized, so reads cannot extend their original TTL.
        a = Answer(None, 1.0, "model", cached=True)
        out = {"answers": hit[0]["answers"], "ok": True, "error": "", "by": "model", "cached": True, "input_tokens": 0}
    else:
        dec = await d.ask_model(body.state, body.questions, model)
        a = Answer(None, 1.0 if dec.ok else 0.0, "model" if dec.ok else "fallback", tokens=dec.input_tokens, usd=dec.usd)
        if dec.ok:
            await run_in_threadpool(remember, d.store, key, body.app, {"answers": dec.answers}, 1.0)
            d._memo_put(key, ({"answers": dec.answers}, 1.0))
        out = {"answers": dec.answers if dec.ok else {}, "ok": dec.ok, "error": dec.error, "by": a.by, "cached": False, "input_tokens": dec.input_tokens}
    log_line(body.app, "questions", a, (time.perf_counter() - started) * 1000, len(body.questions))
    return out
