"""POST /api/decide/place {app, area, question, near?} → {status, place, node, by, confidence, path, score, runnersUp, ms}: a spoken
description to one place in the area's voice index (65-speak-to-the-map/data/[<area>/]voice-index.json, built by
65-speak-to-the-map/50-build-the-voice-index.py), whose tile the camera then flies to.

Cheapest first, as the decision endpoint (51-decide-cheaply.py) does it:
1. the local match over every place at once (its names and the ways people say them): a whole name said, ahead of the
   rest, is the answer ("the bench by the 96th Street steps", "St. Clair entrance");
2. a cross street said ("near 110th", "103rd street"): the places by that street, the best match among them, else the
   corner itself;
3. a name said that several places share ("the tennis courts"): the one at the end of the area that was said with it
   ("on the north end", "the southern ones"), else the one nearest the camera's focus (`near`);
4. only then the model, one level at a time as City Edit's place walk does it (server/decisions/place_walk.py): the
   bands of five streets, then the street, then the place, each level one choice question with an explicit none,
   through Decider.decide, so each level has the endpoint's exact cache, its daily ceiling, its limits and its
   fallback. A walk that stops part way answers the deepest area it reached ("partial"); none, nothing.
"""
from __future__ import annotations

import json
import re
import time
from functools import lru_cache
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from decide_cheaply import Choice, caller_allowed, holds_the_secret, content_words, stem, decider_of, key_text, log_line, match_locally, Answer

ROOT = Path(__file__).resolve().parents[1]
INDEXES = ROOT / "65-speak-to-the-map" / "data"
#: a level's answer below this is not followed (the endpoint's local guesses without a model sit at or under 0.5)
MIN_LEVEL_CONFIDENCE = 0.3
#: the names several places share are told apart by the camera when their scores are this close
TIE = 0.5
LEVEL_HINTS = {
    "area": "Which stretch of the area, between which cross streets, holds the place the person describes? Their words came "
            "through speech recognition. Answer none unless the words name or clearly imply a place in one of these.",
    "band": "Which cross street is the place the person describes nearest? Answer none unless the words name or clearly imply one.",
    "street": "Which of these places does the person describe? Answer none unless the words name or clearly mean one of them.",
}

from decide_cheaply import model_admission

router = APIRouter(prefix="/api")


# ── the index ────────────────────────────────────────────────────────────
def index_file(area: str) -> Path:
    return INDEXES / (f"{area}/voice-index.json" if area else "voice-index.json")


@lru_cache(maxsize=8)
def index_of(area: str) -> dict:
    """The area's voice index ("" is Exit 12N), read once; KeyError when the area has none."""
    path = index_file(area)
    if not path.is_file():
        raise KeyError(area)
    return json.loads(path.read_text())


def kids(node: dict) -> list[dict]:
    return node.get("children") or node.get("places") or []


def leaves_of(index: dict) -> list[dict]:
    return [p for band in index["root"]["children"] for street in band["children"] for p in street["places"]]


@lru_cache(maxsize=8)
def _leaf_choices(area: str) -> tuple[list[dict], list[Choice]]:
    ls = leaves_of(index_of(area))
    return ls, [Choice(x["id"], x["label"], x.get("description", ""), list(x.get("aka") or [])) for x in ls]


def node_choice(n: dict) -> Choice:
    """A node or a place as one option for a level's question."""
    return Choice(n["id"], n["label"], n.get("description", ""), list(n.get("aka") or []))


def summary(n: dict, tm: float = 20.0) -> dict:
    """A node or place for the answer; a place carries its tile and the tile's centre (`tm`: the index's tileM)."""
    out = {k: n[k] for k in ("id", "label", "kind", "x", "y") if k in n}
    if "tile" in n:
        ix, iy = (int(v) for v in n["tile"][1:].split("_"))
        out.update(tile=n["tile"], centre=[(ix + 0.5) * tm, (iy + 0.5) * tm], streetAt=n.get("streetAt"))
    return out


# ── the local steps ──────────────────────────────────────────────────────
ORDINAL = re.compile(r"\b(\d{2,3})(?:st|nd|rd|th)?\b")
UNITS = {"feet", "foot", "ft", "meters", "metres", "meter", "metre", "m", "yards", "yard", "steps", "paces", "minutes", "percent"}


def street_said(question: str, streets: dict[int, dict], street_choices: list[Choice]) -> int | None:
    """A cross street the words name: a number said as a street ("110th", "103 street"), else the last bare number that
    is not a distance ("100 feet north of the 96th street steps" is 96th), else one of its spoken names."""
    words = key_text(question).split()
    marked, bare = [], []
    for i, w in enumerate(words):
        m = ORDINAL.fullmatch(w)
        if not m or int(m.group(1)) not in streets:
            continue
        after = words[i + 1] if i + 1 < len(words) else ""
        if w != m.group(1) or after in ("street", "st"):
            marked.append(int(m.group(1)))
        elif after not in UNITS:
            bare.append(int(m.group(1)))
    if marked or bare:
        return (marked or bare)[0] if marked else bare[-1]
    got = match_locally(question, street_choices)
    if got.best is not None and got.score >= 4.0:  # a whole spoken name ("ninety sixth street")
        return int(got.best.id.removeprefix("s"))
    return None


NORTH = {"north", "northern", "northernmost", "uptown"}
SOUTH = {"south", "southern", "southernmost", "downtown"}


def end_said(question: str) -> int:
    """Which end of the area the words name: 1 the north, -1 the south, 0 neither or both (local y grows northward).
    "The north end", "the northern ones", "uptown", "the top of the park"; not "north of" something."""
    text = key_text(question)
    words = text.split()
    # "north of the tennis courts" is a way from them, not an end of the park
    ends = {w for i, w in enumerate(words) if not (i + 1 < len(words) and words[i + 1] == "of")}
    return (1 if ends & NORTH or "top of the park" in text else 0) - (1 if ends & SOUTH or "bottom of the park" in text else 0)


def dist2(p: dict, near: list[float]) -> float:
    return (p["x"] - near[0]) ** 2 + (p["y"] - near[1]) ** 2


def find_locally(area: str, question: str, near: list[float] | None) -> tuple[dict, float, str] | None:
    """The place, the confidence, and how: named (its whole name said), street (by the street said) or nearest (a name
    several share, the one nearest the camera or at the end of the area the words name)."""
    leaves, choices = _leaf_choices(area)
    flat = match_locally(question, choices)
    top = next((x for x in leaves if flat.best and x["id"] == flat.best.id), None)
    if flat.sure and top is not None and "street" not in top:
        return top, flat.confidence, "named"
    streets = {x["street"]: x for x in leaves if x["kind"] == "street" and "street" in x}
    # a street said, alone or with what is by it ("the soccer field at a hundred and first street")
    n = top["street"] if flat.sure and top is not None else \
        street_said(question, streets, [Choice(f"s{k}", v["label"], "", list(v.get("aka") or [])) for k, v in streets.items()])
    if n is not None:
        here = [x for x in leaves if abs(x["nearStreet"] - n) <= 1 and x["kind"] != "street"]
        # the words without the street's own name, matched against the places there
        own = {w for said in [streets[n]["label"], *streets[n].get("aka", [])] for w in content_words(said)}
        rest = " ".join(w for w in key_text(question).split() if stem(w) not in own and not ORDINAL.fullmatch(w))
        sub = [c for c in choices if any(c.id == x["id"] for x in here)]
        got = match_locally(rest, sub) if here else None
        if got is not None and got.best is not None and got.score >= 1.0:
            # of the places there that match about as well, the one nearest the street said
            close = {c.id for c, s in zip(sub, scores(rest, sub)) if s >= got.score - TIE}
            best = min((x for x in here if x["id"] in close), key=lambda x: abs(x["streetAt"] - n))
            return best, max(0.6, got.confidence), "street"
        return streets[n], flat.confidence if flat.sure else 0.7, "named" if flat.sure else "street"
    end = end_said(question)
    if flat.best is not None and flat.score >= 3.0 and (near is not None or end):
        # a name several places share, among those that match about as well: the one at the end of the area that was
        # said ("the tennis courts on the north end"), else the one nearest the camera
        close = {c.id for c, s in zip(choices, scores(question, choices)) if s >= flat.score - TIE}
        shared = [x for x in leaves if x["id"] in close]
        best = max(shared, key=lambda x: end * x["y"]) if end else min(shared, key=lambda x: dist2(x, near))
        return best, 0.6, "nearest"
    return None


def scores(question: str, choices: list[Choice]) -> list[float]:
    from decide_cheaply import content_words, prepared, score_choice
    text = key_text(question)
    have = set(content_words(question))
    return [score_choice(pc, text, text.replace(" ", ""), have) for pc in prepared(choices)]


#: how many of the places that scored next the answer names, for the voice log
RUNNERS_UP = 3


def find_and_rank(area: str, question: str, near: list[float] | None) -> tuple[tuple[dict, float, str] | None, list[tuple[str, str, float]]]:
    """The local steps' answer, and the places the words score highest against, best first, as (id, label, score): what
    the index nearly said, which is what explains a line that went wrong."""
    leaves, choices = _leaf_choices(area)
    ranked = sorted(((s, i) for i, s in enumerate(scores(question, choices)) if s > 0), key=lambda t: (-t[0], t[1]))[:RUNNERS_UP + 1]
    return find_locally(area, question, near), [(leaves[i]["id"], leaves[i]["label"], round(s, 2)) for s, i in ranked]


# ── the walk ─────────────────────────────────────────────────────────────
async def walk(decider, app: str, area: str, question: str) -> tuple[list[dict], Answer | None]:
    """Band, street, place, one question each; stops at the first none or unsure answer. The nodes chosen, and the
    last level's answer (for `by` and the cost)."""
    node = index_of(area)["root"]
    path: list[dict] = []
    last: Answer | None = None
    while kids(node):
        options = kids(node)
        # the context names the level, so these answers never share the endpoint's cache keys with /api/decide's
        a = await decider.decide(app, "choice", question, [node_choice(k) for k in options], context=f"voice index level: {node['label']}",
                                 hint=LEVEL_HINTS.get(node["kind"], LEVEL_HINTS["street"]))
        last = a if last is None or a.by == "model" else last
        # a fallback (no model, past the ceiling, the breaker open) is a word-overlap guess: never walked down
        if a.value is None or a.by == "fallback" or a.confidence < MIN_LEVEL_CONFIDENCE:
            break
        node = next((k for k in options if k["id"] == a.value), None)
        if node is None:
            break
        path.append(node)
        last = a
    return path, last


class PlaceIn(BaseModel):
    app: str = Field(pattern=r"^[a-z0-9][a-z0-9-]{0,39}$")
    area: str = Field(default="", pattern=r"^([a-z0-9][a-z0-9-]{0,63})?$")
    question: str = Field(min_length=1, max_length=500)
    near: list[float] | None = Field(default=None, min_length=2, max_length=2)
    #: false: the free local steps only (the page asks this alongside /api/decide, and walks only when a place is wanted)
    walk: bool = True


@router.post("/decide/place", dependencies=[Depends(model_admission)])
async def place_route(body: PlaceIn, request: Request) -> dict:
    if not caller_allowed(request.headers.get("origin"), request.headers.get("x-decide-key")):
        raise HTTPException(403, "this caller is not allowed to ask for decisions")
    try:
        index_of(body.area)
    except KeyError:
        raise HTTPException(404, "no voice index for this area") from None
    d = decider_of(request)  # no limit by network address (Eric, 11/22; 51-decide-cheaply.py says what bounds the cost)
    started = time.perf_counter()
    tm = float(index_of(body.area).get("tileM", 20.0))
    found, top = await run_in_threadpool(find_and_rank, body.area, body.question, body.near)

    for_a_server = holds_the_secret(request.headers.get("x-decide-key"))

    def answered(out: dict, chosen: str | None) -> dict:
        """The answer with what the voice log wants beside it (54): the local score of the place chosen, the places that
        scored next, and this endpoint's own time. Another app's server (it comes with the secret) gets the answer in
        the shape it always had."""
        if for_a_server:
            return out
        return {**out, "score": next((s for i, _, s in top if i == chosen), None),
                "runnersUp": [{"id": i, "label": label, "score": s} for i, label, s in top if i != chosen][:RUNNERS_UP],
                "ms": round((time.perf_counter() - started) * 1000, 1)}

    if found is not None:
        leaf, conf, how = found
        a = Answer(leaf["id"], conf, "local")
        log_line(body.app, "place", a, (time.perf_counter() - started) * 1000, 0)
        return answered({"status": "place", "place": summary(leaf, tm), "node": None, "by": "local", "how": how, "confidence": conf, "path": [summary(leaf, tm)]}, leaf["id"])
    if not body.walk:
        return answered({"status": "none", "place": None, "node": None, "by": "local", "how": None, "confidence": 0.0, "path": []}, None)
    path, a = await walk(d, body.app, body.area, body.question)
    a = a or Answer(None, 0.0, "fallback")
    log_line(body.app, "place", a, (time.perf_counter() - started) * 1000, 0)
    out = {"by": a.by, "how": "walk", "confidence": a.confidence, "path": [summary(n, tm) for n in path]}
    if path and "tile" in path[-1]:
        return answered({**out, "status": "place", "place": summary(path[-1], tm), "node": summary(path[-2], tm) if len(path) > 1 else None}, path[-1]["id"])
    if path:
        return answered({**out, "status": "partial", "place": None, "node": summary(path[-1], tm)}, path[-1]["id"])
    return answered({**out, "status": "none", "place": None, "node": None}, None)
